use std::collections::HashMap;

use crate::catalog::static_roots;
use crate::model::{EntryDetail, EntryKind, FileIconSet, FolderEntry, FolderResult, ItemInfo, SavedScan, StorageChild, StorageItem, Verdict, VolumeInfo};
use crate::paths;

pub fn is_demo() -> bool {
    std::env::var("STOW_DEMO").ok().as_deref() == Some("1")
}

const HOME: &str = "/Users/alex";
const GB: f64 = 1_000_000_000.0;
const MB: f64 = 1_000_000.0;
const DAY: i64 = 86_400_000;

fn bytes(value: f64) -> u64 {
    value.round().max(0.0) as u64
}

pub fn demo_scan() -> SavedScan {
    SavedScan { scanned_at: crate::model::now_ms() - 42 * 60_000, limited: 3, items: items() }
}

pub fn demo_volume() -> VolumeInfo {
    VolumeInfo { name: "Macintosh HD".to_string(), total_bytes: bytes(494.4 * GB), used_bytes: bytes(380.0 * GB), free_bytes: bytes(114.4 * GB) }
}

fn sizes() -> HashMap<&'static str, u64> {
    HashMap::from([
        ("keychains", bytes(0.02 * GB)),
        ("preferences", bytes(0.03 * GB)),
        ("documents", bytes(18.5 * GB)),
        ("desktop", bytes(2.2 * GB)),
        ("pictures", bytes(34.6 * GB)),
        ("movies", bytes(41.2 * GB)),
        ("music", bytes(8.1 * GB)),
        ("mail", bytes(3.4 * GB)),
        ("messages", bytes(6.7 * GB)),
        ("icloud", bytes(12.4 * GB)),
        ("app-support", bytes(22.8 * GB)),
        ("applications", bytes(31.5 * GB)),
        ("user-apps", bytes(2.3 * GB)),
        ("caches", bytes(13.4 * GB)),
        ("logs", bytes(180.0 * MB)),
        ("trash", bytes(2.6 * GB)),
        ("npm", bytes(6.2 * GB)),
        ("downloads", bytes(9.8 * GB)),
        ("simulators", bytes(8.4 * GB)),
        ("docker", bytes(21.6 * GB)),
        ("pnpm", bytes(11.3 * GB)),
        ("cargo", bytes(2.1 * GB)),
        ("go", bytes(1.3 * GB)),
        ("android", bytes(5.0 * GB)),
        ("homebrew", bytes(4.2 * GB)),
        ("huggingface", bytes(14.2 * GB)),
        ("ollama", bytes(9.8 * GB)),
        ("playwright", bytes(1.6 * GB)),
        ("gradle", bytes(3.4 * GB)),
        ("jetbrains", bytes(2.1 * GB)),
    ])
}

fn children_for(id: &str) -> Vec<(&'static str, u64)> {
    match id {
        "caches" => vec![
            ("Google", bytes(3.1 * GB)),
            ("com.spotify.client", bytes(2.2 * GB)),
            ("pnpm", bytes(1.4 * GB)),
            ("CocoaPods", bytes(1.1 * GB)),
            ("com.apple.Safari", bytes(640.0 * MB)),
            ("Yarn", bytes(420.0 * MB)),
        ],
        "npm" => vec![("_cacache", bytes(5.1 * GB)), ("_npx", bytes(1.1 * GB))],
        "huggingface" => vec![("models--meta-llama--Llama-3.1-8B", bytes(9.6 * GB)), ("models--openai--whisper-large-v3", bytes(3.1 * GB)), ("datasets--squad", bytes(1.5 * GB))],
        "playwright" => vec![("chromium-1140", bytes(620.0 * MB)), ("firefox-1458", bytes(510.0 * MB)), ("webkit-2035", bytes(470.0 * MB))],
        "downloads" => vec![("Figma-arm64.dmg", bytes(410.0 * MB)), ("design-assets", bytes(2.4 * GB)), ("invoices-2025", bytes(120.0 * MB))],
        _ => Vec::new(),
    }
}

fn looks_like_file(name: &str) -> bool {
    let Some(dot) = name.rfind('.') else { return false };
    if dot == 0 || name[..dot].contains('/') {
        return false;
    }
    let ext = &name[dot + 1..];
    (2..=4).contains(&ext.len()) && ext.chars().all(|ch| ch.is_ascii_alphanumeric())
}

fn child(parent: &StorageItem, name: &str, bytes: u64) -> StorageChild {
    let file = looks_like_file(name);
    StorageChild {
        name: name.to_string(),
        path: paths::join(&[&parent.path, name]),
        bytes,
        verdict: parent.verdict,
        summary: if file {
            "An installer you downloaded.".to_string()
        } else if parent.verdict == Verdict::Clear {
            "A cache. The app rebuilds it.".to_string()
        } else {
            "A folder inside this one.".to_string()
        },
        trashable: parent.trashable,
        kind: Some(if file { EntryKind::File } else { EntryKind::Folder }),
    }
}

fn items() -> Vec<StorageItem> {
    let known = sizes();
    let mut roots = Vec::new();
    for spec in static_roots(HOME) {
        let Some(bytes) = known.get(spec.id.as_str()).copied() else { continue };
        let mut item = StorageItem {
            id: spec.id.clone(),
            title: spec.title,
            path: spec.path,
            bytes,
            verdict: spec.verdict,
            group: spec.group,
            summary: spec.summary,
            detail: spec.detail,
            children: Vec::new(),
            trashable: spec.trashable,
            lift_from_parent: spec.lift_from_parent,
            shadow: false,
            complete: true,
            limited: false,
        };
        item.children = children_for(&item.id).into_iter().map(|(name, bytes)| child(&item, name, bytes)).collect();
        roots.push(item);
    }
    let large = [
        ("Movies/Holiday 2025.mov", bytes(6.4 * GB), Verdict::Keep, false, "A video of yours. Spaera will not move it."),
        ("Downloads/ubuntu-24.04-desktop-arm64.iso", bytes(3.1 * GB), Verdict::Optional, true, "A disk image. If it is installed, this is usually safe to clear."),
        ("Documents/Archive/photos-backup.zip", bytes(2.0 * GB), Verdict::Keep, false, "An archive of your files. Spaera will not move it."),
    ];
    for (relative, bytes, verdict, trashable, summary) in large {
        let file_path = paths::join(&[HOME, relative]);
        roots.push(StorageItem {
            id: format!("large:{file_path}"),
            title: paths::basename(&file_path),
            path: file_path,
            bytes,
            verdict,
            group: "Large files".to_string(),
            summary: summary.to_string(),
            detail: summary.to_string(),
            children: Vec::new(),
            trashable,
            lift_from_parent: false,
            shadow: true,
            complete: true,
            limited: false,
        });
    }
    // Gathered rows have no path of their own; they sit last with the leftovers.
    let gathered: [(&str, &str, Verdict, &str, &[(&str, f64, &str)]); 3] = [
        (
            "project-builds",
            "Project build files",
            Verdict::Clear,
            "Build output and caches inside your projects: Rust target, .next, .turbo and others.",
            &[
                ("Projects/ledger/target", 7.4, "Rust build output. Cargo builds it again. Your source stays."),
                ("Projects/atlas/.next", 1.2, "Next.js build output and cache. The next build or dev run makes it again."),
                ("Projects/atlas/.turbo", 0.4, "Turborepo's local cache. Tasks run in full once, then cache again."),
            ],
        ),
        (
            "old-toolchains",
            "Old toolchains",
            Verdict::Optional,
            "Rust, Node and Python versions you are not using by default, and extra copies of Xcode.",
            &[
                (".nvm/versions/node/v18.20.4", 0.21, "A Node version nvm keeps that is not your default or the newest. Global packages installed with it go too."),
                (".pyenv/versions/3.9.18", 0.32, "A Python version pyenv keeps that is not your global version or the newest."),
            ],
        ),
        (
            "old-screenshots",
            "Old screenshots",
            Verdict::Optional,
            "Screenshots and screen recordings older than three months.",
            &[
                ("Desktop/Screen Recording 2025-06-12 at 10.14.02.mov", 0.84, "A screenshot in Desktop, more than three months old."),
                ("Desktop/Screenshot 2025-05-30 at 16.41.27.png", 0.004, "A screenshot in Desktop, more than three months old."),
            ],
        ),
    ];
    for (id, title, verdict, summary, rows) in gathered {
        let children: Vec<StorageChild> = rows
            .iter()
            .map(|(relative, size, what)| {
                let path = paths::join(&[HOME, *relative]);
                let parts: Vec<&str> = relative.rsplitn(3, '/').collect();
                let name = if id == "project-builds" { format!("{}/{}", parts[1], parts[0]) } else { paths::basename(&path) };
                StorageChild {
                    name,
                    path,
                    bytes: bytes(*size * GB),
                    kind: Some(if id == "old-screenshots" { crate::model::EntryKind::File } else { crate::model::EntryKind::Folder }),
                    verdict,
                    summary: what.to_string(),
                    trashable: true,
                }
            })
            .collect();
        roots.push(StorageItem {
            id: id.to_string(),
            title: title.to_string(),
            path: String::new(),
            bytes: children.iter().map(|child| child.bytes).sum(),
            verdict,
            group: if id == "old-screenshots" { "Your files" } else { "Developer" }.to_string(),
            summary: summary.to_string(),
            detail: summary.to_string(),
            children,
            trashable: false,
            lift_from_parent: true,
            shadow: false,
            complete: true,
            limited: false,
        });
    }
    // Last, so a folder lookup never mistakes this pathless row for the owner of a path.
    let leftovers: Vec<StorageChild> = [
        ("Library/Application Support/com.spotify.client", bytes(1.9 * GB), "App data for com.spotify.client"),
        ("Library/Caches/com.adobe.acc.AdobeCreativeCloud", bytes(840.0 * MB), "Cache for com.adobe.acc.AdobeCreativeCloud"),
        ("Library/Application Support/com.electron.whatsapp", bytes(420.0 * MB), "App data for com.electron.whatsapp"),
    ]
    .iter()
    .map(|(relative, bytes, what)| {
        let path = paths::join(&[HOME, relative]);
        StorageChild {
            name: paths::basename(&path),
            path,
            bytes: *bytes,
            kind: Some(crate::model::EntryKind::Folder),
            verdict: Verdict::Optional,
            summary: format!("{what}. No app on this Mac goes by that name."),
            trashable: true,
        }
    })
    .collect();
    roots.push(StorageItem {
        id: "app-leftovers".to_string(),
        title: "Leftovers from removed apps".to_string(),
        path: String::new(),
        bytes: leftovers.iter().map(|child| child.bytes).sum(),
        verdict: Verdict::Optional,
        group: "Apps".to_string(),
        summary: "Library folders named after apps that are no longer on this Mac.".to_string(),
        detail: "Apps leave data, caches and saved windows behind when you drag them to the Bin.".to_string(),
        children: leftovers,
        trashable: false,
        lift_from_parent: true,
        shadow: false,
        complete: true,
        limited: false,
    });
    roots
}

fn seed(value: &str) -> u32 {
    let mut hash: u32 = 0;
    for ch in value.chars() {
        hash = hash.wrapping_mul(31).wrapping_add(ch as u32);
    }
    hash
}

const INSIDE: &[&str] = &["Cache", "Code Cache", "GPUCache", "Service Worker", "blob_storage", "Crashpad"];

pub fn demo_listing(file_path: &str) -> FolderResult {
    let all = items();
    let Some(owner) = all.iter().find(|item| item.path == file_path || file_path.starts_with(&format!("{}/", item.path))) else {
        return FolderResult::err("There is no folder at that path.");
    };
    let known = all.iter().find(|item| item.path == file_path);
    let total = known
        .map(|item| item.bytes)
        .or_else(|| owner.children.iter().find(|entry| entry.path == file_path).map(|entry| entry.bytes))
        .unwrap_or(bytes(GB));
    let named: Vec<(String, u64)> = if let Some(item) = known {
        if !item.children.is_empty() {
            item.children.iter().map(|entry| (entry.name.clone(), entry.bytes)).collect()
        } else {
            invented(file_path, total)
        }
    } else {
        invented(file_path, total)
    };
    let entries = named
        .into_iter()
        .map(|(name, bytes)| FolderEntry {
            path: paths::join(&[file_path, &name]),
            kind: if looks_like_file(&name) { EntryKind::File } else { EntryKind::Folder },
            verdict: owner.verdict,
            summary: if owner.verdict == Verdict::Clear {
                "Inside a folder that is safe to clear. The app can rebuild it.".to_string()
            } else {
                "A folder inside this one.".to_string()
            },
            trashable: owner.trashable,
            chosen: false,
            measured: true,
            detail: Some(demo_detail(&name, bytes)),
            name,
            bytes,
        })
        .collect();
    FolderResult::ok(crate::model::FolderListing {
        path: file_path.to_string(),
        name: paths::basename(file_path),
        bytes: total,
        verdict: owner.verdict,
        summary: known.map(|item| item.summary.clone()).unwrap_or_else(|| "Files and folders inside this one, largest first.".to_string()),
        trashable: owner.trashable,
        entries,
        smaller_count: 7,
        smaller_bytes: ((total as f64) * 0.01).round() as u64,
        limited: false,
        measuring: false,
        token: 0,
    })
}

// Made-up facts for a row, steady for a given name, so roomy rows read the way they do on a real Mac.
fn demo_detail(name: &str, bytes: u64) -> EntryDetail {
    let value = seed(name) as u64;
    let modified = Some((crate::model::now_ms() as u64).saturating_sub((1 + value % 40) * DAY as u64));
    if looks_like_file(name) {
        return EntryDetail { kind: crate::describe::file_kind(name), modified, ..EntryDetail::default() };
    }
    let part = INSIDE[(value % INSIDE.len() as u64) as usize];
    let share = [0.82, 0.64, 0.38][(value % 3) as usize];
    EntryDetail {
        kind: None,
        items: Some(3 + (value % 120) as u32),
        largest: Some(crate::model::LargestPart { name: part.to_string(), bytes: ((bytes as f64) * share).round() as u64 }),
        modified,
    }
}

fn invented(file_path: &str, total: u64) -> Vec<(String, u64)> {
    let shares = [0.42, 0.24, 0.15, 0.09, 0.06, 0.04];
    let offset = (seed(file_path) % 3) as usize;
    INSIDE[offset..].iter().take(4).enumerate().map(|(index, name)| ((*name).to_string(), ((total as f64) * shares[index]).round() as u64)).collect()
}

pub fn demo_info(file_path: &str) -> ItemInfo {
    let value = seed(file_path) as i64;
    let now = crate::model::now_ms();
    ItemInfo {
        modified: now - (value % 20) * DAY - 3 * 3_600_000,
        created: Some(now - (300 + (value % 400)) * DAY),
        opened: if value % 3 == 0 { None } else { Some(now - (value % 9) * DAY) },
        items: Some(4 + (value as u64 % 60)),
        hidden: paths::basename(file_path).starts_with('.'),
        link: false,
    }
}

pub fn demo_icons(icons: &crate::icons::Icons, paths: &[String]) -> HashMap<String, FileIconSet> {
    let sample = icons.file_icons(vec!["/Library".to_string()]).remove("/Library");
    let Some(sample) = sample else { return HashMap::new() };
    if sample.light.is_empty() && sample.dark.is_empty() {
        return HashMap::new();
    }
    paths.iter().filter(|path| !looks_like_file(&paths::basename(path))).map(|path| (path.clone(), sample.clone())).collect()
}

pub fn demo_suggested_folders() -> Vec<crate::model::SuggestedFolder> {
    crate::suggest::pick(HOME, Some("/Users/alex/Pictures/Screenshots"), |path| !path.ends_with("/Projects"))
}

pub fn expand_demo_home(file_path: &str) -> String {
    if let Some(rest) = file_path.strip_prefix('~') {
        format!("{HOME}{rest}")
    } else {
        file_path.to_string()
    }
}

// A few things Spaera moved earlier, for Settings › Recently moved.
pub fn demo_moved() -> Vec<crate::bin::MovedItem> {
    let now = crate::model::now_ms();
    let hour = 60 * 60 * 1000;
    [
        ("Library/Caches/com.spotify.client", 1_840_000_000_u64, hour),
        ("Library/Developer/Xcode/DerivedData", 6_420_000_000, 3 * hour),
        ("Downloads/Xcode_16.dmg", 3_100_000_000, 26 * hour),
    ]
    .iter()
    .enumerate()
    .map(|(index, (relative, bytes, ago))| {
        let path = format!("{HOME}/{relative}");
        crate::bin::MovedItem {
            id: index as i64 + 1,
            name: crate::paths::basename(&path),
            bin: format!("{HOME}/.Trash/{}", crate::paths::basename(&path)),
            path,
            bytes: *bytes,
            moved_at: now - ago,
        }
    })
    .collect()
}
