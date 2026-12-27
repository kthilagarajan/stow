use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;

use crate::exec::{self, Tracked};

/// One part of what macOS calls System Data, measured where macOS lets an app look. Spaera only explains these; it moves none of them.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemPart {
    pub id: &'static str,
    pub title: String,
    // None when macOS does not say.
    pub bytes: Option<u64>,
    pub summary: String,
    // What it is and what clears it, in a few sentences.
    pub detail: String,
    // Where it lives, when it is one place on disk.
    pub path: Option<String>,
}

const TIMEOUT: Duration = Duration::from_secs(20);

pub fn report() -> Vec<SystemPart> {
    let processes: Mutex<Vec<Tracked>> = Mutex::new(Vec::new());
    let run = |program: &str, args: &[&str]| {
        let args: Vec<String> = args.iter().map(|arg| arg.to_string()).collect();
        exec::run_command(program, &args, TIMEOUT, &processes, || true)
    };
    let mut parts = Vec::new();

    let snapshots = count_snapshots(&run("/usr/bin/tmutil", &["listlocalsnapshots", "/"]).stdout);
    parts.push(SystemPart {
        id: "snapshots",
        title: "Time Machine snapshots".to_string(),
        bytes: None,
        summary: match snapshots {
            0 => "None on this Mac right now.".to_string(),
            1 => "One local snapshot.".to_string(),
            count => format!("{count} local snapshots."),
        },
        detail: "While your backup disk is away, Time Machine keeps snapshots on this disk so you can still go back in time. macOS does not say how big they are. It deletes them by itself after a day, or sooner when space runs low, so they count as space you can use.".to_string(),
        path: None,
    });

    parts.push(SystemPart {
        id: "swap",
        title: "Swap".to_string(),
        bytes: parse_swap(&run("/usr/sbin/sysctl", &["-n", "vm.swapusage"]).stdout),
        summary: "Memory macOS moved to the disk while apps ran.".to_string(),
        detail: "When apps need more memory than the Mac has, macOS parks some of it on the disk. It grows and shrinks as you work, and a restart clears it.".to_string(),
        path: Some("/private/var/vm".to_string()),
    });

    let sleep_image = std::fs::metadata("/private/var/vm/sleepimage").ok().map(|meta| meta.len());
    if let Some(bytes) = sleep_image {
        parts.push(SystemPart {
            id: "sleepimage",
            title: "Sleep image".to_string(),
            bytes: Some(bytes),
            summary: "A copy of memory for waking from deep sleep.".to_string(),
            detail: "macOS writes what is in memory here before a long sleep, so nothing is lost if the battery runs flat. It keeps the file the size it needs. Removing it is not safe.".to_string(),
            path: Some("/private/var/vm/sleepimage".to_string()),
        });
    }

    for (id, key, title, summary, detail) in [
        (
            "temp",
            "DARWIN_USER_TEMP_DIR",
            "Temporary files",
            "Files apps made for a moment and did not clean up.",
            "Each app gets a temporary folder for your account. macOS removes files there that have not been touched for a few days, and a restart clears more.",
        ),
        (
            "system-caches",
            "DARWIN_USER_CACHE_DIR",
            "System caches for your account",
            "Caches macOS keeps outside your Library.",
            "Font, icon and app caches that macOS manages itself. They come back when needed, and macOS trims them when space runs low.",
        ),
    ] {
        let Some(dir) = run("/usr/bin/getconf", &[key]).stdout.lines().next().map(|line| crate::paths::trim_trailing_slash(line.trim())).filter(|dir| dir.starts_with('/')) else {
            continue;
        };
        let bytes = parse_du(&run("/usr/bin/du", &["-sk", "-x", dir.as_str()]).stdout);
        parts.push(SystemPart { id, title: title.to_string(), bytes, summary: summary.to_string(), detail: detail.to_string(), path: Some(dir) });
    }
    parts
}

fn count_snapshots(stdout: &str) -> usize {
    stdout.lines().filter(|line| line.trim().starts_with("com.apple.")).count()
}

// "total = 1024.00M  used = 0.06M  free = 1023.94M  (encrypted)"
fn parse_swap(stdout: &str) -> Option<u64> {
    let total = stdout.split("total =").nth(1)?.split_whitespace().next()?;
    let (number, unit) = total.split_at(total.len().checked_sub(1)?);
    let value: f64 = number.parse().ok()?;
    let scale = match unit {
        "K" => 1024.0,
        "M" => 1024.0 * 1024.0,
        "G" => 1024.0 * 1024.0 * 1024.0,
        _ => return None,
    };
    Some((value * scale) as u64)
}

// du -sk prints kilobytes, then the path. A folder it could not read is counted as far as it got.
fn parse_du(stdout: &str) -> Option<u64> {
    stdout.split_whitespace().next()?.parse::<u64>().ok().map(|kb| kb * 1024)
}

pub fn demo_parts() -> Vec<SystemPart> {
    let part = |id: &'static str, title: &str, bytes: Option<u64>, summary: &str| SystemPart {
        id,
        title: title.to_string(),
        bytes,
        summary: summary.to_string(),
        detail: String::new(),
        path: None,
    };
    vec![
        part("snapshots", "Time Machine snapshots", None, "3 local snapshots."),
        part("swap", "Swap", Some(2_147_483_648), "Memory macOS moved to the disk while apps ran."),
        part("sleepimage", "Sleep image", Some(2_147_483_648), "A copy of memory for waking from deep sleep."),
        part("temp", "Temporary files", Some(1_284_000_000), "Files apps made for a moment and did not clean up."),
        part("system-caches", "System caches for your account", Some(3_912_000_000), "Caches macOS keeps outside your Library."),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_swap_and_du() {
        assert_eq!(parse_swap("total = 1024.00M  used = 0.06M  free = 1023.94M  (encrypted)"), Some(1_073_741_824));
        assert_eq!(parse_swap("total = 2.00G  used = 1.00G"), Some(2_147_483_648));
        assert_eq!(parse_swap(""), None);
        assert_eq!(parse_du("1234\t/var/folders/x/T\n"), Some(1_263_616));
        assert_eq!(parse_du(""), None);
    }

    #[test]
    fn counts_snapshots() {
        let listed = "Snapshots for disk /:\ncom.apple.TimeMachine.2026-12-02-101010.local\ncom.apple.TimeMachine.2026-12-02-111010.local\n";
        assert_eq!(count_snapshots(listed), 2);
        assert_eq!(count_snapshots("Snapshots for disk /:\n"), 0);
    }
}
