use std::process::Command;

use crate::model::SuggestedFolder;
use crate::paths;

// Folders in the home folder that tend to fill up with the person's own things, in the order the sidebar offers them.
const COMMON: [(&str, &str); 6] = [
    ("Downloads", "Installers and old downloads pile up here."),
    ("Desktop", "Screenshots and loose files often land here."),
    ("Documents", "Your files, and what apps save for you."),
    ("Movies", "Screen recordings and video exports are large."),
    ("Developer", "Projects, with their builds and dependencies."),
    ("Projects", "Projects, with their builds and dependencies."),
];

/// The folders worth offering on this Mac: the common ones that exist, plus where screenshots are saved
/// when that is somewhere other than the Desktop.
pub fn suggested_folders() -> Vec<SuggestedFolder> {
    let home = paths::home_dir();
    let screenshots = screenshot_location(&home);
    pick(&home, screenshots.as_deref(), |path| std::path::Path::new(path).is_dir())
}

pub fn pick(home: &str, screenshots: Option<&str>, exists: impl Fn(&str) -> bool) -> Vec<SuggestedFolder> {
    let mut found: Vec<SuggestedFolder> = Vec::new();
    for (name, summary) in COMMON {
        let path = paths::join(&[home, name]);
        if exists(&path) {
            found.push(SuggestedFolder { path, name: name.to_string(), summary: summary.to_string() });
        }
        // Screenshots sit right after the Desktop, where macOS saves them by default.
        if name == "Desktop" {
            if let Some(location) = screenshots.map(paths::trim_trailing_slash) {
                let inside_home = paths::starts_inside(&location, home) && location != home;
                let listed = location == paths::join(&[home, "Desktop"]);
                if inside_home && !listed && exists(&location) {
                    found.push(SuggestedFolder {
                        name: paths::basename(&location),
                        path: location,
                        summary: "Where your screenshots are saved.".to_string(),
                    });
                }
            }
        }
    }
    found
}

// The screenshot folder chosen in the Screenshot app, if any. Without one macOS uses the Desktop.
pub(crate) fn screenshot_location(home: &str) -> Option<String> {
    let output = Command::new("/usr/bin/defaults").args(["read", "com.apple.screencapture", "location"]).output().ok()?;
    if !output.status.success() {
        return None;
    }
    let raw = String::from_utf8_lossy(&output.stdout).trim().to_string();
    expand_home(&raw, home)
}

fn expand_home(raw: &str, home: &str) -> Option<String> {
    if raw.is_empty() || raw.len() > 4096 || raw.contains('\0') {
        return None;
    }
    let expanded = if raw == "~" {
        home.to_string()
    } else if let Some(rest) = raw.strip_prefix("~/") {
        paths::join(&[home, rest])
    } else {
        raw.to_string()
    };
    paths::is_absolute(&expanded).then(|| paths::normalize(&expanded))
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOME: &str = "/Users/alex";

    fn names(found: &[SuggestedFolder]) -> Vec<&str> {
        found.iter().map(|entry| entry.path.as_str()).collect()
    }

    #[test]
    fn offers_only_folders_that_exist() {
        let found = pick(HOME, None, |path| path == "/Users/alex/Downloads" || path == "/Users/alex/Documents");
        assert_eq!(names(&found), vec!["/Users/alex/Downloads", "/Users/alex/Documents"]);
        assert_eq!(found[0].name, "Downloads");
    }

    #[test]
    fn adds_a_screenshot_folder_after_the_desktop() {
        let found = pick(HOME, Some("/Users/alex/Pictures/Screenshots/"), |_| true);
        assert_eq!(found[1].path, "/Users/alex/Desktop");
        assert_eq!(found[2].path, "/Users/alex/Pictures/Screenshots");
        assert_eq!(found[2].name, "Screenshots");
    }

    #[test]
    fn skips_screenshots_on_the_desktop_outside_home_or_missing() {
        assert_eq!(pick(HOME, Some("/Users/alex/Desktop"), |_| true).len(), COMMON.len());
        assert_eq!(pick(HOME, Some("/Volumes/Shots"), |_| true).len(), COMMON.len());
        assert_eq!(pick(HOME, Some(HOME), |_| true).len(), COMMON.len());
        let found = pick(HOME, Some("/Users/alex/Shots"), |path| path != "/Users/alex/Shots");
        assert_eq!(found.len(), COMMON.len());
    }

    #[test]
    fn expands_the_home_folder() {
        assert_eq!(expand_home("~/Pictures/Shots", HOME).as_deref(), Some("/Users/alex/Pictures/Shots"));
        assert_eq!(expand_home("/Users/alex/Shots/", HOME).as_deref(), Some("/Users/alex/Shots"));
        assert_eq!(expand_home("relative", HOME), None);
        assert_eq!(expand_home("", HOME), None);
    }
}
