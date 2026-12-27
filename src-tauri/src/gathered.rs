//! Rows that gather folders and files from many places: project build output, old toolchains, replaced editor
//! extensions, Android emulators, old coding agent chats, chat app media, old screenshots and unfinished downloads.
//! Each finder only names candidates. The scanner measures them, and `guard` still decides what may go to the Bin.

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::process::Command;
use std::time::{Duration, Instant, SystemTime};

use crate::model::Verdict;
use crate::paths;

/// One folder or file a finder offers.
#[derive(Debug, Clone, PartialEq)]
pub struct Found {
    pub path: String,
    pub name: String,
    pub verdict: Verdict,
    pub trashable: bool,
    pub summary: String,
}

impl Found {
    fn new(path: String, name: String, verdict: Verdict, summary: impl Into<String>) -> Self {
        Self { path, name, verdict, trashable: true, summary: summary.into() }
    }
}

/// A gathered row: how it reads, and the finder that fills it.
pub struct Gather {
    pub id: &'static str,
    pub title: &'static str,
    pub group: &'static str,
    pub verdict: Verdict,
    pub summary: &'static str,
    pub detail: &'static str,
    /// Where the rows come from, shown in place of a path.
    pub find: fn(&str) -> Vec<Found>,
    /// Rows smaller than this are left out.
    pub min_bytes: u64,
    /// The finder checked each row itself (a screenshot, a download that never finished), so its label wins over the
    /// folder that holds it, such as the Desktop, which Spaera otherwise keeps.
    pub screened: bool,
}

const MB: u64 = 1_000_000;
const DAY: Duration = Duration::from_secs(24 * 60 * 60);

/// Gathered rows other than project folders, which come from one walk and fill two rows (see `project_folders`).
pub static GATHERS: &[Gather] = &[
    Gather {
        id: "old-toolchains",
        title: "Old toolchains",
        group: "Developer",
        verdict: Verdict::Optional,
        summary: "Rust, Node and Python versions you are not using by default, and extra copies of Xcode.",
        detail: "Version managers keep every version you ever installed. Spaera keeps the default and the newest of each, and offers the rest. If a project asks for a version you moved, its version manager installs it again. Spaera does not remove apps, so an extra copy of Xcode is only listed: drag it to the Bin in Finder.",
        find: toolchains,
        min_bytes: 10 * MB,
        screened: false,
    },
    Gather {
        id: "editor-extensions",
        title: "Replaced editor extensions",
        group: "Developer",
        verdict: Verdict::Clear,
        summary: "Older copies of extensions that VS Code, Cursor and similar editors already updated.",
        detail: "Editors install an extension's new version beside the old one and do not always remove the old one. Spaera only offers a copy when a newer copy of the same extension sits next to it, or when the editor itself marked it for removal. The version in use stays.",
        find: editor_extensions,
        min_bytes: 1,
        screened: false,
    },
    Gather {
        id: "android-emulators",
        title: "Android emulators",
        group: "Developer",
        verdict: Verdict::Optional,
        summary: "Virtual devices from Android Studio. Running ones are left out.",
        detail: "Each emulator keeps its own disk, apps and snapshots. Android Studio can create the device again, but whatever you saved inside it goes with it. Delete it from Android Studio's Device Manager afterwards so the list stays tidy.",
        find: android_emulators,
        min_bytes: MB,
        screened: false,
    },
    Gather {
        id: "agent-chats",
        title: "Old coding agent chats",
        group: "Developer",
        verdict: Verdict::Optional,
        summary: "Claude Code and Codex conversations nobody has touched in 30 days.",
        detail: "Coding agents save every conversation so you can resume it. These have not changed in 30 days. Your code is not in here. Moving one means you cannot resume that conversation, until you put it back.",
        find: agent_chats,
        min_bytes: MB,
        screened: false,
    },
    Gather {
        id: "chat-media",
        title: "Chat app media",
        group: "Messages and mail",
        verdict: Verdict::Optional,
        summary: "Photos, videos and files that WhatsApp and Telegram saved on this Mac.",
        detail: "Telegram downloads media again from its cloud when you open a chat. WhatsApp keeps media on your phone, so whatever your phone no longer has is only here. Spaera can only see these with Full Disk Access.",
        find: chat_media,
        min_bytes: MB,
        screened: false,
    },
    Gather {
        id: "old-screenshots",
        title: "Old screenshots",
        group: "Your files",
        verdict: Verdict::Optional,
        summary: "Screenshots and screen recordings older than three months.",
        detail: "Spotlight marks every screenshot and screen recording macOS takes. These are more than three months old and sit in Desktop, Documents, Downloads, Pictures, Movies or your screenshot folder. They are yours, so none is ticked for you. Open one before you decide.",
        find: old_screenshots,
        min_bytes: 1,
        screened: true,
    },
    Gather {
        id: "unfinished-downloads",
        title: "Unfinished downloads",
        group: "Downloads",
        verdict: Verdict::Clear,
        summary: "Downloads that stopped part way and were never picked up again.",
        detail: "Browsers leave a partial file behind when a download fails or you cancel it. Spaera only offers ones that have not changed for a day, so a download still running stays. Start the download again if you still want the file.",
        find: unfinished_downloads,
        min_bytes: 1,
        screened: true,
    },
];

/// Whether a gathered row's own labels win over the folders that hold its files.
pub fn screened(id: &str) -> bool {
    GATHERS.iter().any(|gather| gather.id == id && gather.screened)
}

fn modified(path: &str) -> Option<SystemTime> {
    std::fs::symlink_metadata(path).and_then(|meta| meta.modified()).ok()
}

fn older_than(time: Option<SystemTime>, age: Duration, now: SystemTime) -> bool {
    time.and_then(|time| now.duration_since(time).ok()).is_some_and(|elapsed| elapsed > age)
}

fn dir_names(dir: &str) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    entries.flatten().map(|entry| entry.file_name().to_string_lossy().into_owned()).collect()
}

fn real_dirs(dir: &str) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| !name.starts_with('.'))
        .collect()
}

/// Compares version strings part by part as numbers, so `1.10.0` is newer than `1.9.3`.
pub fn cmp_versions(a: &str, b: &str) -> Ordering {
    let numbers = |text: &str| -> Vec<u64> {
        text.split(|c: char| !c.is_ascii_digit()).filter(|part| !part.is_empty()).map(|part| part.parse().unwrap_or(0)).collect()
    };
    numbers(a).cmp(&numbers(b))
}

// ---------------------------------------------------------------------------------------------------------------
// Project folders

/// Folders in the home folder that never hold projects.
const PROJECT_SKIP: &[&str] = &["Library", "Applications", "Pictures", "Music", "Movies", "Public"];
const PROJECT_DEPTH: usize = 6;
const PROJECT_FOLDERS: usize = 120_000;
const PROJECT_TIME: Duration = Duration::from_secs(25);
const PROJECT_FOUND: usize = 200;

/// What a folder inside a project is, from its name, the names beside it and, for virtual environments, inside it.
pub fn project_kind(name: &str, siblings: &[String], inside: impl Fn() -> Vec<String>) -> Option<(Verdict, &'static str)> {
    let has = |marker: &str| siblings.iter().any(|sibling| sibling == marker);
    Some(match name {
        "node_modules" => (Verdict::Optional, "Dependencies for this project. The project stays. Install again when you need them."),
        "target" if has("Cargo.toml") => (Verdict::Clear, "Rust build output. Cargo builds it again. Your source stays."),
        ".next" if has("package.json") => (Verdict::Clear, "Next.js build output and cache. The next build or dev run makes it again."),
        ".nuxt" if has("package.json") => (Verdict::Clear, "Nuxt build output. The next build or dev run makes it again."),
        ".svelte-kit" if has("package.json") => (Verdict::Clear, "SvelteKit build output. The next build or dev run makes it again."),
        ".turbo" => (Verdict::Clear, "Turborepo's local cache. Tasks run in full once, then cache again."),
        ".parcel-cache" => (Verdict::Clear, "Parcel's build cache. The next build takes longer once."),
        ".angular" if has("angular.json") => (Verdict::Clear, "Angular's build cache. The next build takes longer once."),
        ".build" if has("Package.swift") => (Verdict::Clear, "Swift package build output. The next build makes it again."),
        ".gradle" if has("build.gradle") || has("build.gradle.kts") || has("settings.gradle") || has("settings.gradle.kts") => {
            (Verdict::Clear, "Gradle's cache for this project. The next build makes it again.")
        }
        ".venv" | "venv" if inside().iter().any(|entry| entry == "pyvenv.cfg") => {
            (Verdict::Optional, "A Python virtual environment. The project stays. Create it again and reinstall its packages when you need it.")
        }
        _ => return None,
    })
}

/// Dependency and build folders inside projects anywhere in the home folder, outside Library and media folders.
/// Stops after a fixed number of folders or seconds, so a huge home folder cannot hold up the scan.
pub fn project_folders(home: &str) -> Vec<Found> {
    let deadline = Instant::now() + PROJECT_TIME;
    let mut stack: Vec<(String, usize)> = real_dirs(home)
        .into_iter()
        .filter(|name| !PROJECT_SKIP.contains(&name.as_str()))
        .map(|name| (paths::join(&[home, &name]), 1))
        .collect();
    let mut visited = 0;
    let mut found = Vec::new();
    while let Some((dir, depth)) = stack.pop() {
        visited += 1;
        if visited > PROJECT_FOLDERS || found.len() >= PROJECT_FOUND || Instant::now() > deadline {
            break;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        let entries: Vec<(String, bool)> = entries
            .flatten()
            .map(|entry| (entry.file_name().to_string_lossy().into_owned(), entry.file_type().is_ok_and(|kind| kind.is_dir())))
            .collect();
        let names: Vec<String> = entries.iter().map(|(name, _)| name.clone()).collect();
        let project = paths::basename(&dir);
        for (name, is_dir) in &entries {
            if !is_dir {
                continue;
            }
            let full = paths::join(&[&dir, name]);
            if let Some((verdict, summary)) = project_kind(name, &names, || dir_names(&full)) {
                found.push(Found::new(full, format!("{project}/{name}"), verdict, summary));
                continue;
            }
            let skipped = name.starts_with('.') || name == "dist" || name.ends_with(".app") || name.ends_with(".photoslibrary") || name.ends_with(".xcarchive");
            if !skipped && depth < PROJECT_DEPTH {
                stack.push((full, depth + 1));
            }
        }
    }
    distinct_names(&mut found);
    found
}

/// Rows read `project/node_modules`. Where two projects share a folder name, such as several `backend` folders,
/// each name takes in more of its path until every row reads differently.
pub fn distinct_names(found: &mut [Found]) {
    let parts: Vec<Vec<String>> = found.iter().map(|entry| entry.path.split('/').filter(|part| !part.is_empty()).map(str::to_string).collect()).collect();
    let mut depth = vec![2usize; found.len()];
    for _ in 0..PROJECT_DEPTH + 2 {
        let names: Vec<String> = parts.iter().zip(&depth).map(|(path, &take)| path[path.len().saturating_sub(take)..].join("/")).collect();
        let mut counts: HashMap<&str, usize> = HashMap::new();
        for name in &names {
            *counts.entry(name.as_str()).or_default() += 1;
        }
        let repeated: Vec<usize> = (0..names.len()).filter(|&index| counts[names[index].as_str()] > 1 && depth[index] < parts[index].len()).collect();
        for (entry, name) in found.iter_mut().zip(&names) {
            entry.name = name.clone();
        }
        if repeated.is_empty() {
            return;
        }
        for index in repeated {
            depth[index] += 1;
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Toolchains

/// Versions to offer from one version manager: every one except the default and the newest.
pub fn spare_versions(versions: &[String], default: Option<&str>) -> Vec<String> {
    if versions.len() < 2 {
        return Vec::new();
    }
    let newest = versions.iter().max_by(|a, b| cmp_versions(a, b)).cloned();
    let default = default.map(|value| value.trim().trim_start_matches('v').to_string()).filter(|value| !value.is_empty());
    // A default like `22` or `3.12` keeps the newest version it matches.
    let default_match = default.as_ref().and_then(|wanted| {
        versions
            .iter()
            .filter(|version| {
                let bare = version.trim_start_matches('v');
                bare == wanted || bare.starts_with(&format!("{wanted}.")) || bare.starts_with(&format!("{wanted}-"))
            })
            .max_by(|a, b| cmp_versions(a, b))
            .cloned()
    });
    versions.iter().filter(|version| Some(*version) != newest.as_ref() && Some(*version) != default_match.as_ref()).cloned().collect()
}

/// The default toolchain in `~/.rustup/settings.toml`.
pub fn rustup_default(settings: &str) -> Option<String> {
    settings.lines().find_map(|line| {
        let rest = line.trim().strip_prefix("default_toolchain")?.trim_start().strip_prefix('=')?;
        Some(rest.trim().trim_matches('"').to_string())
    })
}

fn read(path: &str) -> String {
    std::fs::read_to_string(path).unwrap_or_default()
}

fn toolchains(home: &str) -> Vec<Found> {
    let mut found = Vec::new();

    // rustup: a default like `stable` keeps `stable-aarch64-apple-darwin`.
    let rustup = paths::join(&[home, ".rustup/toolchains"]);
    let installed = real_dirs(&rustup);
    if installed.len() > 1 {
        let default = rustup_default(&read(&paths::join(&[home, ".rustup/settings.toml"])));
        for name in installed {
            let is_default = default.as_ref().is_some_and(|wanted| name == *wanted || name.starts_with(&format!("{wanted}-")));
            let channel = name.starts_with("stable") || name.starts_with("beta") || name.starts_with("nightly");
            if !is_default && !channel {
                found.push(Found::new(paths::join(&[&rustup, &name]), name, Verdict::Optional, "A Rust toolchain that is not your default. rustup installs it again if a project asks for it."));
            }
        }
    }

    // nvm and fnm keep Node versions side by side.
    let nvm = paths::join(&[home, ".nvm/versions/node"]);
    let nvm_default = read(&paths::join(&[home, ".nvm/alias/default"]));
    let nvm_default = nvm_default.trim();
    let nvm_default = (!nvm_default.contains('/') && !nvm_default.contains('*') && nvm_default != "node" && nvm_default != "stable").then_some(nvm_default);
    for version in spare_versions(&real_dirs(&nvm), nvm_default) {
        found.push(Found::new(paths::join(&[&nvm, &version]), version, Verdict::Optional, "A Node version nvm keeps that is not your default or the newest. Global packages installed with it go too."));
    }
    for root in [".local/share/fnm/node-versions", "Library/Application Support/fnm/node-versions"] {
        let fnm = paths::join(&[home, root]);
        let default = std::fs::read_link(paths::join(&[&paths::dirname(&fnm), "aliases/default"]))
            .ok()
            .map(|target| paths::basename(&paths::dirname(&target.to_string_lossy())));
        for version in spare_versions(&real_dirs(&fnm), default.as_deref()) {
            found.push(Found::new(paths::join(&[&fnm, &version]), version, Verdict::Optional, "A Node version fnm keeps that is not your default or the newest."));
        }
    }

    // pyenv: virtual environments built on a version keep it.
    let pyenv = paths::join(&[home, ".pyenv/versions"]);
    let global = read(&paths::join(&[home, ".pyenv/version"]));
    let global = global.lines().next().map(str::trim).filter(|line| !line.is_empty() && *line != "system");
    let versions: Vec<String> = real_dirs(&pyenv)
        .into_iter()
        .filter(|name| name.chars().next().is_some_and(|c| c.is_ascii_digit()))
        .filter(|name| !std::fs::symlink_metadata(paths::join(&[&pyenv, name])).is_ok_and(|meta| meta.file_type().is_symlink()))
        .collect();
    for version in spare_versions(&versions, global) {
        let path = paths::join(&[&pyenv, &version]);
        if !real_dirs(&paths::join(&[&path, "envs"])).is_empty() {
            continue;
        }
        found.push(Found::new(path, version, Verdict::Optional, "A Python version pyenv keeps that is not your global version or the newest."));
    }

    // Copies of Xcode beside the one in use. Listed only: Spaera never removes apps.
    let selected = Command::new("/usr/bin/xcode-select")
        .arg("-p")
        .output()
        .ok()
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string())
        .unwrap_or_default();
    for name in dir_names("/Applications") {
        if !name.starts_with("Xcode") || !name.ends_with(".app") {
            continue;
        }
        let path = paths::join(&["/Applications", &name]);
        if selected.starts_with(&format!("{path}/")) {
            continue;
        }
        let mut copy = Found::new(path, name, Verdict::Optional, "Another copy of Xcode, not the one in use. Spaera does not remove apps: drag it to the Bin in Finder if you no longer need it.");
        copy.trashable = false;
        found.push(copy);
    }
    found
}

// ---------------------------------------------------------------------------------------------------------------
// Editor extensions

/// Splits an extension folder name like `ms-python.python-2024.1.0-darwin-arm64` into its id with any platform
/// (`ms-python.python@darwin-arm64`) and its version (`2024.1.0`).
pub fn extension_parts(folder: &str) -> Option<(String, String)> {
    let dot = folder.find('.')?;
    let bytes = folder.as_bytes();
    let split = (dot..folder.len().saturating_sub(1)).find(|&index| bytes[index] == b'-' && bytes[index + 1].is_ascii_digit())?;
    let id = &folder[..split];
    let rest = &folder[split + 1..];
    let version_end = rest.find(|c: char| !(c.is_ascii_digit() || c == '.')).unwrap_or(rest.len());
    let version = &rest[..version_end];
    let platform = rest[version_end..].trim_start_matches('-');
    if version.is_empty() {
        return None;
    }
    let key = if platform.is_empty() { id.to_lowercase() } else { format!("{}@{}", id.to_lowercase(), platform) };
    Some((key, version.to_string()))
}

/// Extension folders an editor replaced: older than another copy of the same extension, or marked in `.obsolete`.
pub fn replaced_extensions(folders: &[String], obsolete: &HashSet<String>) -> Vec<String> {
    let mut newest: HashMap<String, String> = HashMap::new();
    for folder in folders {
        let Some((key, version)) = extension_parts(folder) else { continue };
        let keep = newest.get(&key).is_none_or(|best| cmp_versions(&version, best) == Ordering::Greater);
        if keep {
            newest.insert(key, version);
        }
    }
    folders
        .iter()
        .filter(|folder| {
            if obsolete.contains(*folder) {
                return true;
            }
            let Some((key, version)) = extension_parts(folder) else { return false };
            newest.get(&key).is_some_and(|best| cmp_versions(&version, best) == Ordering::Less)
        })
        .cloned()
        .collect()
}

const EDITORS: &[(&str, &str)] = &[
    (".vscode/extensions", "VS Code"),
    (".vscode-insiders/extensions", "VS Code Insiders"),
    (".cursor/extensions", "Cursor"),
    (".windsurf/extensions", "Windsurf"),
    (".vscode-oss/extensions", "VSCodium"),
];

fn editor_extensions(home: &str) -> Vec<Found> {
    let mut found = Vec::new();
    for (relative, editor) in EDITORS {
        let root = paths::join(&[home, relative]);
        let folders = real_dirs(&root);
        if folders.is_empty() {
            continue;
        }
        let obsolete: HashSet<String> = serde_json::from_str::<serde_json::Value>(&read(&paths::join(&[&root, ".obsolete"])))
            .ok()
            .and_then(|value| value.as_object().map(|map| map.keys().cloned().collect()))
            .unwrap_or_default();
        for folder in replaced_extensions(&folders, &obsolete) {
            found.push(Found::new(paths::join(&[&root, &folder]), folder, Verdict::Clear, format!("An older copy of an extension {editor} already updated. The newer copy stays.")));
        }
    }
    found
}

// ---------------------------------------------------------------------------------------------------------------
// Android emulators

/// An emulator that is running holds lock files inside its folder.
fn emulator_running(avd: &str) -> bool {
    dir_names(avd).iter().any(|name| name.ends_with(".lock"))
}

fn android_emulators(home: &str) -> Vec<Found> {
    let root = paths::join(&[home, ".android/avd"]);
    real_dirs(&root)
        .into_iter()
        .filter(|name| name.ends_with(".avd"))
        .map(|name| (paths::join(&[&root, &name]), name))
        .filter(|(path, _)| !emulator_running(path))
        .map(|(path, name)| Found::new(path, name, Verdict::Optional, "An Android virtual device and everything saved inside it. Android Studio can create it again."))
        .collect()
}

// ---------------------------------------------------------------------------------------------------------------
// Coding agent chats

const CHAT_AGE: Duration = Duration::from_secs(30 * 24 * 60 * 60);

/// The newest change directly inside a folder, or the folder itself when it is empty.
fn newest_inside(dir: &str) -> Option<SystemTime> {
    let own = modified(dir);
    let Ok(entries) = std::fs::read_dir(dir) else { return own };
    entries.flatten().filter_map(|entry| entry.metadata().and_then(|meta| meta.modified()).ok()).chain(own).max()
}

fn agent_chats(home: &str) -> Vec<Found> {
    let now = SystemTime::now();
    let mut found = Vec::new();
    let claude = paths::join(&[home, ".claude/projects"]);
    for name in real_dirs(&claude) {
        let path = paths::join(&[&claude, &name]);
        if older_than(newest_inside(&path), CHAT_AGE, now) {
            found.push(Found::new(path, name, Verdict::Optional, "Claude Code conversations for one project, untouched for 30 days. The project itself stays."));
        }
    }
    // Codex files sessions by year, month and day.
    let codex = paths::join(&[home, ".codex/sessions"]);
    for year in real_dirs(&codex) {
        let year_path = paths::join(&[&codex, &year]);
        for month in real_dirs(&year_path) {
            let path = paths::join(&[&year_path, &month]);
            if older_than(newest_inside(&path), CHAT_AGE, now) {
                found.push(Found::new(path, format!("{year}/{month}"), Verdict::Optional, "A month of Codex sessions, untouched for 30 days."));
            }
        }
    }
    let archived = paths::join(&[home, ".codex/archived_sessions"]);
    if Path::new(&archived).is_dir() && older_than(newest_inside(&archived), CHAT_AGE, now) {
        found.push(Found::new(archived, "archived_sessions".to_string(), Verdict::Optional, "Codex sessions you archived."));
    }
    found
}

// ---------------------------------------------------------------------------------------------------------------
// Chat app media

pub const WHATSAPP_MEDIA: &str = "Library/Group Containers/group.net.whatsapp.WhatsApp.shared/Message/Media";
pub const TELEGRAM: &str = "Library/Group Containers/6N38VWS5BX.ru.keepcoder.Telegram";

/// Whether a path, relative to the home folder and starting with `/`, is one of the chat media folders Spaera offers.
/// These are the only places inside Group Containers that may go to the Bin.
pub fn is_chat_media(relative: &str) -> bool {
    let inside = |root: &str| relative == root || relative.starts_with(&format!("{root}/"));
    if inside(&format!("/{WHATSAPP_MEDIA}")) {
        return true;
    }
    // Telegram: <container>/<build>/account-<id>/postbox/media
    let Some(rest) = relative.strip_prefix(&format!("/{TELEGRAM}/")) else { return false };
    let parts: Vec<&str> = rest.split('/').collect();
    parts.len() >= 4 && !parts[0].is_empty() && parts[1].starts_with("account-") && parts[2] == "postbox" && parts[3] == "media"
}

/// macOS asks before an app opens another app's Group Container unless it has Full Disk Access. Safari's folder is
/// readable only with Full Disk Access, and reading it never asks, so it tells Spaera whether looking would.
fn full_disk_access(home: &str) -> bool {
    std::fs::read_dir(paths::join(&[home, "Library/Safari"])).is_ok()
}

fn chat_media(home: &str) -> Vec<Found> {
    if !full_disk_access(home) {
        return Vec::new();
    }
    let mut found = Vec::new();
    let whatsapp = paths::join(&[home, WHATSAPP_MEDIA]);
    if Path::new(&whatsapp).is_dir() {
        found.push(Found::new(whatsapp, "WhatsApp Media".to_string(), Verdict::Optional, "Photos, videos, voice notes and files from WhatsApp chats. Keep it if your phone no longer has them."));
    }
    let telegram = paths::join(&[home, TELEGRAM]);
    for build in real_dirs(&telegram) {
        let build_path = paths::join(&[&telegram, &build]);
        for account in real_dirs(&build_path).into_iter().filter(|name| name.starts_with("account-")) {
            let media = paths::join(&[&build_path, &account, "postbox/media"]);
            if Path::new(&media).is_dir() {
                found.push(Found::new(media, format!("Telegram {account}"), Verdict::Optional, "Media Telegram saved from chats. Telegram downloads it again when you open a chat."));
            }
        }
    }
    found
}

// ---------------------------------------------------------------------------------------------------------------
// Old screenshots

const SCREENSHOT_FOLDERS: &[&str] = &["Desktop", "Documents", "Downloads", "Pictures", "Movies"];
const SCREENSHOT_LIMIT: usize = 400;

fn old_screenshots(home: &str) -> Vec<Found> {
    let mut folders: Vec<String> = SCREENSHOT_FOLDERS.iter().map(|name| paths::join(&[home, name])).collect();
    if let Some(location) = crate::suggest::screenshot_location(home) {
        if paths::starts_inside(&location, home) && location != home && !folders.iter().any(|folder| paths::starts_inside(&location, folder)) {
            folders.push(location);
        }
    }
    let mut seen = HashSet::new();
    let mut found = Vec::new();
    for folder in folders.into_iter().filter(|folder| Path::new(folder).is_dir()) {
        let Ok(output) = Command::new("/usr/bin/mdfind")
            .args(["-onlyin", folder.as_str(), "kMDItemIsScreenCapture == 1 && kMDItemContentCreationDate < $time.today(-90)"])
            .output()
        else {
            continue;
        };
        for line in String::from_utf8_lossy(&output.stdout).lines().map(str::trim) {
            if found.len() >= SCREENSHOT_LIMIT {
                return found;
            }
            let lower = line.to_lowercase();
            if line.is_empty() || lower.contains(".photoslibrary/") || lower.contains("/library/") || !seen.insert(line.to_string()) {
                continue;
            }
            if !std::fs::symlink_metadata(line).is_ok_and(|meta| meta.is_file()) {
                continue;
            }
            found.push(Found::new(line.to_string(), paths::basename(line), Verdict::Optional, format!("A screenshot in {}, more than three months old.", paths::basename(&paths::dirname(line)))));
        }
    }
    found
}

// ---------------------------------------------------------------------------------------------------------------
// Unfinished downloads

/// Whether a name is what a browser or download tool leaves while a download is under way.
pub fn is_partial_download(name: &str) -> bool {
    let lower = name.to_lowercase();
    [".crdownload", ".download", ".part", ".partial", ".opdownload", ".aria2", ".!ut"].iter().any(|suffix| lower.ends_with(suffix) && lower.len() > suffix.len())
}

fn unfinished_downloads(home: &str) -> Vec<Found> {
    let now = SystemTime::now();
    let mut found = Vec::new();
    for folder in ["Downloads", "Desktop"] {
        let dir = paths::join(&[home, folder]);
        for name in dir_names(&dir) {
            if !is_partial_download(&name) {
                continue;
            }
            let path = paths::join(&[&dir, &name]);
            if older_than(modified(&path), DAY, now) {
                found.push(Found::new(path, name, Verdict::Clear, format!("A download in {folder} that never finished.")));
            }
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|name| name.to_string()).collect()
    }

    #[test]
    fn knows_build_output_only_beside_its_project_file() {
        let rust = names(&["Cargo.toml", "src", "target"]);
        assert_eq!(project_kind("target", &rust, Vec::new).map(|kind| kind.0), Some(Verdict::Clear));
        assert_eq!(project_kind("target", &names(&["pom.xml", "target"]), Vec::new), None);
        assert_eq!(project_kind(".next", &names(&["package.json"]), Vec::new).map(|kind| kind.0), Some(Verdict::Clear));
        assert_eq!(project_kind(".build", &names(&["Package.swift"]), Vec::new).map(|kind| kind.0), Some(Verdict::Clear));
        assert_eq!(project_kind(".build", &names(&["Makefile"]), Vec::new), None);
        assert_eq!(project_kind("node_modules", &names(&["package.json"]), Vec::new).map(|kind| kind.0), Some(Verdict::Optional));
        assert_eq!(project_kind(".venv", &names(&["pyproject.toml"]), || names(&["bin", "lib", "pyvenv.cfg"])).map(|kind| kind.0), Some(Verdict::Optional));
        assert_eq!(project_kind("venv", &names(&["pyproject.toml"]), || names(&["notes.txt"])), None);
        assert_eq!(project_kind("src", &rust, Vec::new), None);
    }

    #[test]
    fn walks_projects_and_stops_at_what_it_finds() {
        let home = std::env::temp_dir().join(format!("stow-projects-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let make = |relative: &str| std::fs::create_dir_all(home.join(relative)).unwrap();
        let touch = |relative: &str| std::fs::write(home.join(relative), b"x").unwrap();
        make("Projects/atlas/target/debug");
        touch("Projects/atlas/Cargo.toml");
        make("Projects/web/node_modules/left-pad/node_modules");
        touch("Projects/web/package.json");
        make("Projects/web/.next/cache");
        make("Library/Caches/target");
        touch("Library/Caches/Cargo.toml");
        make("Projects/.hidden/node_modules");
        let home_text = home.to_string_lossy().to_string();
        let mut found: Vec<String> = project_folders(&home_text).into_iter().map(|entry| entry.name).collect();
        found.sort();
        assert_eq!(found, vec!["atlas/target", "web/.next", "web/node_modules"]);
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn names_rows_apart_when_projects_share_a_folder_name() {
        let row = |path: &str| Found::new(path.to_string(), String::new(), Verdict::Optional, "");
        let mut found = vec![
            row("/Users/alex/games/streak/backend/node_modules"),
            row("/Users/alex/games/kitchen/backend/node_modules"),
            row("/Users/alex/web/node_modules"),
        ];
        distinct_names(&mut found);
        let names: Vec<&str> = found.iter().map(|entry| entry.name.as_str()).collect();
        assert_eq!(names, vec!["streak/backend/node_modules", "kitchen/backend/node_modules", "web/node_modules"]);
    }

    #[test]
    fn keeps_the_default_and_the_newest_version() {
        let versions = names(&["v18.20.1", "v20.11.0", "v22.3.0", "v22.1.0"]);
        assert_eq!(spare_versions(&versions, Some("20")), names(&["v18.20.1", "v22.1.0"]));
        assert_eq!(spare_versions(&versions, None), names(&["v18.20.1", "v20.11.0", "v22.1.0"]));
        assert_eq!(spare_versions(&names(&["3.11.9", "3.12.4", "3.9.18"]), Some("3.11.9")), names(&["3.9.18"]));
        assert!(spare_versions(&names(&["3.12.4"]), None).is_empty());
    }

    #[test]
    fn reads_the_rustup_default() {
        assert_eq!(rustup_default("version = \"12\"\ndefault_toolchain = \"stable-aarch64-apple-darwin\"\n"), Some("stable-aarch64-apple-darwin".to_string()));
        assert_eq!(rustup_default("profile = \"default\""), None);
    }

    #[test]
    fn compares_versions_as_numbers() {
        assert_eq!(cmp_versions("1.10.0", "1.9.3"), Ordering::Greater);
        assert_eq!(cmp_versions("v18.2.0", "v18.2.0"), Ordering::Equal);
    }

    #[test]
    fn splits_extension_folders() {
        assert_eq!(extension_parts("esbenp.prettier-vscode-10.4.0"), Some(("esbenp.prettier-vscode".to_string(), "10.4.0".to_string())));
        assert_eq!(
            extension_parts("ms-python.python-2024.1.0-darwin-arm64"),
            Some(("ms-python.python@darwin-arm64".to_string(), "2024.1.0".to_string()))
        );
        assert_eq!(extension_parts("extensions.json"), None);
        assert_eq!(extension_parts("README"), None);
    }

    #[test]
    fn offers_only_replaced_extensions() {
        let folders = names(&[
            "esbenp.prettier-vscode-10.4.0",
            "esbenp.prettier-vscode-11.0.0",
            "ms-python.python-2024.1.0-darwin-arm64",
            "ms-python.python-2023.9.0-darwin-arm64",
            "ms-python.python-2025.1.0-linux-x64",
            "rust-lang.rust-analyzer-0.3.1",
            "golang.go-0.41.0",
        ]);
        let obsolete: HashSet<String> = ["golang.go-0.41.0".to_string()].into_iter().collect();
        let mut replaced = replaced_extensions(&folders, &obsolete);
        replaced.sort();
        assert_eq!(replaced, names(&["esbenp.prettier-vscode-10.4.0", "golang.go-0.41.0", "ms-python.python-2023.9.0-darwin-arm64"]));
    }

    #[test]
    fn allows_only_chat_media_inside_group_containers() {
        assert!(is_chat_media(&format!("/{WHATSAPP_MEDIA}")));
        assert!(is_chat_media(&format!("/{WHATSAPP_MEDIA}/abc/photo.jpg")));
        assert!(is_chat_media(&format!("/{TELEGRAM}/stable/account-123/postbox/media")));
        assert!(!is_chat_media(&format!("/{TELEGRAM}/stable/account-123/postbox/db")));
        assert!(!is_chat_media(&format!("/{TELEGRAM}/stable")));
        assert!(!is_chat_media("/Library/Group Containers/group.net.whatsapp.WhatsApp.shared/Message"));
        assert!(!is_chat_media("/Library/Group Containers/group.com.apple.notes"));
    }

    #[test]
    fn spots_unfinished_downloads() {
        assert!(is_partial_download("movie.mp4.crdownload"));
        assert!(is_partial_download("Xcode.xip.download"));
        assert!(is_partial_download("ubuntu.iso.part"));
        assert!(!is_partial_download(".part"));
        assert!(!is_partial_download("report.pdf"));
        assert!(!is_partial_download("party.mp3"));
    }
}
