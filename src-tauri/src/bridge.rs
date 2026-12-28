//! `Spaera --mcp`: what Claude runs. It starts no window and reads nothing on disk; it pipes Claude's messages to the
//! running app over its socket (see `mcp.rs`), opening Spaera first if it is closed. When Spaera cannot be reached it still
//! answers, so Claude can tell the person to open Spaera instead of failing quietly.

use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

const CLOSED: &str = "Spaera is not open, and it could not be opened. Ask the person to open Spaera, then try again.";

pub fn run() {
    let out = Arc::new(Mutex::new(std::io::stdout()));
    let mut link: Option<(UnixStream, Arc<AtomicBool>)> = None;
    let mut launched = false;
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        if link.as_ref().is_some_and(|(_, alive)| !alive.load(Ordering::SeqCst)) {
            link = None;
        }
        if link.is_none() {
            link = connect(&mut launched).map(|stream| follow(stream, out.clone()));
        }
        let sent = link.as_mut().is_some_and(|(stream, _)| stream.write_all(format!("{}\n", line.trim()).as_bytes()).is_ok());
        if !sent {
            link = None;
            if let Some(reply) = answer_alone(&line) {
                write_line(&out, &reply.to_string());
            }
        }
    }
}

fn socket() -> PathBuf {
    crate::mcp::socket_path()
}

fn connect(launched: &mut bool) -> Option<UnixStream> {
    if let Ok(stream) = UnixStream::connect(socket()) {
        return Some(stream);
    }
    if *launched {
        return None;
    }
    *launched = true;
    let bundle = app_bundle()?;
    // -g keeps Spaera behind whatever the person is using; it comes forward only to ask before a move.
    std::process::Command::new("/usr/bin/open").arg("-g").arg(&bundle).status().ok()?;
    let deadline = Instant::now() + Duration::from_secs(20);
    while Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(250));
        if let Ok(stream) = UnixStream::connect(socket()) {
            return Some(stream);
        }
    }
    None
}

// The .app this executable sits in. A development build has none, so nothing is opened.
fn app_bundle() -> Option<PathBuf> {
    let exe = std::fs::canonicalize(std::env::current_exe().ok()?).ok()?;
    exe.ancestors().find(|path| path.extension().is_some_and(|extension| extension == "app")).map(PathBuf::from)
}

// Copies the app's answers to Claude until the app goes away.
fn follow(stream: UnixStream, out: Arc<Mutex<std::io::Stdout>>) -> (UnixStream, Arc<AtomicBool>) {
    let alive = Arc::new(AtomicBool::new(true));
    if let Ok(reader) = stream.try_clone() {
        let alive = alive.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(reader).lines() {
                let Ok(line) = line else { break };
                write_line(&out, &line);
            }
            alive.store(false, Ordering::SeqCst);
        });
    } else {
        alive.store(false, Ordering::SeqCst);
    }
    (stream, alive)
}

fn write_line(out: &Mutex<std::io::Stdout>, line: &str) {
    let mut out = out.lock().unwrap_or_else(|poison| poison.into_inner());
    let _ = writeln!(out, "{line}");
    let _ = out.flush();
}

/// What Claude hears while Spaera is closed: the usual tools, each saying Spaera needs to be open.
pub fn answer_alone(line: &str) -> Option<Value> {
    let message: Value = serde_json::from_str(line).ok()?;
    let id = message.get("id").filter(|id| id.is_string() || id.is_number())?.clone();
    let result = match message.get("method").and_then(Value::as_str)? {
        "initialize" => json!({
            "protocolVersion": crate::mcp::negotiate(message.pointer("/params/protocolVersion").and_then(Value::as_str)),
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "spaera", "title": "Spaera", "version": crate::model::app_version() },
            "instructions": CLOSED
        }),
        "ping" => json!({}),
        "tools/list" => json!({ "tools": crate::mcp::tools() }),
        "tools/call" => json!({ "content": [{ "type": "text", "text": CLOSED }], "isError": true }),
        _ => return Some(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "Spaera does not know that method." } })),
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_while_spaera_is_closed() {
        let init = answer_alone(r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}"#).unwrap();
        assert_eq!(init["result"]["protocolVersion"], "2025-06-18");
        let list = answer_alone(r#"{"jsonrpc":"2.0","id":"a","method":"tools/list"}"#).unwrap();
        assert_eq!(list["id"], "a");
        assert!(list["result"]["tools"].as_array().is_some_and(|tools| !tools.is_empty()));
        let call = answer_alone(r#"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"scan_mac"}}"#).unwrap();
        assert_eq!(call["result"]["isError"], true);
        assert!(answer_alone(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#).is_none());
        assert!(answer_alone("not json").is_none());
    }
}
