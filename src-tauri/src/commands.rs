use serde::Serialize;
use tauri::{AppHandle, State};

use crate::assistant::open_assistant;
use crate::demo::{self, is_demo};
use crate::info::item_info;
use crate::model::{AppMeta, AssistantResult, FolderRefresh, FolderResult, TrashBatchResult, TrashResult, UpdateResult, app_version};
use crate::volume::read_volume;
use crate::window::apply_theme;
use crate::activity::ActivityTask;
use crate::AppState;

async fn off_main<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(work).await.map_err(|error| error.to_string())
}

pub fn string_arg(value: Option<&serde_json::Value>) -> Option<&str> {
    value.and_then(|value| value.as_str())
}

#[tauri::command(rename = "meta")]
pub fn meta() -> AppMeta {
    AppMeta { version: app_version() }
}

#[tauri::command(rename = "getVolume")]
pub async fn get_volume(state: State<'_, AppState>) -> Result<crate::model::VolumeInfo, String> {
    if is_demo() {
        return Ok(demo::demo_volume());
    }
    let menubar = state.menubar.clone();
    // The window reads the disk again often, so only the first reading is worth a line under the shelves.
    let _busy = (!menubar.has_volume()).then(|| state.activity.begin("volume", None));
    off_main(move || {
        let volume = read_volume()?;
        menubar.note_volume(volume.clone());
        Ok(volume)
    })
    .await?
}

#[tauri::command(rename = "loadScan")]
pub async fn load_scan(state: State<'_, AppState>) -> Result<Option<crate::model::SavedScan>, String> {
    if is_demo() {
        return Ok(Some(demo::demo_scan()));
    }
    let _busy = state.activity.begin("saved", None);
    let db = state.db.clone();
    off_main(move || db.read(|store| store.read_scan())).await
}

#[tauri::command(rename = "emptyTrash")]
pub async fn empty_trash(state: State<'_, AppState>) -> Result<TrashResult, String> {
    if is_demo() {
        return Ok(TrashResult::err("Demo mode does not move files."));
    }
    let result = state.scanner.empty_trash().await;
    if result.ok {
        state.db.write(|store| {
            store.clear_measured_trash();
            store.clear_moved();
        });
    }
    Ok(result)
}

#[tauri::command(rename = "moved")]
pub async fn moved(state: State<'_, AppState>) -> Result<Vec<crate::bin::MovedItem>, String> {
    if is_demo() {
        return Ok(demo::demo_moved());
    }
    let db = state.db.clone();
    off_main(move || db.read(|store| store.read_moved())).await
}

// Only ids cross over. Each must be in Spaera's own list of what it moved, and is checked again before Finder moves it.
#[tauri::command(rename = "putBack")]
pub async fn put_back(state: State<'_, AppState>, ids: Option<serde_json::Value>) -> Result<crate::bin::PutBackResult, String> {
    let fail = |error: &str| crate::bin::PutBackResult { restored: Vec::new(), error: Some(error.to_string()) };
    if is_demo() {
        return Ok(fail("Demo mode does not move files."));
    }
    let Some(list) = ids.as_ref().and_then(|value| value.as_array()) else {
        return Ok(fail("Nothing was picked."));
    };
    let ids: Vec<i64> = list.iter().filter_map(|value| value.as_i64()).take(crate::scanner::MOVE_AT_ONCE).collect();
    if ids.is_empty() {
        return Ok(fail("Nothing was picked."));
    }
    Ok(state.scanner.put_back(ids).await)
}

#[tauri::command(rename = "leftAlone")]
pub async fn left_alone(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    Ok(state.scanner.left_alone())
}

// Leaving a folder alone only ever takes options away, so any absolute path is fine. Rust refuses to move anything inside one.
#[tauri::command(rename = "setLeftAlone")]
pub async fn set_left_alone(state: State<'_, AppState>, path: Option<serde_json::Value>, alone: Option<serde_json::Value>) -> Result<Vec<String>, String> {
    let Some(path) = string_arg(path.as_ref()).filter(|path| crate::guard::valid_path(path) && crate::paths::is_absolute(path)) else {
        return Ok(state.scanner.left_alone());
    };
    let alone = alone.as_ref().and_then(|value| value.as_bool()).unwrap_or(true);
    let path = crate::paths::trim_trailing_slash(path);
    let list = state.scanner.set_left_alone(&path, alone);
    if !is_demo() {
        state.db.write(move |store| store.set_left_alone(&path, alone));
    }
    Ok(list)
}

#[derive(Serialize)]
pub struct Started {
    started: bool,
}

#[tauri::command(rename = "scan")]
pub async fn scan(state: State<'_, AppState>) -> Result<Started, String> {
    if is_demo() {
        return Ok(Started { started: false });
    }
    Ok(Started { started: state.scanner.start().await })
}

#[tauri::command(rename = "reveal")]
pub async fn reveal(state: State<'_, AppState>, path: Option<serde_json::Value>) -> Result<(), String> {
    if is_demo() {
        return Ok(());
    }
    let Some(path) = string_arg(path.as_ref()) else { return Ok(()) };
    if path.is_empty() || path.len() > 4096 || path.contains('\0') {
        return Ok(());
    }
    state.scanner.reveal(path).await;
    Ok(())
}

#[tauri::command(rename = "trash")]
pub async fn trash(state: State<'_, AppState>, path: Option<serde_json::Value>) -> Result<TrashResult, String> {
    if is_demo() {
        return Ok(TrashResult::err("Demo mode does not move files."));
    }
    let Some(path) = string_arg(path.as_ref()) else {
        return Ok(TrashResult::err("That path is not one Spaera measured."));
    };
    if path.is_empty() || path.len() > 4096 || path.contains('\0') {
        return Ok(TrashResult::err("That path is not one Spaera measured."));
    }
    Ok(state.scanner.trash(path).await)
}

#[tauri::command(rename = "trashMany")]
pub async fn trash_many(state: State<'_, AppState>, paths: Option<serde_json::Value>) -> Result<TrashBatchResult, String> {
    if is_demo() {
        return Ok(TrashBatchResult { trashed: Vec::new(), error: Some("Demo mode does not move files.".to_string()), sizes: Some(std::collections::BTreeMap::new()), moved: None });
    }
    let Some(paths) = paths.as_ref().and_then(|value| value.as_array()) else {
        return Ok(TrashBatchResult { trashed: Vec::new(), error: Some("Nothing was selected.".to_string()), sizes: None, moved: None });
    };
    let paths = paths.iter().filter_map(|entry| entry.as_str().map(str::to_string)).collect();
    Ok(state.scanner.trash_many(paths).await)
}

#[tauri::command(rename = "openFolder")]
pub async fn open_folder(state: State<'_, AppState>, path: Option<serde_json::Value>) -> Result<FolderResult, String> {
    if is_demo() {
        let Some(path) = string_arg(path.as_ref()) else {
            return Ok(FolderResult::err("Demo mode does not move files."));
        };
        return Ok(demo::demo_listing(path));
    }
    let Some(path) = string_arg(path.as_ref()) else {
        return Ok(FolderResult::err("That path is not one Spaera measured."));
    };
    Ok(state.scanner.viewed(state.scanner.open_folder(path).await))
}

// Asked for the folder on screen when it changed on disk. It reads and measures, and changes nothing.
#[tauri::command(rename = "refreshFolder")]
pub async fn refresh_folder(state: State<'_, AppState>, path: Option<serde_json::Value>) -> Result<FolderRefresh, String> {
    let Some(path) = string_arg(path.as_ref()) else { return Ok(FolderRefresh::later()) };
    if is_demo() {
        return Ok(FolderRefresh::from(demo::demo_listing(path)));
    }
    Ok(state.scanner.refresh_folder(path).await)
}

#[tauri::command(rename = "goTo")]
pub async fn go_to(state: State<'_, AppState>, path: Option<serde_json::Value>) -> Result<FolderResult, String> {
    if is_demo() {
        let Some(path) = string_arg(path.as_ref()) else {
            return Ok(FolderResult::err("Demo mode does not move files."));
        };
        return Ok(demo::demo_listing(&demo::expand_demo_home(path)));
    }
    let Some(path) = string_arg(path.as_ref()) else {
        return Ok(FolderResult::err("Type a folder path, like ~/Projects."));
    };
    Ok(state.scanner.viewed(state.scanner.go_to(path).await))
}

#[tauri::command(rename = "suggestedFolders")]
pub async fn suggested_folders() -> Result<Vec<crate::model::SuggestedFolder>, String> {
    if is_demo() {
        return Ok(demo::demo_suggested_folders());
    }
    off_main(crate::suggest::suggested_folders).await
}

// The panel must run on the main thread, inside Spaera, so macOS brings it to the front.
#[tauri::command(rename = "pickFolder")]
pub async fn pick_folder(app: AppHandle) -> Option<String> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = sender.send(run_folder_panel());
    })
    .ok()?;
    receiver.await.ok().flatten()
}

fn run_folder_panel() -> Option<String> {
    use objc2_app_kit::{NSModalResponseOK, NSOpenPanel};
    use objc2_foundation::{MainThreadMarker, NSString, NSURL};

    let mtm = MainThreadMarker::new()?;
    let panel = NSOpenPanel::openPanel(mtm);
    panel.setCanChooseDirectories(true);
    panel.setCanChooseFiles(false);
    panel.setAllowsMultipleSelection(false);
    panel.setShowsHiddenFiles(true);
    panel.setPrompt(Some(&NSString::from_str("Go")));
    panel.setMessage(Some(&NSString::from_str("Choose a folder for Spaera to measure.")));
    panel.setDirectoryURL(Some(&NSURL::fileURLWithPath(&NSString::from_str(&crate::paths::home_dir()))));
    if panel.runModal() != NSModalResponseOK {
        return None;
    }
    let path = panel.URL()?.path()?.to_string();
    if path.is_empty() { None } else { Some(path) }
}

#[tauri::command(rename = "info")]
pub async fn info(state: State<'_, AppState>, path: Option<serde_json::Value>) -> Result<Option<crate::model::ItemInfo>, String> {
    let Some(path) = string_arg(path.as_ref()) else { return Ok(None) };
    if is_demo() {
        return Ok(Some(demo::demo_info(path)));
    }
    let _busy = state.activity.begin("info", Some(crate::paths::basename(path)));
    let path = path.to_string();
    Ok(off_main(move || item_info(&path)).await.ok().flatten())
}

#[tauri::command(rename = "setTheme")]
pub fn set_theme(window: tauri::WebviewWindow, choice: Option<serde_json::Value>) {
    let Some(choice) = string_arg(choice.as_ref()) else { return };
    if choice != "system" && choice != "light" && choice != "dark" {
        return;
    }
    apply_theme(&window, choice);
}

#[tauri::command(rename = "checkUpdate")]
pub async fn check_update(state: State<'_, AppState>) -> Result<Option<crate::model::UpdateInfo>, String> {
    if is_demo() {
        return Ok(None);
    }
    let repo = state.updates.lock().unwrap_or_else(|poison| poison.into_inner()).repo();
    let Some(repo) = repo else { return Ok(None) };
    let _busy = state.activity.begin("update", None);
    // A check that failed keeps what the last one found.
    let info = crate::updates::Updates::fetch(&repo).await?;
    state.updates.lock().unwrap_or_else(|poison| poison.into_inner()).set_latest(info.clone());
    Ok(info)
}

#[tauri::command(rename = "downloadUpdate")]
pub async fn download_update(app: AppHandle, state: State<'_, AppState>) -> Result<UpdateResult, String> {
    if is_demo() {
        return Ok(UpdateResult::from(Err("There is no update to download.".into())));
    }
    let (repo, latest) = {
        let updates = state.updates.lock().unwrap_or_else(|poison| poison.into_inner());
        (updates.repo(), updates.latest())
    };
    let _busy = state.activity.begin("download", latest.as_ref().map(|info| info.version.clone()));
    let staged = crate::updates::Updates::download(repo, latest, &app).await;
    Ok(UpdateResult::from(staged.map(|staged| state.updates.lock().unwrap_or_else(|poison| poison.into_inner()).set_staged(staged))))
}

// Takes no arguments: the only app it installs is the one `downloadUpdate` checked and staged.
#[tauri::command(rename = "installUpdate")]
pub async fn install_update(app: AppHandle, state: State<'_, AppState>) -> Result<UpdateResult, String> {
    let staged = state.updates.lock().unwrap_or_else(|poison| poison.into_inner()).staged();
    let Some(staged) = staged else {
        return Ok(UpdateResult::from(Err("Download the update first.".into())));
    };
    let result = off_main(move || crate::updates::install(&staged)).await?;
    if result.is_ok() {
        app.exit(0);
    }
    Ok(UpdateResult::from(result))
}

#[tauri::command(rename = "openReleasePage")]
pub async fn open_release_page(state: State<'_, AppState>) -> Result<(), String> {
    let updates = state.updates.clone();
    off_main(move || updates.lock().unwrap_or_else(|poison| poison.into_inner()).open_page()).await
}

#[tauri::command(rename = "openHelp")]
pub async fn open_help() -> Result<(), String> {
    crate::menu::open_help();
    Ok(())
}

#[tauri::command(rename = "openPlus")]
pub async fn open_plus() -> Result<(), String> {
    crate::menu::open_plus();
    Ok(())
}

#[tauri::command(rename = "fileIcons")]
pub async fn file_icons(state: State<'_, AppState>, paths: Option<serde_json::Value>) -> Result<std::collections::HashMap<String, crate::model::FileIconSet>, String> {
    let Some(list) = paths.as_ref().and_then(|value| value.as_array()) else {
        return Ok(std::collections::HashMap::new());
    };
    let paths: Vec<String> = list.iter().filter_map(|entry| entry.as_str().map(str::to_string)).collect();
    if is_demo() {
        return Ok(demo::demo_icons(&state.icons, &paths));
    }
    let _busy = state.activity.begin("icons", None);
    let icons = state.icons.clone();
    Ok(off_main(move || icons.file_icons(paths)).await.unwrap_or_default())
}

#[tauri::command(rename = "ask")]
pub async fn ask(target: Option<serde_json::Value>, prompt: Option<serde_json::Value>) -> AssistantResult {
    let Some(target) = string_arg(target.as_ref()).map(str::to_string) else {
        return AssistantResult::err("That assistant is not available.");
    };
    if !matches!(target.as_str(), "copy" | "chatgpt" | "claude" | "cursor" | "codex") {
        return AssistantResult::err("That assistant is not available.");
    }
    let Some(prompt) = string_arg(prompt.as_ref()).map(str::to_string) else {
        return AssistantResult::err("That prompt is empty.");
    };
    off_main(move || open_assistant(&target, &prompt)).await.unwrap_or_else(|_| AssistantResult::err("That assistant is not available."))
}

#[tauri::command(rename = "activity")]
pub fn activity(state: State<'_, AppState>) -> Vec<ActivityTask> {
    state.activity.list()
}

#[tauri::command(rename = "devTools")]
pub async fn dev_tools(state: State<'_, AppState>) -> Result<Vec<crate::devtools::DevTool>, String> {
    if is_demo() {
        return Ok(crate::devtools::demo_tools());
    }
    let _busy = state.activity.begin("tools", None);
    let tools = state.devtools.clone();
    off_main(move || tools.report_all()).await
}

// Only a tool id crosses over: each tool's cleanup command is fixed in devtools.rs.
#[tauri::command(rename = "cleanDevTool")]
pub async fn clean_dev_tool(state: State<'_, AppState>, id: Option<serde_json::Value>) -> Result<crate::devtools::DevCleanResult, String> {
    let fail = |error: &str| crate::devtools::DevCleanResult { ok: false, error: Some(error.to_string()), output: String::new(), tool: None };
    let Some(id) = string_arg(id.as_ref()).filter(|id| crate::devtools::DevTools::known(id)).map(str::to_string) else {
        return Ok(fail("Spaera does not know that tool."));
    };
    if is_demo() {
        return Ok(fail("Demo mode does not change anything."));
    }
    let _busy = state.activity.begin("tool-clean", crate::devtools::DevTools::name(&id).map(str::to_string));
    let tools = state.devtools.clone();
    let result = off_main(move || tools.clean(&id)).await;
    state.scanner.hurry();
    result
}

#[tauri::command(rename = "worktrees")]
pub async fn worktrees(state: State<'_, AppState>) -> Result<crate::worktrees::WorktreeReport, String> {
    if is_demo() {
        return Ok(crate::worktrees::demo_worktrees());
    }
    let _busy = state.activity.begin("worktrees", None);
    let worktrees = state.worktrees.clone();
    off_main(move || worktrees.report()).await
}

// Only a path crosses over, and it must be one the last report listed. worktrees.rs checks it again before anything moves.
#[tauri::command(rename = "removeWorktree")]
pub async fn remove_worktree(state: State<'_, AppState>, path: Option<serde_json::Value>) -> Result<crate::worktrees::WorktreeResult, String> {
    let fail = |error: &str| crate::worktrees::WorktreeResult { ok: false, error: Some(error.to_string()), gone: Vec::new(), bytes: 0, moved: None };
    let Some(path) = string_arg(path.as_ref()).filter(|path| crate::guard::valid_path(path)).map(str::to_string) else {
        return Ok(fail("Spaera did not find that worktree. Check again."));
    };
    if is_demo() {
        return Ok(fail("Demo mode does not change anything."));
    }
    // Left alone wins here too. A worktree whose folder is gone has nothing to move, so git's note may still go.
    if let Ok(real) = std::fs::canonicalize(&path) {
        if let Err(reason) = crate::guard::not_left_alone(&[path.as_str(), &real.to_string_lossy()], &state.scanner.left_alone()) {
            return Ok(fail(&reason));
        }
    }
    let _busy = state.activity.begin("worktree-remove", Some(crate::paths::basename(&path)));
    let _moving = state.scanner.moving();
    let worktrees = state.worktrees.clone();
    let result = off_main(move || worktrees.remove(&path)).await?;
    if let Some(moved) = result.moved.as_deref() {
        state.scanner.forget_moved(moved, result.bytes);
    }
    Ok(result)
}

#[tauri::command(rename = "revealWorktree")]
pub async fn reveal_worktree(state: State<'_, AppState>, path: Option<serde_json::Value>) -> Result<(), String> {
    let Some(path) = string_arg(path.as_ref()).filter(|path| crate::guard::valid_path(path)).map(str::to_string) else { return Ok(()) };
    if is_demo() {
        return Ok(());
    }
    let worktrees = state.worktrees.clone();
    off_main(move || worktrees.reveal(&path)).await
}

#[tauri::command(rename = "menuBar")]
pub fn menu_bar(state: State<'_, AppState>) -> crate::menubar::MenuBarPrefs {
    state.menubar.prefs()
}

#[tauri::command(rename = "setMenuBar")]
pub async fn set_menu_bar(state: State<'_, AppState>, shown: Option<serde_json::Value>, alert_gb: Option<serde_json::Value>) -> Result<crate::menubar::MenuBarPrefs, String> {
    let current = state.menubar.prefs();
    let shown = shown.as_ref().and_then(|value| value.as_bool()).unwrap_or(current.shown);
    let alert_gb = alert_gb.as_ref().and_then(|value| value.as_u64()).unwrap_or(current.alert_gb);
    Ok(state.menubar.set_prefs(crate::menubar::MenuBarPrefs { shown, alert_gb }))
}

// What the window's last scan says is safe to delete, for the menu bar item and the low-space note.
#[tauri::command(rename = "setReadyBytes")]
pub async fn set_ready_bytes(state: State<'_, AppState>, bytes: Option<serde_json::Value>) -> Result<(), String> {
    let bytes = bytes.as_ref().and_then(|value| value.as_u64()).unwrap_or(0);
    let menubar = state.menubar.clone();
    off_main(move || menubar.set_ready(bytes)).await
}

#[tauri::command(rename = "systemData")]
pub async fn system_data(state: State<'_, AppState>) -> Result<Vec<crate::systemdata::SystemPart>, String> {
    if is_demo() {
        return Ok(crate::systemdata::demo_parts());
    }
    let _busy = state.activity.begin("system-data", None);
    off_main(crate::systemdata::report).await
}

// Machines: a paired machine is low on space (the window decides when; Rust words the note).
#[tauri::command(rename = "notifyMachineLow")]
pub async fn notify_machine_low(name: Option<serde_json::Value>, free_bytes: Option<serde_json::Value>) -> Result<(), String> {
    let Some(name) = string_arg(name.as_ref()).map(str::to_string) else { return Ok(()) };
    let Some(free) = free_bytes.as_ref().and_then(|value| value.as_u64()) else { return Ok(()) };
    off_main(move || crate::menubar::notify_machine_low(&name, free)).await
}

// Machines: the window's relay keys, kept in the Keychain (see vault.rs).
#[tauri::command(rename = "remoteVault")]
pub async fn remote_vault() -> Result<Option<String>, String> {
    off_main(crate::vault::read).await?
}

#[tauri::command(rename = "setRemoteVault")]
pub async fn set_remote_vault(value: Option<serde_json::Value>) -> Result<(), String> {
    let Some(value) = string_arg(value.as_ref()).map(str::to_string) else { return Err("Nothing to save.".into()) };
    off_main(move || crate::vault::write(&value)).await?
}

// Claude: the local MCP server (mcp.rs). Turning it on only lets Claude read and ask; every move is still confirmed here.
#[tauri::command(rename = "claude")]
pub async fn claude(state: State<'_, AppState>) -> Result<crate::mcp::ClaudePrefs, String> {
    let claude = state.claude.clone();
    off_main(move || claude.prefs()).await
}

#[tauri::command(rename = "setClaude")]
pub async fn set_claude(state: State<'_, AppState>, enabled: Option<serde_json::Value>) -> Result<crate::mcp::ClaudePrefs, String> {
    let enabled = enabled.as_ref().and_then(|value| value.as_bool()).unwrap_or(false);
    let claude = state.claude.clone();
    off_main(move || claude.set_enabled(enabled)).await
}

#[tauri::command(rename = "addClaudeDesktop")]
pub async fn add_claude_desktop(state: State<'_, AppState>) -> Result<crate::mcp::ClaudePrefs, String> {
    if is_demo() {
        return Err("Demo mode does not change anything.".into());
    }
    let claude = state.claude.clone();
    off_main(move || claude.add_to_desktop()).await?
}

// The person's answer to a Move to Bin request from Claude. Only an id Rust is waiting on is used; the move itself went through trashMany.
#[tauri::command(rename = "claudeAnswer")]
pub async fn claude_answer(state: State<'_, AppState>, id: Option<serde_json::Value>, answer: Option<serde_json::Value>) -> Result<(), String> {
    let Some(id) = id.as_ref().and_then(|value| value.as_u64()) else { return Ok(()) };
    let answer = answer.and_then(|value| serde_json::from_value::<crate::mcp::Answer>(value).ok()).unwrap_or_default();
    state.claude.answer(id, answer);
    Ok(())
}
