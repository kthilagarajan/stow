use std::collections::{HashMap, HashSet};

use crate::model::Verdict;
use crate::paths;

#[derive(Debug, Clone, Copy)]
pub struct TrashRecord {
    pub verdict: Verdict,
    pub trashable: bool,
    // Inside a folder the person opened with Go to folder that the scan never measured.
    // Only these may go to the Bin while Spaera still calls them keep.
    pub chosen: bool,
}

const NEVER_PREFIX: &[&str] = &[
    "/Library/Keychains",
    "/Library/Preferences",
    "/Library/Mail",
    "/Library/Messages",
    "/Library/Mobile Documents",
    "/Library/Accounts",
    "/Library/HomeKit",
    "/Library/IdentityServices",
    "/Library/Cookies",
    "/Library/Biome",
    "/Library/Photos",
    "/Library/Group Containers",
    "/Library/CloudStorage",
    "/Library/Finance",
    "/Library/com.apple.appleaccountd",
    "/.ssh",
    "/.gnupg",
];

const NEVER_EXACT: &[&str] = &["/Library", "/Library/Application Support", "/Library/Developer", "/Library/Containers"];

pub fn stricter_verdict(a: Verdict, b: Verdict) -> Verdict {
    if rank(a) <= rank(b) { a } else { b }
}

fn rank(verdict: Verdict) -> u8 {
    match verdict {
        Verdict::Mandatory => 0,
        Verdict::Keep => 1,
        Verdict::Optional => 2,
        Verdict::Clear => 3,
    }
}

pub fn path_keys(file_path: &str) -> Vec<String> {
    let normalized = paths::trim_trailing_slash(file_path);
    let normalized = if normalized.is_empty() { "/".to_string() } else { normalized };
    let mut keys = HashSet::new();
    keys.insert(normalized.clone());
    let data_prefix = "/System/Volumes/Data";
    if normalized.starts_with("/Users/") {
        keys.insert(format!("{data_prefix}{normalized}"));
    }
    if normalized.starts_with(&format!("{data_prefix}/Users/")) {
        keys.insert(normalized[data_prefix.len()..].to_string());
    }
    keys.into_iter().collect()
}

pub fn home_forms(home: &str) -> Vec<String> {
    let normalized = paths::trim_trailing_slash(home);
    vec![normalized.clone(), format!("/System/Volumes/Data{normalized}")]
}

fn relative_to_home(real_path: &str, home: &str) -> Option<String> {
    let normalized = paths::trim_trailing_slash(real_path);
    for root in home_forms(home) {
        if normalized == root {
            return Some(String::new());
        }
        if normalized.starts_with(&format!("{root}/")) {
            return Some(normalized[root.len()..].to_string());
        }
    }
    None
}

pub fn lookup_record(registry: &HashMap<String, TrashRecord>, file_path: &str) -> Option<TrashRecord> {
    for key in path_keys(file_path) {
        if let Some(record) = registry.get(&key) {
            return Some(*record);
        }
    }
    None
}

pub fn trash_decision(real_path: &str, home: &str, record: Option<TrashRecord>) -> Result<(), String> {
    let Some(record) = record else {
        return Err("Spaera did not measure that path.".to_string());
    };
    if !record.trashable || record.verdict == Verdict::Mandatory || (record.verdict == Verdict::Keep && !record.chosen) {
        return Err("Spaera will not move this. It is here to keep.".to_string());
    }

    movable_place(real_path, home)
}

/// Whether anything at this place may ever go to the Bin, or come back from it. The window offers nothing this refuses.
/// Group Containers stay closed, except the chat media folders the scan measures and offers (`gathered::is_chat_media`).
pub fn movable_place(real_path: &str, home: &str) -> Result<(), String> {
    if relative_to_home(real_path, home).is_some_and(|relative| crate::gathered::is_chat_media(&relative)) {
        return Ok(());
    }
    may_move(real_path, home)
}

/// Whether things inside a folder reached with Go to folder may be offered for the Bin.
pub fn can_choose(real_path: &str, home: &str) -> bool {
    match relative_to_home(real_path, home) {
        Some(relative) if relative.is_empty() => true,
        Some(relative) => protected(&relative).is_ok(),
        None => false,
    }
}

/// Whether a folder may leave for the Bin on its own facts, without a scan record: inside the home folder, not the home folder, not protected.
pub fn may_move(real_path: &str, home: &str) -> Result<(), String> {
    match relative_to_home(real_path, home) {
        None => Err("That folder is outside your home folder.".to_string()),
        Some(relative) if relative.is_empty() => Err("That is your home folder.".to_string()),
        Some(relative) => protected(&relative),
    }
}

fn protected(relative: &str) -> Result<(), String> {
    if relative == "/.Trash" || relative.starts_with("/.Trash/") {
        return Err("That is already in the Bin.".to_string());
    }
    if NEVER_EXACT.contains(&relative)
        || NEVER_PREFIX.iter().any(|fragment| relative == *fragment || relative.starts_with(&format!("{fragment}/")))
    {
        return Err(if relative.starts_with("/.") { "Spaera will not move your keys." } else { "Spaera will not move that part of your Library." }.to_string());
    }
    if relative.ends_with(".app") || relative.contains(".app/") {
        return Err("Spaera will not uninstall an app.".to_string());
    }
    if relative.contains(".photoslibrary") {
        return Err("Spaera will not move a photo library.".to_string());
    }
    Ok(())
}

/// Refuses anything that is, sits inside, or holds a folder the person asked Spaera to leave alone. Every form of the path is checked.
pub fn not_left_alone(forms: &[&str], left_alone: &[String]) -> Result<(), String> {
    let keys: Vec<String> = forms.iter().flat_map(|form| path_keys(form)).collect();
    let roots: Vec<String> = left_alone.iter().flat_map(|root| path_keys(root)).collect();
    if keys.iter().any(|key| roots.iter().any(|root| key == root || key.starts_with(&format!("{root}/")))) {
        return Err("You asked Spaera to leave this alone.".to_string());
    }
    if keys.iter().any(|key| roots.iter().any(|root| root.starts_with(&format!("{key}/")))) {
        return Err("Something inside is left alone, so Spaera will not move this whole folder.".to_string());
    }
    Ok(())
}

pub fn valid_path(file_path: &str) -> bool {
    !file_path.is_empty() && file_path.len() <= 4096 && !file_path.contains('\0')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn left_alone_covers_the_folder_and_everything_inside() {
        let alone = vec!["/Users/alex/Library/Caches/Keep".to_string()];
        assert!(not_left_alone(&["/Users/alex/Library/Caches/Keep"], &alone).is_err());
        assert!(not_left_alone(&["/Users/alex/Library/Caches/Keep/a/b"], &alone).is_err());
        assert!(not_left_alone(&["/System/Volumes/Data/Users/alex/Library/Caches/Keep/a"], &alone).is_err());
        assert!(not_left_alone(&["/Users/alex/Library/Caches/Keeper"], &alone).is_ok());
        assert!(not_left_alone(&["/Users/alex/Library/Caches"], &alone).is_err());
        assert!(not_left_alone(&["/Users/alex/Library/Logs"], &alone).is_ok());
    }

    #[test]
    fn what_is_in_the_bin_does_not_move_there_again() {
        assert_eq!(trash_decision("/Users/alex/.Trash/Old.dmg", HOME, Some(allow(Verdict::Optional))).unwrap_err(), "That is already in the Bin.");
        assert!(may_move("/Users/alex/.Trash", HOME).is_err());
        assert!(may_move("/Users/alex/.Trashed", HOME).is_ok());
    }

    #[test]
    fn opens_group_containers_only_for_measured_chat_media() {
        let media = "/Users/alex/Library/Group Containers/group.net.whatsapp.WhatsApp.shared/Message/Media";
        assert!(trash_decision(media, "/Users/alex", Some(TrashRecord { verdict: Verdict::Optional, trashable: true, chosen: false })).is_ok());
        assert!(trash_decision(media, "/Users/alex", None).is_err());
        let notes = "/Users/alex/Library/Group Containers/group.com.apple.notes";
        assert!(trash_decision(notes, "/Users/alex", Some(TrashRecord { verdict: Verdict::Optional, trashable: true, chosen: false })).is_err());
        assert!(!can_choose(media, "/Users/alex"));
        assert!(movable_place(media, "/Users/alex").is_ok());
        assert!(movable_place(notes, "/Users/alex").is_err());
    }

    #[test]
    fn may_move_only_inside_home() {
        assert!(may_move("/Users/alex/Projects/atlas-fix", "/Users/alex").is_ok());
        assert!(may_move("/Users/alex", "/Users/alex").is_err());
        assert!(may_move("/Users/sam/atlas-fix", "/Users/alex").is_err());
        assert!(may_move("/Users/alex/Library/CloudStorage/x", "/Users/alex").is_err());
    }

    const HOME: &str = "/Users/alex";

    fn allow(verdict: Verdict) -> TrashRecord {
        TrashRecord { verdict, trashable: true, chosen: false }
    }

    fn keep() -> TrashRecord {
        TrashRecord { verdict: Verdict::Keep, trashable: false, chosen: false }
    }

    fn chosen() -> TrashRecord {
        TrashRecord { verdict: Verdict::Keep, trashable: true, chosen: true }
    }

    #[test]
    fn moves_chosen_keep_but_not_protected_places() {
        assert!(trash_decision("/Users/alex/Projects/old", HOME, Some(chosen())).is_ok());
        assert_eq!(
            trash_decision("/Users/alex/Projects/old", HOME, Some(TrashRecord { chosen: false, ..chosen() })).unwrap_err(),
            "Spaera will not move this. It is here to keep."
        );
        assert_eq!(trash_decision(HOME, HOME, Some(chosen())).unwrap_err(), "That is your home folder.");
        assert_eq!(trash_decision("/Volumes/Backup/old", HOME, Some(chosen())).unwrap_err(), "That folder is outside your home folder.");
        assert!(trash_decision("/Users/alex/Library/Keychains/login", HOME, Some(chosen())).is_err());
        assert!(trash_decision("/Users/alex/Projects/Tool.app", HOME, Some(chosen())).is_err());
    }

    #[test]
    fn chooses_only_unprotected_home_folders() {
        assert!(can_choose(HOME, HOME));
        assert!(can_choose("/Users/alex/Projects", HOME));
        assert!(!can_choose("/Users/alex/Library", HOME));
        assert!(!can_choose("/Users/alex/Library/Mail/V10", HOME));
        assert!(!can_choose("/Users/alex/Applications/Tool.app", HOME));
        assert!(!can_choose("/opt/homebrew", HOME));
    }

    #[test]
    fn refuses_unmeasured_keep_and_mandatory() {
        assert_eq!(trash_decision("/Users/alex/Library/Caches/npm", HOME, None).unwrap_err(), "Spaera did not measure that path.");
        assert_eq!(
            trash_decision("/Users/alex/Documents", HOME, Some(keep())).unwrap_err(),
            "Spaera will not move this. It is here to keep."
        );
        assert_eq!(
            trash_decision(
                "/Users/alex/Library/Caches/npm",
                HOME,
                Some(TrashRecord { verdict: Verdict::Clear, trashable: false, chosen: false })
            )
            .unwrap_err(),
            "Spaera will not move this. It is here to keep."
        );
        assert_eq!(
            trash_decision("/Users/alex/Library/Keychains", HOME, Some(TrashRecord { verdict: Verdict::Mandatory, trashable: false, chosen: false }))
                .unwrap_err(),
            "Spaera will not move this. It is here to keep."
        );
    }

    #[test]
    fn refuses_home_outside_library_apps_and_photos() {
        assert_eq!(trash_decision(HOME, HOME, Some(allow(Verdict::Clear))).unwrap_err(), "That is your home folder.");
        assert_eq!(
            trash_decision("/opt/homebrew", HOME, Some(allow(Verdict::Optional))).unwrap_err(),
            "That folder is outside your home folder."
        );
        for path in [
            "/Users/alex/Library",
            "/Users/alex/Library/Application Support",
            "/Users/alex/Library/Developer",
            "/Users/alex/Library/Containers",
            "/Users/alex/Library/Keychains",
            "/Users/alex/Library/Keychains/login.keychain-db",
            "/Users/alex/Library/Preferences",
            "/Users/alex/Library/Mail",
            "/Users/alex/Library/Messages/chat.db",
            "/Users/alex/Library/Photos/Libraries",
            "/Users/alex/Library/CloudStorage/Box",
            "/Users/alex/Library/Group Containers/group.com.example",
            "/Users/alex/Library/Mobile Documents/com~apple~CloudDocs",
            "/Users/alex/Library/com.apple.appleaccountd",
            "/Users/alex/.ssh",
            "/Users/alex/.gnupg/private-keys-v1.d",
        ] {
            let error = trash_decision(path, HOME, Some(allow(Verdict::Clear))).unwrap_err();
            assert!(error == "Spaera will not move that part of your Library." || error == "Spaera will not move your keys.", "{path}");
        }
        assert_eq!(
            trash_decision("/Users/alex/Applications/Notes.app", HOME, Some(allow(Verdict::Optional))).unwrap_err(),
            "Spaera will not uninstall an app."
        );
        assert_eq!(
            trash_decision("/Users/alex/Applications/Notes.app/Contents/Info.plist", HOME, Some(allow(Verdict::Clear))).unwrap_err(),
            "Spaera will not uninstall an app."
        );
        assert_eq!(
            trash_decision("/Users/alex/Pictures/Library.photoslibrary", HOME, Some(allow(Verdict::Optional))).unwrap_err(),
            "Spaera will not move a photo library."
        );
        assert_eq!(
            trash_decision("/Users/alex/Pictures/Library.photoslibrary/originals", HOME, Some(allow(Verdict::Clear))).unwrap_err(),
            "Spaera will not move a photo library."
        );
    }

    #[test]
    fn allows_measured_clear_and_optional_inside_home() {
        trash_decision("/Users/alex/Library/Caches/Google", HOME, Some(allow(Verdict::Clear))).unwrap();
        trash_decision("/Users/alex/.npm", HOME, Some(allow(Verdict::Clear))).unwrap();
        trash_decision("/Users/alex/Downloads/Figma.dmg", HOME, Some(allow(Verdict::Optional))).unwrap();
        trash_decision("/Users/alex/Projects/app/node_modules", HOME, Some(allow(Verdict::Optional))).unwrap();
        trash_decision("/System/Volumes/Data/Users/alex/Library/Caches/pip", HOME, Some(allow(Verdict::Clear))).unwrap();
    }

    #[test]
    fn path_keys_cover_the_data_volume() {
        let keys = path_keys("/Users/alex/Library/Caches");
        assert!(keys.contains(&"/Users/alex/Library/Caches".to_string()));
        assert!(keys.contains(&"/System/Volumes/Data/Users/alex/Library/Caches".to_string()));
        let back = path_keys("/System/Volumes/Data/Users/alex/.npm");
        assert!(back.contains(&"/Users/alex/.npm".to_string()));
    }

    #[test]
    fn stricter_verdict_keeps_the_safer_label() {
        assert_eq!(stricter_verdict(Verdict::Clear, Verdict::Keep), Verdict::Keep);
        assert_eq!(stricter_verdict(Verdict::Optional, Verdict::Mandatory), Verdict::Mandatory);
        assert_eq!(stricter_verdict(Verdict::Clear, Verdict::Optional), Verdict::Optional);
    }

    #[test]
    fn lookup_finds_either_path_form() {
        let mut registry = HashMap::new();
        registry.insert("/Users/alex/.npm".to_string(), allow(Verdict::Clear));
        assert!(lookup_record(&registry, "/System/Volumes/Data/Users/alex/.npm").is_some());
    }
}
