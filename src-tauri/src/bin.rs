use std::process::Command;

use serde::Serialize;

use crate::guard;
use crate::paths;

// Asks Finder to move the paths it is given, the way Finder's own Move to Bin does, so Finder's Put Back still works.
// Finder answers with where each one landed, one per line, in the order they were given.
const MOVE_SCRIPT: &str = r#"on run argv
  set targets to {}
  repeat with p in argv
    set end of targets to ((POSIX file (contents of p)) as alias)
  end repeat
  tell application "Finder" to set moved to delete targets
  if class of moved is not list then set moved to {moved}
  set out to {}
  repeat with m in moved
    set end of out to POSIX path of (m as alias)
  end repeat
  set AppleScript's text item delimiters to linefeed
  return out as text
end run"#;

// Moves one thing out of the Bin into the folder it came from and gives it back its old name.
// Finder adds the time to a name when the Bin already held one like it.
const PUT_BACK_SCRIPT: &str = r#"on run argv
  try
    set binItem to ((POSIX file (item 1 of argv)) as alias)
  on error
    return "gone"
  end try
  try
    set dest to ((POSIX file (item 2 of argv)) as alias)
  on error
    return "no-folder"
  end try
  set wanted to item 3 of argv
  try
    tell application "Finder"
      set restored to move binItem to dest
      if name of restored is not wanted then set name of restored to wanted
    end tell
  on error number n
    return "error " & n
  end try
  return "ok"
end run"#;

/// Something Spaera moved to the Bin, and where it went.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MovedItem {
    pub id: i64,
    // Where it was, as it is on disk.
    pub path: String,
    // Its name exactly as it was on disk.
    pub name: String,
    // Where Finder put it in the Bin. The window never sees it.
    #[serde(skip)]
    pub bin: String,
    pub bytes: u64,
    pub moved_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PutBackResult {
    // Paths that are back where they were.
    pub restored: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Moves each path to the Bin with Finder. `Ok` means everything moved, with where each one landed when Finder said.
/// `Err` means Finder refused or failed part way, so the caller tries each path again on its own.
pub fn move_with_finder(reals: &[String]) -> Result<Vec<Option<String>>, ()> {
    if reals.is_empty() {
        return Ok(Vec::new());
    }
    let output = Command::new("/usr/bin/osascript").arg("-e").arg(MOVE_SCRIPT).args(reals).output().map_err(|_| ())?;
    if !output.status.success() {
        return Err(());
    }
    Ok(landed(&String::from_utf8_lossy(&output.stdout), reals.len()))
}

/// Finder's answer, one place per line. A count that does not match means a name held a line break, so no place can be trusted.
pub fn landed(stdout: &str, count: usize) -> Vec<Option<String>> {
    let lines: Vec<&str> = stdout.trim_end_matches('\n').split('\n').collect();
    if lines.len() != count || lines.iter().any(|line| !line.starts_with('/')) {
        return vec![None; count];
    }
    lines.into_iter().map(|line| Some(paths::trim_trailing_slash(line))).collect()
}

/// Whether a moved item may go back: it came from inside the home folder, sits in this account's Bin,
/// nothing new took its place, and the folder it came from is still there.
pub fn may_put_back(item: &MovedItem, home: &str, exists: impl Fn(&str) -> bool, is_dir: impl Fn(&str) -> bool) -> Result<(), String> {
    let in_bin = guard::home_forms(home).iter().any(|root| item.bin.starts_with(&format!("{root}/.Trash/")));
    if !in_bin || item.bin.contains("/../") {
        return Err("Spaera only puts back what it moved to your Bin.".to_string());
    }
    guard::movable_place(&item.path, home)?;
    if exists(&item.path) {
        return Err(format!("Something new is already at {}’s old place.", item.name));
    }
    if !is_dir(&paths::dirname(&item.path)) {
        return Err(format!("The folder {} came from is gone.", item.name));
    }
    Ok(())
}

pub enum PutBack {
    Done,
    // No longer in the Bin, so the record can go.
    Gone,
    Failed(String),
}

pub fn put_back_with_finder(item: &MovedItem) -> PutBack {
    let parent = paths::dirname(&item.path);
    let output = Command::new("/usr/bin/osascript").arg("-e").arg(PUT_BACK_SCRIPT).args([&item.bin, &parent, &item.name]).output();
    let Ok(output) = output else {
        return PutBack::Failed("Finder did not answer.".to_string());
    };
    match String::from_utf8_lossy(&output.stdout).trim() {
        "ok" => PutBack::Done,
        "gone" => PutBack::Gone,
        "no-folder" => PutBack::Failed(format!("The folder {} came from is gone.", item.name)),
        "error -1743" => PutBack::Failed("Spaera isn't allowed to control Finder. Allow it in System Settings, Privacy & Security, Automation.".to_string()),
        _ => PutBack::Failed(format!("Finder couldn't put {} back.", item.name)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(path: &str, bin: &str) -> MovedItem {
        MovedItem { id: 1, path: path.to_string(), name: paths::basename(path), bin: bin.to_string(), bytes: 10, moved_at: 0 }
    }

    #[test]
    fn landed_reads_one_place_per_line() {
        assert_eq!(landed("/Users/alex/.Trash/a/\n/Users/alex/.Trash/b.txt\n", 2), vec![Some("/Users/alex/.Trash/a".to_string()), Some("/Users/alex/.Trash/b.txt".to_string())]);
        assert_eq!(landed("/Users/alex/.Trash/a\n", 2), vec![None, None]);
        assert_eq!(landed("", 1), vec![None]);
    }

    #[test]
    fn puts_back_only_from_this_bin_into_the_home_folder() {
        let home = "/Users/alex";
        let none = |_: &str| false;
        let dirs = |_: &str| true;
        assert!(may_put_back(&item("/Users/alex/Library/Caches/x", "/Users/alex/.Trash/x"), home, none, dirs).is_ok());
        assert!(may_put_back(&item("/Users/alex/Library/Caches/x", "/Users/alex/.Trash/../Documents/x"), home, none, dirs).is_err());
        assert!(may_put_back(&item("/Users/alex/Library/Caches/x", "/tmp/x"), home, none, dirs).is_err());
        assert!(may_put_back(&item("/opt/x", "/Users/alex/.Trash/x"), home, none, dirs).is_err());
        assert!(may_put_back(&item("/Users/alex/Library/Caches/x", "/Users/alex/.Trash/x"), home, |_| true, dirs).is_err());
        assert!(may_put_back(&item("/Users/alex/Library/Caches/x", "/Users/alex/.Trash/x"), home, none, |_| false).is_err());
    }
}
