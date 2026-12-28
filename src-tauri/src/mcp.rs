//! Claude: a local MCP server, so people can ask Claude about their disk and have it suggest what to clear.
//!
//! Claude starts `Spaera --mcp` (see `bridge.rs`), which pipes its messages to the running app over a socket only this
//! account can open. Everything else happens here, inside the app, through the same checks the window uses. Claude can
//! read what Spaera found and ask for things to go to the Bin, but only the person can say yes, in Spaera's own Move to Bin
//! dialog. Claude never empties the Bin, runs a developer tool's cleanup, removes a worktree or changes the Left alone list.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::sync::oneshot;

use crate::demo::{self, is_demo};
use crate::model::{SavedScan, StorageItem, Verdict};
use crate::store::Db;
use crate::AppState;

pub const SOCKET_NAME: &str = "claude.sock";
const SETTING: &str = "claude.enabled";
const REQUEST_EVENT: &str = "claude:request";
const CLOSED_EVENT: &str = "claude:request-closed";
// How long a Move to Bin request waits for the person before it counts as a no.
const ANSWER_WAIT: Duration = Duration::from_secs(300);
const MAX_LINE: usize = 1 << 20;
const MAX_PATHS: usize = 50;
const MAX_ROWS: usize = 100;
const PROTOCOLS: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const OFF: &str = "Claude is turned off in Spaera. The person can turn it on in Spaera's Settings, under Claude.";

const INSTRUCTIONS: &str = "Spaera measures what takes up space on this Mac and sorts it by how safe it is to remove. \
Verdicts: clear means an app rebuilds it (caches, build output) and it is safe to delete; optional means the person may not need it, \
but it could be their only copy; keep and mandatory are never offered. Call get_storage_overview first. If it has no scan, call scan_mac \
and check the overview again until scanning is false. Use list_folder to look inside a folder Spaera measured. \
move_to_bin only asks: Spaera shows the person its own Move to Bin dialog, and nothing moves unless they confirm there. \
Things go to the Bin, never straight to deletion, and put_back can return them. Explain what each thing is and why it is safe before asking. \
Spaera will not move anything in the person's Left alone list, outside the home folder, apps, keys, mail, photos, or things it does not recognise. \
Emptying the Bin, a developer tool's own cleanup and removing git worktrees are permanent or need judgment, so only the person can start them, in Spaera.";

pub fn socket_path() -> PathBuf {
    crate::window::app_data_dir().join(SOCKET_NAME)
}

/// The window's answer to a Move to Bin request.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Answer {
    pub approved: bool,
    pub trashed: Vec<String>,
    pub moved: Vec<i64>,
    pub bytes: u64,
    pub error: Option<String>,
}

/// One thing Claude asked to move, worded the way the Move to Bin dialog expects (`TrashTarget` in types.ts).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    pub path: String,
    pub title: String,
    pub verdict: Verdict,
    pub summary: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Refused {
    pub path: String,
    pub reason: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    id: u64,
    targets: Vec<Target>,
    reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudePrefs {
    pub enabled: bool,
    // What Claude runs: this app's own executable with --mcp.
    pub command: String,
    // Whether Claude's desktop app lists Spaera in its config, and whether that config exists at all.
    pub desktop_added: bool,
    pub desktop_found: bool,
}

pub struct Claude {
    app: AppHandle,
    db: Db,
    enabled: AtomicBool,
    next_id: AtomicU64,
    pending: Mutex<Option<(u64, oneshot::Sender<Answer>)>>,
}

impl Claude {
    pub fn new(app: AppHandle, db: Db) -> Arc<Self> {
        let enabled = !is_demo() && db.read(|store| store.read_setting(SETTING)).as_deref() == Some("1");
        Arc::new(Self { app, db, enabled: AtomicBool::new(enabled || demo_enabled()), next_id: AtomicU64::new(1), pending: Mutex::new(None) })
    }

    pub fn prefs(&self) -> ClaudePrefs {
        let command = executable();
        let (desktop_found, desktop_added) = match read_desktop_config() {
            Ok(Some(config)) => (true, desktop_lists(&config, &command)),
            Ok(None) => (desktop_dir().is_dir(), false),
            Err(_) => (true, false),
        };
        ClaudePrefs { enabled: self.enabled.load(Ordering::SeqCst), command, desktop_added, desktop_found }
    }

    pub fn set_enabled(&self, enabled: bool) -> ClaudePrefs {
        self.enabled.store(enabled, Ordering::SeqCst);
        if !is_demo() {
            self.db.write(move |store| store.write_setting(SETTING, if enabled { "1" } else { "0" }));
        }
        if !enabled {
            self.close_pending();
        }
        self.prefs()
    }

    /// Adds Spaera to Claude's desktop app config, keeping everything else in it. Claude picks it up on its next launch.
    pub fn add_to_desktop(&self) -> Result<ClaudePrefs, String> {
        let command = executable();
        let config = read_desktop_config().map_err(|_| "Claude's settings file could not be read, so Spaera left it as it is.".to_string())?;
        let updated = with_spaera(config.unwrap_or_else(|| json!({})), &command)?;
        let dir = desktop_dir();
        std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        let text = serde_json::to_string_pretty(&updated).map_err(|error| error.to_string())?;
        let temporary = dir.join(".claude_desktop_config.spaera.json");
        std::fs::write(&temporary, format!("{text}\n")).map_err(|error| error.to_string())?;
        std::fs::rename(&temporary, desktop_config()).map_err(|error| error.to_string())?;
        Ok(self.set_enabled(true))
    }

    pub fn answer(&self, id: u64, answer: Answer) {
        let mut pending = lock(&self.pending);
        if pending.as_ref().is_some_and(|(waiting, _)| *waiting == id) {
            if let Some((_, sender)) = pending.take() {
                let _ = sender.send(answer);
            }
        }
    }

    fn close_pending(&self) {
        if let Some((id, _)) = lock(&self.pending).take() {
            let _ = self.app.emit(CLOSED_EVENT, id);
        }
    }

    /// Listens on the socket for as long as the app runs. Calls are refused while Claude is turned off, so Claude can say why.
    pub fn listen(self: &Arc<Self>) {
        let me = self.clone();
        tauri::async_runtime::spawn(async move {
            let path = socket_path();
            if let Some(dir) = path.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = std::fs::remove_file(&path);
            let listener = match tokio::net::UnixListener::bind(&path) {
                Ok(listener) => listener,
                Err(error) => {
                    eprintln!("Spaera could not open the Claude socket: {error}");
                    return;
                }
            };
            restrict(&path);
            loop {
                let Ok((stream, _)) = listener.accept().await else { continue };
                if !same_user(&stream) {
                    continue;
                }
                let me = me.clone();
                tauri::async_runtime::spawn(async move { me.serve(stream).await });
            }
        });
    }

    pub fn stop(&self) {
        self.close_pending();
        let _ = std::fs::remove_file(socket_path());
    }

    async fn serve(self: Arc<Self>, stream: tokio::net::UnixStream) {
        let (read, write) = stream.into_split();
        let write = Arc::new(tokio::sync::Mutex::new(write));
        let mut reader = BufReader::new(read);
        let mut line = Vec::new();
        loop {
            line.clear();
            match (&mut reader).take(MAX_LINE as u64 + 1).read_until(b'\n', &mut line).await {
                Ok(0) | Err(_) => return,
                Ok(_) => {}
            }
            if line.len() > MAX_LINE {
                return;
            }
            let Ok(text) = std::str::from_utf8(&line) else { continue };
            let text = text.trim().to_string();
            if text.is_empty() {
                continue;
            }
            let me = self.clone();
            let write = write.clone();
            // Each request runs on its own, so a ping still answers while a Move to Bin request waits for the person.
            tauri::async_runtime::spawn(async move {
                if let Some(reply) = me.handle(&text).await {
                    let mut out = reply.to_string();
                    out.push('\n');
                    let mut write = write.lock().await;
                    let _ = write.write_all(out.as_bytes()).await;
                    let _ = write.flush().await;
                }
            });
        }
    }

    async fn handle(&self, text: &str) -> Option<Value> {
        let message: Value = match serde_json::from_str(text) {
            Ok(message) => message,
            Err(_) => return Some(error_reply(Value::Null, -32700, "That message is not JSON.")),
        };
        let request = match parse_request(&message) {
            Ok(request) => request,
            Err(reply) => return reply,
        };
        let Some(id) = request.id else { return None };
        let reply = match request.method.as_str() {
            "initialize" => Ok(initialize(request.params.get("protocolVersion").and_then(Value::as_str))),
            "ping" => Ok(json!({})),
            "tools/list" => Ok(json!({ "tools": tools() })),
            "tools/call" => {
                let name = request.params.get("name").and_then(Value::as_str).unwrap_or_default().to_string();
                let arguments = request.params.get("arguments").cloned().unwrap_or_else(|| json!({}));
                Ok(self.call(&name, &arguments).await)
            }
            "resources/list" => Ok(json!({ "resources": [] })),
            "prompts/list" => Ok(json!({ "prompts": [] })),
            _ => Err((-32601, "Spaera does not know that method.")),
        };
        Some(match reply {
            Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
            Err((code, message)) => error_reply(id, code, message),
        })
    }

    async fn call(&self, name: &str, arguments: &Value) -> Value {
        if !tools().iter().any(|tool| tool["name"] == name) {
            return tool_error("Spaera has no tool by that name.");
        }
        if !self.enabled.load(Ordering::SeqCst) {
            return tool_error(OFF);
        }
        let state = self.app.state::<AppState>();
        match name {
            "get_storage_overview" => self.overview(&state).await,
            "scan_mac" => scan(&state),
            "list_folder" => match path_arg(arguments, "path") {
                Ok(path) => list_folder(&state, &path).await,
                Err(error) => tool_error(&error),
            },
            "get_item_info" => match path_arg(arguments, "path") {
                Ok(path) => {
                    let info = if is_demo() { Some(demo::demo_info(&path)) } else { blocking(move || crate::info::item_info(&path)).await.flatten() };
                    info.map_or_else(|| tool_error("Spaera could not read that path."), |info| tool_result(&info))
                }
                Err(error) => tool_error(&error),
            },
            "list_developer_tools" => {
                let tools = if is_demo() { Some(crate::devtools::demo_tools()) } else { let tools = state.devtools.clone(); blocking(move || tools.report_all()).await };
                tools.map_or_else(|| tool_error("Spaera could not check the developer tools."), |tools| {
                    tool_result(&json!({ "tools": tools, "note": "Each tool's cleanup runs its own command and cannot be undone, so only the person can start it, from Developer tools in Spaera." }))
                })
            }
            "list_git_worktrees" => {
                let report = if is_demo() { Some(crate::worktrees::demo_worktrees()) } else { let worktrees = state.worktrees.clone(); blocking(move || worktrees.report()).await };
                report.map_or_else(|| tool_error("Spaera could not check git worktrees."), |report| {
                    tool_result(&json!({ "report": report, "note": "Removing a worktree is done by the person, from Git worktrees in Spaera." }))
                })
            }
            "explain_system_data" => {
                let parts = if is_demo() { Some(crate::systemdata::demo_parts()) } else { blocking(crate::systemdata::report).await };
                parts.map_or_else(|| tool_error("Spaera could not read System Data."), |parts| tool_result(&json!({ "parts": parts, "note": "System Data is explained only. Spaera does not remove any of it." })))
            }
            "list_recently_moved" => {
                let items = if is_demo() { demo::demo_moved() } else { let db = state.db.clone(); blocking(move || db.read(|store| store.read_moved())).await.unwrap_or_default() };
                tool_result(&json!({ "items": items }))
            }
            "move_to_bin" => self.move_to_bin(&state, arguments).await,
            "put_back" => {
                let Some(ids) = arguments.get("ids").and_then(Value::as_array) else { return tool_error("Pass ids from list_recently_moved.") };
                let ids: Vec<i64> = ids.iter().filter_map(Value::as_i64).take(crate::scanner::MOVE_AT_ONCE).collect();
                if ids.is_empty() {
                    return tool_error("Pass ids from list_recently_moved.");
                }
                if is_demo() {
                    return tool_error("Demo mode does not move files.");
                }
                tool_result(&state.scanner.put_back(ids).await)
            }
            _ => tool_error("Spaera has no tool by that name."),
        }
    }

    async fn overview(&self, state: &AppState) -> Value {
        let volume = if is_demo() { Ok(demo::demo_volume()) } else { blocking(crate::volume::read_volume).await.unwrap_or_else(|| Err("Spaera could not read the disk.".to_string())) };
        let scan = saved_scan(state).await;
        let scanning = state.activity.list().into_iter().find(|task| task.kind == "scan");
        let alone = state.scanner.left_alone();
        let mut items: Vec<Value> = scan.as_ref().map(|scan| scan.items.iter().map(|item| overview_item(item, &alone)).collect()).unwrap_or_default();
        items.sort_by_key(|item| std::cmp::Reverse(item["bytes"].as_u64().unwrap_or(0)));
        tool_result(&json!({
            "disk": volume.ok(),
            "scannedAt": scan.as_ref().map(|scan| scan.scanned_at),
            "scanning": scanning.is_some(),
            "scanProgress": scanning.map(|task| json!({ "done": task.done, "total": task.total, "measuring": task.target })),
            "safeToDeleteBytes": state.menubar.ready(),
            "leftAlone": alone,
            "items": items,
            "verdicts": {
                "clear": "An app rebuilds it. Safe to delete.",
                "optional": "Probably not needed, but it may be the only copy. Ask before suggesting it.",
                "keep": "Spaera will not offer it.",
                "mandatory": "macOS or an app needs it. Spaera will not offer it."
            },
            "note": if scan.is_none() { "No scan yet. Call scan_mac." } else { "Items marked alsoCountedElsewhere overlap others; leave them out of totals." }
        }))
    }

    async fn move_to_bin(&self, state: &AppState, arguments: &Value) -> Value {
        let reason = arguments.get("reason").and_then(Value::as_str).map(|text| text.trim().chars().take(400).collect::<String>()).unwrap_or_default();
        if reason.is_empty() {
            return tool_error("Say in reason why these are safe to move. Spaera shows it to the person.");
        }
        let paths = match paths_arg(arguments) {
            Ok(paths) => paths,
            Err(error) => return tool_error(&error),
        };
        let scan = saved_scan(state).await;
        let mut targets = Vec::new();
        let mut refused = Vec::new();
        for path in paths {
            match state.scanner.bin_candidate(&path) {
                Ok((verdict, bytes)) => {
                    let summary = scan.as_ref().and_then(|scan| summary_for(&scan.items, &path)).unwrap_or_else(|| default_summary(verdict).to_string());
                    targets.push(Target { title: crate::paths::basename(&path), path, verdict, summary, bytes });
                }
                Err(reason) => refused.push(Refused { path, reason }),
            }
        }
        if targets.is_empty() {
            return tool_result(&json!({ "moved": [], "refused": refused, "note": "Spaera would not offer any of these, so it did not ask." }));
        }
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (sender, receiver) = oneshot::channel();
        {
            let mut pending = lock(&self.pending);
            if pending.is_some() {
                return tool_error("Spaera is already waiting for the person to answer another request. Try again once they have.");
            }
            *pending = Some((id, sender));
        }
        crate::menubar::show_main(&self.app);
        let _ = self.app.emit(REQUEST_EVENT, Request { id, targets: targets.clone(), reason });
        let answer = match tokio::time::timeout(ANSWER_WAIT, receiver).await {
            Ok(Ok(answer)) => answer,
            Ok(Err(_)) => Answer::default(),
            Err(_) => {
                self.close_pending();
                return tool_result(&json!({ "moved": [], "refused": refused, "note": "The person did not answer in Spaera, so nothing moved." }));
            }
        };
        if !answer.approved {
            return tool_result(&json!({ "moved": [], "refused": refused, "note": "The person chose not to move these. Nothing moved." }));
        }
        tool_result(&json!({
            "moved": answer.trashed,
            "bytes": answer.bytes,
            "putBackIds": answer.moved,
            "error": answer.error,
            "refused": refused,
            "note": "These are in the Bin. put_back with putBackIds returns them while the Bin still holds them."
        }))
    }
}

struct RpcRequest {
    id: Option<Value>,
    method: String,
    params: Value,
}

// A message with no id is a notification and gets no answer, even when it is wrong.
fn parse_request(message: &Value) -> Result<RpcRequest, Option<Value>> {
    let id = message.get("id").filter(|id| id.is_string() || id.is_number()).cloned();
    let Some(object) = message.as_object() else {
        return Err(Some(error_reply(Value::Null, -32600, "Send one request at a time.")));
    };
    let Some(method) = object.get("method").and_then(Value::as_str) else {
        // An answer to a request Spaera never sends, or junk.
        return Err(id.map(|id| error_reply(id, -32600, "That request has no method.")));
    };
    Ok(RpcRequest { id, method: method.to_string(), params: object.get("params").cloned().unwrap_or_else(|| json!({})) })
}

fn initialize(requested: Option<&str>) -> Value {
    json!({
        "protocolVersion": negotiate(requested),
        "capabilities": { "tools": {} },
        "serverInfo": { "name": "spaera", "title": "Spaera", "version": crate::model::app_version() },
        "instructions": INSTRUCTIONS
    })
}

pub fn negotiate(requested: Option<&str>) -> &'static str {
    requested.and_then(|version| PROTOCOLS.iter().find(|known| **known == version).copied()).unwrap_or(PROTOCOLS[0])
}

fn read_only(title: &str) -> Value {
    json!({ "title": title, "readOnlyHint": true, "openWorldHint": false })
}

pub fn tools() -> Vec<Value> {
    let path = json!({ "type": "object", "properties": { "path": { "type": "string", "description": "An absolute path, or one starting with ~/." } }, "required": ["path"] });
    let none = json!({ "type": "object", "properties": {} });
    vec![
        json!({ "name": "get_storage_overview", "description": "Disk space, when Spaera last scanned, whether a scan is running, what is safe to delete, the Left alone list, and every place Spaera measured with its size, verdict and biggest parts.", "inputSchema": none, "annotations": read_only("Storage overview") }),
        json!({ "name": "scan_mac", "description": "Starts a fresh scan of this Mac, the same as pressing Scan in Spaera. It returns at once; check get_storage_overview until scanning is false. Takes a minute or two.", "inputSchema": none, "annotations": { "title": "Scan this Mac", "readOnlyHint": false, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false } }),
        json!({ "name": "list_folder", "description": "What is inside a folder Spaera measured, largest first, with each row's verdict and whether Spaera would offer it for the Bin. Sizes may still be measuring; call again for final numbers.", "inputSchema": path, "annotations": read_only("List a folder") }),
        json!({ "name": "get_item_info", "description": "Dates (created, changed, last opened) and item count for a file or folder.", "inputSchema": path, "annotations": read_only("Item details") }),
        json!({ "name": "list_developer_tools", "description": "Developer tools found on this Mac (Docker, npm, Homebrew and others) and how much each one's own cleanup would free.", "inputSchema": none, "annotations": read_only("Developer tools") }),
        json!({ "name": "list_git_worktrees", "description": "Extra git worktrees in the home folder (including those made by coding agents), with whether each is clean, merged or has work that is not pushed.", "inputSchema": none, "annotations": read_only("Git worktrees") }),
        json!({ "name": "explain_system_data", "description": "What makes up macOS System Data: snapshots, swap, sleep image, temporary files and caches.", "inputSchema": none, "annotations": read_only("System Data") }),
        json!({ "name": "list_recently_moved", "description": "What Spaera moved to the Bin and can still put back, newest first, with the id put_back needs.", "inputSchema": none, "annotations": read_only("Recently moved") }),
        json!({
            "name": "move_to_bin",
            "description": "Asks the person to move things to the Bin. Spaera opens its Move to Bin dialog with your reason and waits up to five minutes for them to confirm. Only paths Spaera measured and would offer itself (clear or optional, inside the home folder, not left alone) are shown; the rest come back as refused. Nothing is deleted: the Bin keeps them until the person empties it.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "paths": { "type": "array", "items": { "type": "string" }, "minItems": 1, "maxItems": MAX_PATHS, "description": "Paths from get_storage_overview or list_folder." },
                    "reason": { "type": "string", "description": "One or two plain sentences for the person on why these are safe to move." }
                },
                "required": ["paths", "reason"]
            },
            "annotations": { "title": "Ask to move to the Bin", "readOnlyHint": false, "destructiveHint": true, "idempotentHint": false, "openWorldHint": false }
        }),
        json!({
            "name": "put_back",
            "description": "Puts things Spaera moved back where they were, by id from list_recently_moved. It never replaces something new at the same place.",
            "inputSchema": { "type": "object", "properties": { "ids": { "type": "array", "items": { "type": "integer" }, "minItems": 1 } }, "required": ["ids"] },
            "annotations": { "title": "Put back from the Bin", "readOnlyHint": false, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false }
        }),
    ]
}

fn scan(state: &AppState) -> Value {
    if is_demo() {
        return tool_result(&json!({ "started": false, "note": "Demo mode shows made-up data and does not scan." }));
    }
    if state.activity.list().iter().any(|task| task.kind == "scan") {
        return tool_result(&json!({ "started": false, "note": "A scan is already running. Check get_storage_overview." }));
    }
    let scanner = state.scanner.clone();
    tauri::async_runtime::spawn(async move {
        scanner.start().await;
    });
    tool_result(&json!({ "started": true, "note": "Scanning. Check get_storage_overview until scanning is false." }))
}

async fn list_folder(state: &AppState, path: &str) -> Value {
    let result = if is_demo() { demo::demo_listing(path) } else { state.scanner.open_folder(path).await };
    let Some(listing) = result.listing else {
        return tool_error(result.error.as_deref().unwrap_or("Spaera could not open that folder."));
    };
    let alone = state.scanner.left_alone();
    let rows: Vec<Value> = listing
        .entries
        .iter()
        .take(MAX_ROWS)
        .map(|entry| {
            json!({
                "name": entry.name,
                "path": entry.path,
                "bytes": entry.bytes,
                "measured": entry.measured,
                "kind": entry.kind,
                "verdict": entry.verdict,
                "summary": entry.summary,
                "offeredForBin": offered(entry.verdict, entry.trashable) && !entry.chosen && crate::guard::not_left_alone(&[&entry.path], &alone).is_ok(),
            })
        })
        .collect();
    tool_result(&json!({
        "path": listing.path,
        "name": listing.name,
        "bytes": listing.bytes,
        "verdict": listing.verdict,
        "summary": listing.summary,
        "measuring": listing.measuring,
        "entries": rows,
        "moreEntries": listing.entries.len().saturating_sub(MAX_ROWS) as u64 + listing.smaller_count as u64,
        "smallerBytes": listing.smaller_bytes,
    }))
}

async fn saved_scan(state: &AppState) -> Option<SavedScan> {
    if is_demo() {
        return Some(demo::demo_scan());
    }
    let db = state.db.clone();
    blocking(move || db.read(|store| store.read_scan())).await.flatten()
}

fn offered(verdict: Verdict, trashable: bool) -> bool {
    trashable && matches!(verdict, Verdict::Clear | Verdict::Optional)
}

pub fn overview_item(item: &StorageItem, alone: &[String]) -> Value {
    let free = |path: &str| crate::guard::not_left_alone(&[path], alone).is_ok();
    let mut children: Vec<_> = item.children.iter().collect();
    children.sort_by_key(|child| std::cmp::Reverse(child.bytes));
    json!({
        "title": item.title,
        "path": item.path,
        "bytes": item.bytes,
        "verdict": item.verdict,
        "group": item.group,
        "summary": item.summary,
        "offeredForBin": offered(item.verdict, item.trashable) && !item.path.is_empty() && free(&item.path),
        "alsoCountedElsewhere": item.shadow,
        "measuredInFull": item.complete && !item.limited,
        "biggest": children.iter().take(8).map(|child| json!({
            "name": child.name,
            "path": child.path,
            "bytes": child.bytes,
            "verdict": child.verdict,
            "summary": child.summary,
            "offeredForBin": offered(child.verdict, child.trashable) && free(&child.path),
        })).collect::<Vec<_>>(),
        "moreParts": item.children.len().saturating_sub(8),
    })
}

pub fn summary_for(items: &[StorageItem], path: &str) -> Option<String> {
    let path = crate::paths::trim_trailing_slash(path);
    for item in items {
        if crate::paths::trim_trailing_slash(&item.path) == path && !item.summary.is_empty() {
            return Some(item.summary.clone());
        }
        if let Some(child) = item.children.iter().find(|child| crate::paths::trim_trailing_slash(&child.path) == path && !child.summary.is_empty()) {
            return Some(child.summary.clone());
        }
    }
    None
}

fn default_summary(verdict: Verdict) -> &'static str {
    if verdict == Verdict::Clear {
        "The app that made this rebuilds it when it needs it."
    } else {
        "Spaera found this is probably not needed."
    }
}

pub fn path_arg(arguments: &Value, key: &str) -> Result<String, String> {
    let path = arguments.get(key).and_then(Value::as_str).map(str::trim).unwrap_or_default();
    expand(path).ok_or_else(|| "Pass an absolute path, or one starting with ~/.".to_string())
}

pub fn paths_arg(arguments: &Value) -> Result<Vec<String>, String> {
    let Some(list) = arguments.get("paths").and_then(Value::as_array) else {
        return Err("Pass paths as a list.".to_string());
    };
    if list.len() > MAX_PATHS {
        return Err(format!("Ask for at most {MAX_PATHS} things at a time."));
    }
    let mut paths: Vec<String> = Vec::new();
    for value in list {
        let path = value.as_str().map(str::trim).and_then(expand).ok_or_else(|| "Each path must be absolute, or start with ~/.".to_string())?;
        if !paths.contains(&path) {
            paths.push(path);
        }
    }
    if paths.is_empty() {
        return Err("Pass at least one path.".to_string());
    }
    Ok(paths)
}

fn expand(path: &str) -> Option<String> {
    if !crate::guard::valid_path(path) {
        return None;
    }
    if is_demo() {
        let expanded = demo::expand_demo_home(path);
        return crate::paths::is_absolute(&expanded).then(|| crate::paths::trim_trailing_slash(&expanded));
    }
    let home = crate::paths::home_dir();
    let expanded = if path == "~" {
        home
    } else if let Some(rest) = path.strip_prefix("~/") {
        format!("{home}/{rest}")
    } else {
        path.to_string()
    };
    crate::paths::is_absolute(&expanded).then(|| crate::paths::trim_trailing_slash(&expanded))
}

fn tool_result(value: &impl Serialize) -> Value {
    let text = serde_json::to_string_pretty(value).unwrap_or_else(|_| "{}".to_string());
    json!({ "content": [{ "type": "text", "text": text }] })
}

fn tool_error(message: &str) -> Value {
    json!({ "content": [{ "type": "text", "text": message }], "isError": true })
}

fn error_reply(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    tokio::task::spawn_blocking(work).await.ok()
}

fn demo_enabled() -> bool {
    is_demo() && std::env::var("STOW_DEMO_CLAUDE").is_ok_and(|value| value == "1")
}

// The command Claude runs. Inside an app bundle that is the bundle's own executable, which stays put across updates.
fn executable() -> String {
    std::env::current_exe().ok().and_then(|path| std::fs::canonicalize(path).ok()).map(|path| path.to_string_lossy().to_string()).unwrap_or_default()
}

fn desktop_dir() -> PathBuf {
    PathBuf::from(crate::paths::home_dir()).join("Library/Application Support/Claude")
}

fn desktop_config() -> PathBuf {
    desktop_dir().join("claude_desktop_config.json")
}

// Ok(None) when there is no file yet. An Err means a file Spaera must not touch, because it could not read it.
fn read_desktop_config() -> Result<Option<Value>, ()> {
    match std::fs::read_to_string(desktop_config()) {
        Ok(text) if text.trim().is_empty() => Ok(None),
        Ok(text) => serde_json::from_str::<Value>(&text).ok().filter(Value::is_object).map(Some).ok_or(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(()),
    }
}

pub fn desktop_lists(config: &Value, command: &str) -> bool {
    config.get("mcpServers").and_then(Value::as_object).is_some_and(|servers| {
        servers.values().any(|server| server.get("command").and_then(Value::as_str) == Some(command) && server.get("args").is_some_and(|args| args == &json!(["--mcp"])))
    })
}

/// The config with a `spaera` server added or updated. Other servers and settings stay as they were.
pub fn with_spaera(mut config: Value, command: &str) -> Result<Value, String> {
    if command.is_empty() {
        return Err("Spaera could not find its own app.".to_string());
    }
    let Some(object) = config.as_object_mut() else {
        return Err("Claude's settings file is not what Spaera expected, so it left it as it is.".to_string());
    };
    let servers = object.entry("mcpServers").or_insert_with(|| json!({}));
    let Some(servers) = servers.as_object_mut() else {
        return Err("Claude's settings file is not what Spaera expected, so it left it as it is.".to_string());
    };
    servers.insert("spaera".to_string(), json!({ "command": command, "args": ["--mcp"] }));
    Ok(config)
}

fn restrict(path: &std::path::Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
}

// The socket is already private to this account; this also turns away anything another account somehow opened.
fn same_user(stream: &tokio::net::UnixStream) -> bool {
    stream.peer_cred().is_ok_and(|cred| cred.uid() == unsafe { libc::getuid() })
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poison| poison.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::StorageChild;

    #[test]
    fn negotiates_a_known_version_or_the_newest() {
        assert_eq!(negotiate(Some("2025-06-18")), "2025-06-18");
        assert_eq!(negotiate(Some("2024-11-05")), "2024-11-05");
        assert_eq!(negotiate(Some("1999-01-01")), PROTOCOLS[0]);
        assert_eq!(negotiate(None), PROTOCOLS[0]);
    }

    #[test]
    fn notifications_get_no_answer() {
        let request = parse_request(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).ok().unwrap();
        assert!(request.id.is_none());
        assert!(matches!(parse_request(&json!({ "jsonrpc": "2.0", "result": {} })), Err(None)));
        assert!(matches!(parse_request(&json!([{ "method": "ping", "id": 1 }])), Err(Some(_))));
    }

    #[test]
    fn every_tool_has_a_schema_and_only_two_change_anything() {
        let tools = tools();
        let names: Vec<&str> = tools.iter().filter_map(|tool| tool["name"].as_str()).collect();
        assert_eq!(names.len(), 10);
        for tool in &tools {
            assert_eq!(tool["inputSchema"]["type"], "object");
            assert!(tool["description"].as_str().is_some_and(|text| !text.is_empty()));
        }
        let changing: Vec<&str> = tools.iter().filter(|tool| tool["annotations"]["readOnlyHint"] == false).filter_map(|tool| tool["name"].as_str()).collect();
        assert_eq!(changing, vec!["scan_mac", "move_to_bin", "put_back"]);
        let destructive: Vec<&str> = tools.iter().filter(|tool| tool["annotations"]["destructiveHint"] == true).filter_map(|tool| tool["name"].as_str()).collect();
        assert_eq!(destructive, vec!["move_to_bin"]);
        for permanent in ["empty", "clean", "remove", "left_alone", "delete"] {
            assert!(!names.iter().any(|name| name.contains(permanent)), "{permanent}");
        }
    }

    #[test]
    fn paths_must_be_absolute_and_are_deduplicated() {
        let home = crate::paths::home_dir();
        assert_eq!(paths_arg(&json!({ "paths": ["~/Library/Caches/", "~/Library/Caches"] })).unwrap(), vec![format!("{home}/Library/Caches")]);
        assert!(paths_arg(&json!({ "paths": ["Library/Caches"] })).is_err());
        assert!(paths_arg(&json!({ "paths": [] })).is_err());
        assert!(paths_arg(&json!({ "paths": "~/x" })).is_err());
        assert!(paths_arg(&json!({ "paths": ["/a\0b"] })).is_err());
        let many: Vec<String> = (0..=MAX_PATHS).map(|index| format!("/tmp/{index}")).collect();
        assert!(paths_arg(&json!({ "paths": many })).is_err());
        assert_eq!(path_arg(&json!({ "path": "/Users/alex/Downloads/" }), "path").unwrap(), "/Users/alex/Downloads");
        assert!(path_arg(&json!({}), "path").is_err());
    }

    fn item(path: &str, verdict: Verdict, trashable: bool, children: Vec<StorageChild>) -> StorageItem {
        StorageItem {
            id: "x".into(),
            title: "X".into(),
            path: path.into(),
            bytes: 10,
            verdict,
            group: "caches".into(),
            summary: "Item summary.".into(),
            detail: String::new(),
            children,
            trashable,
            lift_from_parent: false,
            shadow: false,
            complete: true,
            limited: false,
        }
    }

    fn child(path: &str, verdict: Verdict, bytes: u64) -> StorageChild {
        StorageChild { name: crate::paths::basename(path), path: path.into(), bytes, verdict, summary: "Child summary.".into(), trashable: true, kind: None }
    }

    #[test]
    fn overview_offers_only_what_spaera_would_and_honours_left_alone() {
        let caches = item(
            "/Users/alex/Library/Caches",
            Verdict::Clear,
            true,
            vec![child("/Users/alex/Library/Caches/a", Verdict::Clear, 1), child("/Users/alex/Library/Caches/b", Verdict::Keep, 5)],
        );
        let value = overview_item(&caches, &[]);
        assert_eq!(value["offeredForBin"], true);
        assert_eq!(value["biggest"][0]["path"], "/Users/alex/Library/Caches/b");
        assert_eq!(value["biggest"][0]["offeredForBin"], false);
        assert_eq!(value["biggest"][1]["offeredForBin"], true);
        let alone = overview_item(&caches, &["/Users/alex/Library/Caches/a".to_string()]);
        assert_eq!(alone["offeredForBin"], false);
        assert_eq!(alone["biggest"][1]["offeredForBin"], false);
        let documents = item("/Users/alex/Documents", Verdict::Keep, false, vec![]);
        assert_eq!(overview_item(&documents, &[])["offeredForBin"], false);
    }

    #[test]
    fn summaries_come_from_the_scan() {
        let items = vec![item("/Users/alex/Library/Caches", Verdict::Clear, true, vec![child("/Users/alex/Library/Caches/a", Verdict::Clear, 1)])];
        assert_eq!(summary_for(&items, "/Users/alex/Library/Caches/").as_deref(), Some("Item summary."));
        assert_eq!(summary_for(&items, "/Users/alex/Library/Caches/a").as_deref(), Some("Child summary."));
        assert_eq!(summary_for(&items, "/Users/alex/Other"), None);
    }

    #[test]
    fn desktop_config_keeps_everything_else() {
        let config = json!({ "mcpServers": { "other": { "command": "x" } }, "globalShortcut": "Cmd+Space" });
        let updated = with_spaera(config, "/Applications/Spaera.app/Contents/MacOS/stow").unwrap();
        assert_eq!(updated["globalShortcut"], "Cmd+Space");
        assert_eq!(updated["mcpServers"]["other"]["command"], "x");
        assert!(desktop_lists(&updated, "/Applications/Spaera.app/Contents/MacOS/stow"));
        assert!(!desktop_lists(&updated, "/elsewhere/stow"));
        assert!(with_spaera(json!({}), "/s").unwrap()["mcpServers"]["spaera"]["args"] == json!(["--mcp"]));
        assert!(with_spaera(json!({ "mcpServers": [] }), "/s").is_err());
        assert!(with_spaera(json!([]), "/s").is_err());
        assert!(with_spaera(json!({}), "").is_err());
    }
}
