use std::collections::HashSet;
use std::process::Command;

use rayon::prelude::*;

use crate::paths;

/// Library folders where apps leave data named after their bundle identifier, and how each is worded.
pub const PLACES: &[(&str, &str)] = &[
    ("Library/Application Support", "App data"),
    ("Library/Caches", "Cache"),
    ("Library/Saved Application State", "Saved windows"),
    ("Library/Logs", "Logs"),
    ("Library/HTTPStorages", "Web storage"),
    ("Library/WebKit", "Web data"),
];

// Where apps are installed. Spotlight adds the rest it knows about.
const APP_FOLDERS: &[&str] = &["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities"];

/// A folder named after an app that is no longer on this Mac.
#[derive(Debug, Clone, PartialEq)]
pub struct Leftover {
    pub path: String,
    pub name: String,
    pub id: String,
    pub place: &'static str,
}

/// Bundle identifiers of every app Spaera can find, lowercased.
pub fn installed_ids(home: &str) -> HashSet<String> {
    let mut apps: HashSet<String> = HashSet::new();
    let home_apps = paths::join(&[home, "Applications"]);
    for folder in APP_FOLDERS.iter().copied().chain(std::iter::once(home_apps.as_str())) {
        collect_apps(folder, 2, &mut apps);
    }
    if let Ok(output) = Command::new("/usr/bin/mdfind").arg("kMDItemContentType == \"com.apple.application-bundle\"").output() {
        for line in String::from_utf8_lossy(&output.stdout).lines().take(5000) {
            if line.ends_with(".app") {
                apps.insert(line.to_string());
            }
        }
    }
    let apps: Vec<String> = apps.into_iter().collect();
    apps.par_iter().filter_map(|app| bundle_id(app)).map(|id| id.to_lowercase()).collect()
}

fn collect_apps(folder: &str, depth: u32, apps: &mut HashSet<String>) {
    let Ok(entries) = std::fs::read_dir(folder) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let path = paths::join(&[folder, &name]);
        if name.ends_with(".app") {
            apps.insert(path);
        } else if depth > 1 && entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) && !name.starts_with('.') {
            collect_apps(&path, depth - 1, apps);
        }
    }
}

fn bundle_id(app: &str) -> Option<String> {
    let plist = paths::join(&[app, "Contents/Info.plist"]);
    let output = Command::new("/usr/bin/plutil").args(["-extract", "CFBundleIdentifier", "raw", "-o", "-", plist.as_str()]).output().ok()?;
    if !output.status.success() {
        return None;
    }
    let id = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!id.is_empty()).then_some(id)
}

/// The bundle identifier a Library folder is named after, if it looks like one.
pub fn folder_id(name: &str, place: &str) -> Option<String> {
    let id = if place == "Library/Saved Application State" { name.strip_suffix(".savedState")? } else { name };
    let parts: Vec<&str> = id.split('.').collect();
    let shaped = parts.len() >= 3 && parts.iter().all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
    let first = parts.first().map(|part| part.to_lowercase()).unwrap_or_default();
    if !shaped || !matches!(first.as_str(), "com" | "org" | "net" | "io" | "co" | "app" | "dev" | "me" | "de" | "uk" | "us" | "ru" | "jp" | "cn") {
        return None;
    }
    Some(id.to_string())
}

/// Whether nothing installed could be using a folder named after `id`. Anything from the same maker as an installed app
/// is kept, since helpers and updaters often carry their own names.
pub fn unclaimed(id: &str, installed: &HashSet<String>) -> bool {
    let id = id.to_lowercase();
    if id.starts_with("com.apple.") || id.starts_with("group.") {
        return false;
    }
    let maker = maker(&id);
    !installed.iter().any(|app| app == &id || id.starts_with(&format!("{app}.")) || app.starts_with(&format!("{id}.")) || maker == self::maker(app))
}

fn maker(id: &str) -> String {
    id.split('.').take(2).collect::<Vec<_>>().join(".")
}

/// Every Library folder named after an app Spaera cannot find on this Mac.
pub fn find(home: &str, installed: &HashSet<String>) -> Vec<Leftover> {
    if installed.len() < 5 {
        // Too few apps found to trust the answer, so nothing is called a leftover.
        return Vec::new();
    }
    let mut found = Vec::new();
    for (place, label) in PLACES {
        let folder = paths::join(&[home, place]);
        let Ok(entries) = std::fs::read_dir(&folder) else { continue };
        for entry in entries.flatten() {
            if !entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let Some(id) = folder_id(&name, place) else { continue };
            if unclaimed(&id, installed) {
                found.push(Leftover { path: paths::join(&[&folder, &name]), name, id, place: label });
            }
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn installed() -> HashSet<String> {
        ["com.apple.safari", "com.google.chrome", "com.tinyspeck.slackmacgap", "org.videolan.vlc", "com.figma.desktop"].iter().map(|id| id.to_string()).collect()
    }

    #[test]
    fn reads_bundle_ids_from_folder_names() {
        assert_eq!(folder_id("com.spotify.client", "Library/Caches"), Some("com.spotify.client".to_string()));
        assert_eq!(folder_id("com.spotify.client.savedState", "Library/Saved Application State"), Some("com.spotify.client".to_string()));
        assert_eq!(folder_id("Spotify", "Library/Application Support"), None);
        assert_eq!(folder_id("com.spotify", "Library/Caches"), None);
        assert_eq!(folder_id("Google.Chrome.Thing", "Library/Caches"), None);
        assert_eq!(folder_id("com..client", "Library/Caches"), None);
    }

    #[test]
    fn keeps_what_an_installed_app_or_its_maker_could_use() {
        let apps = installed();
        assert!(unclaimed("com.spotify.client", &apps));
        assert!(!unclaimed("com.google.Chrome", &apps));
        assert!(!unclaimed("com.google.Chrome.helper", &apps));
        assert!(!unclaimed("com.google.Keystone", &apps));
        assert!(!unclaimed("com.apple.Music", &apps));
        assert!(!unclaimed("group.com.spotify", &apps));
        assert!(!unclaimed("org.videolan", &apps));
    }

    #[test]
    fn trusts_nothing_when_few_apps_were_found() {
        assert!(find("/nowhere", &HashSet::new()).is_empty());
    }
}
