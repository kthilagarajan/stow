use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use rayon::prelude::*;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::watch;

use crate::activity::{Activity, Busy};
use crate::bin::{self, MovedItem, PutBackResult};
use crate::changes::{holds, plain, Change, Changes, Stale};
use crate::catalog::{discover_roots, is_heavy, RootSpec};
use crate::classify::{classify_entry, classify_large_file, ParentClass};
use crate::describe::{describe_child, file_kind, folder_kind};
use crate::disk::{self, browse_pool, quiet_pool, scan_pool, Profile, Walk};
use crate::exec::{self, Tracked};
use crate::guard::{self, TrashRecord};
use crate::gathered::{self, Found, Gather, GATHERS};
use crate::items::{add_to_trash, apply_trash, clear_trash, freed_bytes};
use crate::leftovers;
use crate::model::{
    RootParts,    now_ms, EntryDetail, EntryKind, FolderEntry, FolderListing, FolderResult, FolderUpdate, SavedFolder, SavedFolderEntry, SavedScan, ScanEvent, SizeUpdate,
    LargestPart, StorageChild, StorageItem, TrashBatchResult, TrashResult, Verdict,
};
use crate::paths::{self, cmp_name};
use crate::store::{Db, TrashedPath};

mod live;

use live::{give_back, keep_taken, take_out, Moving};

const LARGE_FILE_BYTES: u64 = 500_000_000;
const PREVIEW_CHILDREN: usize = 16;
const SHOW_CAP: usize = 500;
/// Every row a folder can show may be picked and moved together.
pub const MOVE_AT_ONCE: usize = SHOW_CAP;
const FILE_ROOTS: &[&str] = &["downloads", "desktop", "trash"];
const FLUSH_EVERY: Duration = Duration::from_millis(100);
const SAVE_EVERY: Duration = Duration::from_secs(1);
const NOT_MOVED: &str = "macOS did not move it. It may be in use, or protected.";

#[derive(Clone)]
struct MeasuredEntry {
    name: String,
    path: String,
    bytes: u64,
    kind: EntryKind,
    sized: bool,
    detail: Option<EntryDetail>,
}

#[derive(Clone)]
struct CachedListing {
    path: String,
    bytes: u64,
    entries: Vec<MeasuredEntry>,
    limited: bool,
    complete: bool,
    full: bool,
}

#[derive(Clone)]
struct Label {
    verdict: Verdict,
    trashable: bool,
    chosen: bool,
    summary: String,
}

/// A folder whose rows are still being measured. It lives inside `Inner`, so one lock guards all of it.
struct RunningJob {
    path: String,
    token: u64,
    generation: u64,
    class: Label,
    entries: Vec<MeasuredEntry>,
    // The size the scan already knew; zero means the header adds up rows as they arrive.
    known: u64,
    limited: bool,
    cancel: Arc<AtomicBool>,
}

impl RunningJob {
    fn bytes(&self) -> u64 {
        if self.known > 0 {
            self.known
        } else {
            self.entries.iter().filter(|entry| entry.sized).map(|entry| entry.bytes).sum()
        }
    }

    // Saved progress keeps only the size the scan knew, so a running total is never mistaken for the folder's size.
    fn partial(&self) -> CachedListing {
        self.listing(self.known)
    }

    fn listing(&self, bytes: u64) -> CachedListing {
        CachedListing { path: self.path.clone(), bytes, entries: self.entries.clone(), limited: self.limited, complete: false, full: true }
    }
}

struct Inner {
    registry: HashMap<String, TrashRecord>,
    listings: HashMap<String, CachedListing>,
    folders: HashMap<String, CachedListing>,
    running: HashMap<String, RunningJob>,
    sizes: HashMap<String, u64>,
    emitted: Vec<StorageItem>,
    removed: HashSet<String>,
    home: String,
    listing_tokens: HashMap<String, u64>,
    // Folders the person asked Spaera never to offer for the Bin, with everything inside them.
    left_alone: Vec<String>,
    // What changed on disk since it was measured.
    changes: Changes,
    // The folder the window opened last.
    viewing: Option<String>,
    scanning: bool,
    // Moves to or from the Bin under way, a count that every start and end of one raises, and when the last one ended.
    moving: u32,
    moves: u64,
    moved_at: Option<Instant>,
    // Something was added or removed next to a place Spaera knows about.
    roots_changed: bool,
    // Rows a move took off the shelves, with the path that moved, for Put back.
    taken: Vec<(String, StorageItem)>,
    // What each shelf row's folder is made of.
    parts: HashMap<String, RootParts>,
}

struct Shared {
    app: AppHandle,
    db: Db,
    activity: Arc<Activity>,
    inner: Mutex<Inner>,
    processes: Mutex<Vec<Tracked>>,
    generation: AtomicU64,
    hydrated: watch::Sender<bool>,
    sight: live::Sight,
}

#[derive(Clone)]
pub struct Scanner {
    shared: Arc<Shared>,
}

struct Approved {
    path: String,
    real: String,
    bytes: Option<u64>,
}

// The script reports AppleScript's error number on stdout, so a refusal can be told apart from a cancel.
const EMPTY_TRASH_SCRIPT: &str = "try\n  tell application \"Finder\" to empty trash\non error number n\n  return n\nend try\nreturn 0";

fn empty_trash_failure(code: Option<i32>) -> TrashResult {
    match code {
        // The person cancelled, so there is nothing to tell them.
        Some(-128) => TrashResult { ok: false, error: None, bytes: None, moved: None },
        Some(-1743) => TrashResult::err(
            "Spaera isn't allowed to control Finder, so nothing was deleted. Allow it in System Settings, Privacy & Security, Automation, then try again.",
        ),
        _ => TrashResult::err("Finder couldn't empty it, so nothing was deleted."),
    }
}

impl Scanner {
    pub fn new(app: AppHandle, db: Db, activity: Arc<Activity>) -> Self {
        Self {
            shared: Arc::new(Shared {
                app,
                db,
                activity,
                inner: Mutex::new(Inner {
                    registry: HashMap::new(),
                    listings: HashMap::new(),
                    folders: HashMap::new(),
                    running: HashMap::new(),
                    sizes: HashMap::new(),
                    emitted: Vec::new(),
                    removed: HashSet::new(),
                    home: paths::home_dir(),
                    listing_tokens: HashMap::new(),
                    left_alone: Vec::new(),
                    changes: Changes::default(),
                    viewing: None,
                    scanning: false,
                    moving: 0,
                    moves: 0,
                    moved_at: None,
                    roots_changed: false,
                    taken: Vec::new(),
                    parts: HashMap::new(),
                }),
                processes: Mutex::new(Vec::new()),
                generation: AtomicU64::new(0),
                hydrated: watch::Sender::new(false),
                sight: live::Sight::default(),
            }),
        }
    }

    pub fn hydrate(&self, items: Vec<StorageItem>) {
        let mut inner = lock(&self.shared.inner);
        for item in &items {
            register(&mut inner, item);
        }
        inner.emitted = items;
    }

    pub fn hydrate_folders(&self, saved: Vec<SavedFolder>) {
        let mut inner = lock(&self.shared.inner);
        for folder in saved {
            if folder.path.is_empty() || (folder.entries.is_empty() && folder.bytes == 0 && !folder.complete) {
                continue;
            }
            // A folder measured since launch is newer than what was saved.
            if folder_listing(&inner, &folder.path).is_some() {
                continue;
            }
            let listing = CachedListing {
                path: folder.path.clone(),
                bytes: folder.bytes,
                limited: folder.limited,
                complete: folder.complete,
                full: true,
                entries: folder
                    .entries
                    .into_iter()
                    .map(|entry| MeasuredEntry {
                        sized: folder.complete || entry.sized,
                        name: entry.name,
                        path: entry.path,
                        bytes: entry.bytes,
                        kind: entry.kind,
                        detail: entry.detail,
                    })
                    .collect(),
            };
            if folder.complete && folder.bytes > 0 {
                note_size(&mut inner, &listing.path, listing.bytes);
            }
            for entry in &listing.entries {
                if entry.sized && entry.bytes > 0 {
                    note_size(&mut inner, &entry.path, entry.bytes);
                }
            }
            // Nobody watched the disk while Spaera was closed, so what was saved shows first and its rows are then checked.
            inner.changes.stale(&plain(&listing.path), Stale { list: true, ..Stale::default() });
            remember_folder(&mut inner, listing);
        }
    }

    pub fn load_parts(&self, saved: Vec<(String, RootParts)>) {
        let mut inner = lock(&self.shared.inner);
        for (path, parts) in saved {
            // A scan that started meanwhile knows better.
            inner.parts.entry(path).or_insert(parts);
        }
    }

    pub fn load_left_alone(&self, mut list: Vec<String>) {
        list.sort();
        lock(&self.shared.inner).left_alone = list;
    }

    pub fn left_alone(&self) -> Vec<String> {
        lock(&self.shared.inner).left_alone.clone()
    }

    pub fn set_left_alone(&self, path: &str, alone: bool) -> Vec<String> {
        let mut inner = lock(&self.shared.inner);
        inner.left_alone.retain(|entry| entry != path);
        if alone {
            inner.left_alone.push(path.to_string());
            inner.left_alone.sort();
        }
        inner.left_alone.clone()
    }

    /// Lets folder requests through once saved listings are loaded.
    pub fn ready(&self) {
        self.shared.hydrated.send_replace(true);
    }

    async fn hydrated(&self) {
        let mut ready = self.shared.hydrated.subscribe();
        let _ = ready.wait_for(|ready| *ready).await;
    }

    pub fn stop(&self) {
        self.shared.generation.fetch_add(1, Ordering::SeqCst);
        let tracked: Vec<Tracked> = lock(&self.shared.processes).drain(..).collect();
        for process in tracked {
            exec::kill_pid(process.pid, process.group);
        }
    }

    pub async fn start(&self) -> bool {
        // Saved folder listings must not arrive after this scan cleared them.
        self.hydrated().await;
        self.stop();
        let generation = self.shared.generation.load(Ordering::SeqCst);
        let home = {
            let mut inner = lock(&self.shared.inner);
            inner.registry.clear();
            inner.listings.clear();
            // Folders opened before this scan are measured afresh the next time they open.
            inner.folders.clear();
            self.shared.db.write(|store| store.clear_folders());
            inner.listing_tokens.clear();
            drop_running(&mut inner, None);
            inner.sizes.clear();
            inner.emitted.clear();
            inner.removed.clear();
            inner.changes.clear();
            inner.taken.clear();
            inner.parts.clear();
            inner.viewing = None;
            inner.scanning = true;
            inner.home = paths::home_dir();
            inner.home.clone()
        };
        let current = {
            let shared = self.shared.clone();
            move || generation == shared.generation.load(Ordering::SeqCst)
        };
        let busy = Arc::new(self.shared.activity.begin("scan", None));
        let specs = tokio::task::spawn_blocking(move || discover_roots(&home)).await.unwrap_or_default();
        if !current() {
            return false;
        }
        let (light, heavy): (Vec<_>, Vec<_>) = specs.into_iter().partition(|spec| !is_heavy(spec));
        let total = (light.len() + heavy.len() + 3 + GATHERS.len()) as u32;
        let completed = Arc::new(AtomicU64::new(0));
        let limited = Arc::new(AtomicU64::new(0));
        busy.progress(None, 0, total);
        emit(
            &self.shared,
            generation,
            ScanEvent { kind: "start", total: Some(total), completed: Some(0), message: Some("Starting the scan".to_string()), item: None, limited: None },
        );
        let measure_one = {
            let shared = self.shared.clone();
            let completed = completed.clone();
            let limited = limited.clone();
            let busy = busy.clone();
            move |spec: RootSpec| {
                let shared = shared.clone();
                let completed = completed.clone();
                let limited = limited.clone();
                let busy = busy.clone();
                async move {
                    if generation != shared.generation.load(Ordering::SeqCst) {
                        return;
                    }
                    let done = completed.load(Ordering::SeqCst) as u32;
                    busy.progress(Some(spec.title.clone()), done, total);
                    emit(&shared, generation, status(format!("Measuring {}", spec.title), done, total));
                    match measure_root(shared.clone(), spec, generation, scan_pool()).await {
                        Some(item) => {
                            if generation != shared.generation.load(Ordering::SeqCst) {
                                return;
                            }
                            if item.limited || !item.complete {
                                limited.fetch_add(1, Ordering::SeqCst);
                            }
                            publish_item(&shared, generation, item);
                        }
                        None => {
                            limited.fetch_add(1, Ordering::SeqCst);
                        }
                    }
                    let done = completed.fetch_add(1, Ordering::SeqCst) as u32 + 1;
                    busy.progress(None, done, total);
                }
            }
        };
        pool(light, 4, measure_one.clone()).await;
        if !current() {
            return false;
        }
        pool(heavy, 2, measure_one).await;
        if !current() {
            return false;
        }
        let done = completed.load(Ordering::SeqCst) as u32;
        busy.progress(Some("Projects".to_string()), done, total);
        emit(&self.shared, generation, status("Looking inside your projects".to_string(), done, total));
        for item in find_projects(self.shared.clone(), generation).await {
            publish_item(&self.shared, generation, item);
        }
        completed.fetch_add(1, Ordering::SeqCst);
        if !current() {
            return false;
        }
        for gather in GATHERS {
            let done = completed.load(Ordering::SeqCst) as u32;
            busy.progress(Some(gather.title.to_string()), done, total);
            emit(&self.shared, generation, status(format!("Looking for {}", gather.title.to_lowercase()), done, total));
            if let Some(item) = find_gathered(self.shared.clone(), generation, gather).await {
                publish_item(&self.shared, generation, item);
            }
            completed.fetch_add(1, Ordering::SeqCst);
            if !current() {
                return false;
            }
        }
        let done = completed.load(Ordering::SeqCst) as u32;
        busy.progress(Some("Leftovers from removed apps".to_string()), done, total);
        emit(&self.shared, generation, status("Looking for leftovers from removed apps".to_string(), done, total));
        if let Some(leftovers) = find_leftovers(self.shared.clone(), generation).await {
            publish_item(&self.shared, generation, leftovers);
        }
        completed.fetch_add(1, Ordering::SeqCst);
        if !current() {
            return false;
        }
        let done = completed.load(Ordering::SeqCst) as u32;
        busy.progress(Some("Large files".to_string()), done, total);
        emit(&self.shared, generation, status("Looking for large files".to_string(), done, total));
        for item in find_large_files(self.shared.clone(), generation).await {
            publish_item(&self.shared, generation, item);
        }
        completed.fetch_add(1, Ordering::SeqCst);
        let (mut snapshot, removed, limited_count) = {
            let mut inner = lock(&self.shared.inner);
            if !current() {
                return false;
            }
            inner.scanning = false;
            (inner.emitted.clone(), inner.removed.clone(), limited.load(Ordering::SeqCst) as u32)
        };
        for path in removed {
            snapshot = apply_trash(snapshot, &path, 0);
        }
        let saved = SavedScan { scanned_at: now_ms(), limited: limited_count, items: snapshot };
        self.shared.db.write(move |store| {
            let _ = store.write_scan(&saved);
        });
        emit(
            &self.shared,
            generation,
            ScanEvent {
                kind: "done",
                limited: Some(limited_count),
                completed: Some(completed.load(Ordering::SeqCst) as u32),
                total: Some(total),
                message: Some("Scan finished".to_string()),
                item: None,
            },
        );
        true
    }

    pub async fn reveal(&self, file_path: &str) {
        let Some(real) = real_path(file_path) else { return };
        let owned = {
            let inner = lock(&self.shared.inner);
            owner(&inner, &real).is_some()
        };
        if owned {
            let _ = std::process::Command::new("open").args(["-R", &real]).spawn();
        }
    }

    /// Whether Claude may ask about this path: what Move to Bin would allow, less anything Spaera does not recognise. Moves nothing.
    pub fn bin_candidate(&self, file_path: &str) -> Result<(Verdict, Option<u64>), String> {
        let approved = self.approve(file_path)?;
        let inner = lock(&self.shared.inner);
        let record = guard::lookup_record(&inner.registry, file_path).or_else(|| guard::lookup_record(&inner.registry, &approved.real));
        match record {
            Some(record) if record.verdict != Verdict::Keep => Ok((record.verdict, approved.bytes)),
            _ => Err("Spaera does not recognise this, so only the person can choose to move it, in Spaera.".to_string()),
        }
    }

    fn approve(&self, file_path: &str) -> Result<Approved, String> {
        let Some(real) = real_path(file_path) else {
            return Err("That path is no longer there.".to_string());
        };
        let inner = lock(&self.shared.inner);
        let record = guard::lookup_record(&inner.registry, file_path).or_else(|| guard::lookup_record(&inner.registry, &real));
        guard::trash_decision(&real, &inner.home, record)?;
        guard::not_left_alone(&[file_path, real.as_str()], &inner.left_alone)?;
        Ok(Approved { path: file_path.to_string(), bytes: measured_size(&inner, &real), real })
    }

    fn moved(&self, approved: &Approved) {
        let mut inner = lock(&self.shared.inner);
        forget(&mut inner, &self.shared.db, &approved.real, approved.bytes.unwrap_or(0));
        keep_taken(&mut inner, &approved.path);
        // These rows are what the next look at the disk is compared with, so they follow the move the same way the window's do.
        let emitted = std::mem::take(&mut inner.emitted);
        let known = approved.bytes.unwrap_or(0);
        let freed = freed_bytes(&emitted, &approved.path);
        inner.emitted = add_to_trash(apply_trash(emitted, &approved.path, known), if freed == 0 { known } else { freed });
        inner.removed.insert(approved.path.clone());
        inner.removed.insert(approved.real.clone());
    }

    fn persist(&self, moved: &[&Approved]) {
        if moved.is_empty() {
            return;
        }
        let moved: Vec<TrashedPath> = moved.iter().map(|item| TrashedPath { path: item.path.clone(), bytes: item.bytes.unwrap_or(0) }).collect();
        self.shared.db.write(move |store| store.persist_trash(&moved));
    }

    // Notes where Finder put each thing, so it can be put back from Spaera. Things Finder gave no place for stay in the Bin as usual.
    fn remember_moved(&self, places: &[(&Approved, Option<String>)]) -> Vec<i64> {
        let at = now_ms();
        let items: Vec<MovedItem> = places
            .iter()
            .enumerate()
            .filter_map(|(index, (item, place))| {
                let bin = place.clone()?;
                Some(MovedItem { id: at * 1000 + index as i64, name: paths::basename(&item.real), path: item.real.clone(), bin, bytes: item.bytes.unwrap_or(0), moved_at: at })
            })
            .collect();
        let ids = items.iter().map(|item| item.id).collect();
        if !items.is_empty() {
            self.shared.db.write(move |store| store.add_moved(&items));
        }
        ids
    }

    /// Puts things Spaera moved back where they were. Only ids from Spaera's own list are accepted, and each one is checked again.
    pub async fn put_back(&self, ids: Vec<i64>) -> PutBackResult {
        let _busy = self.shared.activity.begin("put-back", None);
        let _moving = Moving::begin(&self.shared);
        let home = lock(&self.shared.inner).home.clone();
        let db = self.shared.db.clone();
        let result = tokio::task::spawn_blocking(move || {
            let listed = db.read(|store| store.read_moved());
            let mut restored = Vec::new();
            let mut done = Vec::new();
            let mut error = None;
            for id in ids {
                let Some(item) = listed.iter().find(|item| item.id == id) else {
                    error.get_or_insert("Spaera no longer has that in its list.".to_string());
                    continue;
                };
                let exists = |path: &str| std::fs::symlink_metadata(path).is_ok();
                let is_dir = |path: &str| std::fs::metadata(path).map(|meta| meta.is_dir()).unwrap_or(false);
                if let Err(reason) = bin::may_put_back(item, &home, exists, is_dir) {
                    error.get_or_insert(reason);
                    continue;
                }
                match bin::put_back_with_finder(item) {
                    bin::PutBack::Done => {
                        restored.push(item.path.clone());
                        done.push(item.id);
                    }
                    bin::PutBack::Gone => {
                        error.get_or_insert(format!("{} is no longer in the Bin.", item.name));
                        done.push(item.id);
                    }
                    bin::PutBack::Failed(reason) => {
                        error.get_or_insert(reason);
                    }
                }
            }
            (restored, done, error)
        })
        .await;
        let Ok((restored, done, error)) = result else {
            return PutBackResult { restored: Vec::new(), error: Some("Spaera couldn't put it back.".to_string()) };
        };
        if !done.is_empty() {
            self.shared.db.write(move |store| store.forget_moved(&done));
        }
        {
            let mut inner = lock(&self.shared.inner);
            for path in &restored {
                inner.removed.remove(path);
                // The folders it is back in were listed without it.
                let change = Change { path: plain(&paths::dirname(path)), deep: false };
                let Inner { changes, folders, .. } = &mut *inner;
                changes.note_folders(&change, |folder| folders.contains_key(folder), Vec::new);
                give_back(&self.shared, &mut inner, path);
            }
        }
        PutBackResult { restored, error }
    }

    /// Something else moved this folder to the Bin, such as a worktree removal, so its measured rows go too.
    pub fn forget_moved(&self, real_path: &str, bytes: u64) {
        {
            let mut inner = lock(&self.shared.inner);
            forget(&mut inner, &self.shared.db, real_path, bytes);
            let emitted = std::mem::take(&mut inner.emitted);
            let freed = freed_bytes(&emitted, real_path);
            inner.emitted = add_to_trash(apply_trash(emitted, real_path, bytes), if freed == 0 { bytes } else { freed });
            inner.removed.insert(real_path.to_string());
        }
        let moved = vec![TrashedPath { path: real_path.to_string(), bytes }];
        self.shared.db.write(move |store| store.persist_trash(&moved));
    }

    pub async fn trash(&self, file_path: &str) -> TrashResult {
        let _busy = self.shared.activity.begin("trash", Some(paths::basename(file_path)));
        let approved = match self.approve(file_path) {
            Ok(approved) => approved,
            Err(error) => return TrashResult::err(error),
        };
        let _moving = Moving::begin(&self.shared);
        let reals = vec![approved.real.clone()];
        let results = tokio::task::spawn_blocking(move || move_to_bin(&reals)).await.unwrap_or_default();
        let Some((true, place)) = results.into_iter().next() else {
            return TrashResult::err(NOT_MOVED);
        };
        self.moved(&approved);
        self.persist(&[&approved]);
        let ids = self.remember_moved(&[(&approved, place)]);
        TrashResult { moved: Some(ids), ..TrashResult::ok(approved.bytes) }
    }

    pub async fn trash_many(&self, paths: Vec<String>) -> TrashBatchResult {
        let mut unique = Vec::new();
        let mut left_over = false;
        for path in paths {
            if path.is_empty() || path.len() > 4096 || unique.contains(&path) {
                continue;
            }
            if unique.len() == MOVE_AT_ONCE {
                left_over = true;
                break;
            }
            unique.push(path);
        }
        unique.sort_by_key(|path| path.len());
        let busy = self.shared.activity.begin("trash", None);
        busy.progress(None, 0, unique.len() as u32);
        let mut approved: Vec<Approved> = Vec::new();
        let mut inside: Vec<(String, usize)> = Vec::new();
        let mut error = left_over.then(|| format!("Spaera moves up to {MOVE_AT_ONCE} things at once. Pick the rest again to move them."));
        for path in unique {
            if let Some(parent) = approved.iter().position(|item| path == item.path || path.starts_with(&format!("{}/", item.path))) {
                inside.push((path, parent));
                continue;
            }
            match self.approve(&path) {
                Ok(item) => approved.push(item),
                Err(reason) => {
                    error.get_or_insert(reason);
                }
            }
        }
        let _moving = Moving::begin(&self.shared);
        let reals: Vec<String> = approved.iter().map(|item| item.real.clone()).collect();
        let count = reals.len();
        let results = tokio::task::spawn_blocking(move || move_to_bin(&reals)).await.unwrap_or_else(|_| vec![(false, None); count]);
        let mut trashed = Vec::new();
        let mut sizes = BTreeMap::new();
        let mut moved = Vec::new();
        let mut places = Vec::new();
        for (item, (ok, place)) in approved.iter().zip(&results) {
            if !ok {
                error.get_or_insert(NOT_MOVED.to_string());
                continue;
            }
            self.moved(item);
            if let Some(bytes) = item.bytes {
                sizes.insert(item.path.clone(), bytes);
            }
            trashed.push(item.path.clone());
            moved.push(item);
            places.push((item, place.clone()));
        }
        for (path, parent) in inside {
            if results.get(parent).is_some_and(|(ok, _)| *ok) {
                trashed.push(path);
            }
        }
        self.persist(&moved);
        let ids = self.remember_moved(&places);
        TrashBatchResult { trashed, error, sizes: Some(sizes), moved: Some(ids) }
    }

    pub async fn empty_trash(&self) -> TrashResult {
        let _busy = self.shared.activity.begin("empty-bin", None);
        let _moving = Moving::begin(&self.shared);
        let result = {
            let shared = self.shared.clone();
            tokio::task::spawn_blocking(move || {
                exec::run_command(
                    "osascript",
                    &["-e".to_string(), EMPTY_TRASH_SCRIPT.to_string()],
                    Duration::from_secs(180),
                    &shared.processes,
                    || true,
                )
            })
            .await
        };
        let Ok(result) = result else {
            return empty_trash_failure(None);
        };
        if result.code != Some(0) {
            return empty_trash_failure(None);
        }
        let code = result.stdout.trim().parse::<i32>().ok();
        if code != Some(0) {
            return empty_trash_failure(code);
        }
        let mut inner = lock(&self.shared.inner);
        let trash_path = paths::join(&[&inner.home, ".Trash"]);
        forget(&mut inner, &self.shared.db, &trash_path, 0);
        inner.emitted = clear_trash(std::mem::take(&mut inner.emitted));
        TrashResult::ok(None)
    }

    pub async fn go_to(&self, file_path: &str) -> FolderResult {
        if !guard::valid_path(file_path) {
            return FolderResult::err("Type a folder path, like ~/Projects.");
        }
        let home = lock(&self.shared.inner).home.clone();
        let expanded = expand_tilde(file_path.trim(), &home);
        if !paths::is_absolute(&expanded) {
            return FolderResult::err("Start the path with / or ~/.");
        }
        let found = tokio::task::spawn_blocking(move || {
            let real = real_path(&expanded)?;
            let directory = std::fs::metadata(&real).map(|meta| meta.is_dir()).unwrap_or(false);
            let exists = std::fs::symlink_metadata(&real).is_ok();
            Some((real, directory, exists))
        })
        .await
        .ok()
        .flatten();
        let Some((real, directory, exists)) = found else {
            return FolderResult::err("There is no folder at that path.");
        };
        if !directory {
            return if exists { FolderResult::err("That is a file. Pick the folder it sits in.") } else { FolderResult::err("There is no folder at that path.") };
        }
        {
            let mut inner = lock(&self.shared.inner);
            if owner(&inner, &real).is_none() {
                // Unknown still means keep, but the person picked this folder, so its contents may go to the Bin with a warning.
                let chosen = guard::can_choose(&real, &inner.home);
                add_record(&mut inner, &real, Verdict::Keep, chosen, chosen);
            }
        }
        self.open_folder(&real).await
    }

    pub async fn open_folder(&self, file_path: &str) -> FolderResult {
        if !guard::valid_path(file_path) {
            return FolderResult::err("That path is not one Spaera measured.");
        }
        self.hydrated().await;
        let probe = file_path.to_string();
        let found = tokio::task::spawn_blocking(move || {
            let real = real_path(&probe)?;
            let directory = std::fs::symlink_metadata(&real).ok()?.is_dir();
            Some((real, directory))
        })
        .await
        .ok()
        .flatten();
        let Some((real, directory)) = found else {
            return FolderResult::err("That folder is no longer there.");
        };
        let generation = self.shared.generation.load(Ordering::SeqCst);
        let (class, saved, known) = {
            let mut inner = lock(&self.shared.inner);
            let Some(class) = folder_label(&mut inner, &real).filter(|_| directory) else {
                return FolderResult::err(if directory { "Spaera has not measured that folder yet." } else { "That is a file. Reveal it in Finder to open it." });
            };
            if let Some(job) = inner.running.get(&real).filter(|job| job.generation == generation) {
                return listing_from_job(&inner, job);
            }
            let saved = folder_listing(&inner, &real).cloned();
            if let Some(saved) = saved.as_ref().filter(|saved| saved.full && saved.complete) {
                register_entries(&mut inner, &saved.entries, &class);
                let token = inner.listing_tokens.get(&real).copied().unwrap_or(0);
                return listing_result(&inner, &real, &class, saved, false, token);
            }
            // Everything still unmeasured is about to be read, so only what changes from here on matters.
            inner.changes.take_folder(&real);
            let known = saved.as_ref().map(|listing| listing.bytes).filter(|bytes| *bytes > 0).or_else(|| known_size(&inner, &real)).unwrap_or(0);
            (class, saved, known)
        };
        let folder = real.clone();
        let Some(mut preview) = tokio::task::spawn_blocking(move || preview_entries(&folder)).await.ok().flatten() else {
            return FolderResult::err("Spaera could not read that folder.");
        };
        if generation != self.shared.generation.load(Ordering::SeqCst) {
            return FolderResult::err("The scan started again. Open the folder once it finishes.");
        }
        if let Some(saved) = saved.as_ref() {
            reuse_sizes(&mut preview, &saved.entries);
        }
        let mut inner = lock(&self.shared.inner);
        if let Some(job) = inner.running.get(&real).filter(|job| job.generation == generation) {
            return listing_from_job(&inner, job);
        }
        if preview.is_empty() {
            let listing = CachedListing { path: real.clone(), bytes: 0, entries: Vec::new(), limited: false, complete: true, full: true };
            return listing_result(&inner, &real, &class, &listing, false, 0);
        }
        abandon_unrelated(&self.shared, &mut inner, &real);
        let token = next_token(&mut inner, &real);
        let cancel = Arc::new(AtomicBool::new(false));
        let job = RunningJob {
            path: real.clone(),
            token,
            generation,
            class: class.clone(),
            entries: preview,
            known,
            limited: saved.as_ref().map(|listing| listing.limited).unwrap_or(false),
            cancel: cancel.clone(),
        };
        register_entries(&mut inner, &job.entries, &class);
        let result = listing_from_job(&inner, &job);
        inner.running.insert(real.clone(), job);
        drop(inner);
        tokio::spawn(measure_folder(self.shared.clone(), real, token, generation, cancel));
        result
    }
}

/// How the folder itself is labelled, or None when Spaera never measured it or a folder above it.
fn folder_label(inner: &mut Inner, real: &str) -> Option<Label> {
    let owned = owner(inner, real)?;
    if owned.exact {
        let summary = "Files and folders inside this one, largest first.".to_string();
        return Some(Label { verdict: owned.verdict, trashable: owned.trashable, chosen: owned.chosen, summary });
    }
    let classified = classify_entry(&paths::basename(real), real, &ParentClass { verdict: owned.verdict, trashable: owned.trashable, chosen: owned.chosen });
    add_record(inner, real, classified.verdict, classified.trashable, classified.chosen);
    Some(Label { verdict: classified.verdict, trashable: classified.trashable, chosen: classified.chosen, summary: classified.summary.to_string() })
}

// A listing that differs from what the window last got needs a new token, or sizes from the older one are laid over it.
fn next_token(inner: &mut Inner, folder: &str) -> u64 {
    let token = inner.listing_tokens.get(folder).copied().unwrap_or(0) + 1;
    inner.listing_tokens.insert(folder.to_string(), token);
    token
}

struct Owner {
    verdict: Verdict,
    trashable: bool,
    chosen: bool,
    exact: bool,
}

// The nearest measured folder above the path. Walking up keeps this fast however much has been browsed.
fn owner(inner: &Inner, file_path: &str) -> Option<Owner> {
    if let Some(record) = guard::lookup_record(&inner.registry, file_path) {
        return Some(Owner { verdict: record.verdict, trashable: record.trashable, chosen: record.chosen, exact: true });
    }
    let mut best: Option<(usize, TrashRecord)> = None;
    for form in guard::path_keys(file_path) {
        let found = ancestors(&form).find_map(|ancestor| inner.registry.get(&ancestor).map(|record| (ancestor.len(), *record)));
        if let Some((depth, record)) = found {
            if best.map_or(true, |(best_depth, _)| depth > best_depth) {
                best = Some((depth, record));
            }
        }
    }
    best.map(|(_, record)| Owner { verdict: record.verdict, trashable: record.trashable, chosen: record.chosen, exact: false })
}

fn ancestors(file_path: &str) -> impl Iterator<Item = String> {
    let mut current = paths::trim_trailing_slash(file_path);
    std::iter::from_fn(move || {
        let parent = paths::dirname(&current);
        if parent == current || parent == "/" || parent == "." {
            return None;
        }
        current = parent.clone();
        Some(parent)
    })
}

fn add_record(inner: &mut Inner, file_path: &str, verdict: Verdict, trashable: bool, chosen: bool) {
    if file_path.is_empty() {
        return;
    }
    for key in guard::path_keys(file_path) {
        match inner.registry.get(&key).copied() {
            None => {
                inner.registry.insert(key, TrashRecord { verdict, trashable, chosen });
            }
            Some(existing) => {
                inner.registry.insert(
                    key,
                    TrashRecord {
                        verdict: guard::stricter_verdict(existing.verdict, verdict),
                        trashable: existing.trashable && trashable,
                        chosen: existing.chosen && chosen,
                    },
                );
            }
        }
    }
}

// Rows shown in a folder must be in the registry, or Move to Bin refuses them as unmeasured.
fn register_entries(inner: &mut Inner, entries: &[MeasuredEntry], class: &Label) {
    for entry in entries {
        let listed = to_folder_entry(inner, entry, class, entry.sized);
        add_record(inner, &listed.path, listed.verdict, listed.trashable, listed.chosen);
    }
}

fn register(inner: &mut Inner, item: &StorageItem) {
    let child_paths: HashSet<String> = item.children.iter().map(|child| paths::trim_trailing_slash(&child.path)).collect();
    if !item.path.is_empty() && !child_paths.contains(&paths::trim_trailing_slash(&item.path)) {
        add_record(inner, &item.path, item.verdict, item.trashable, false);
    }
    let screened = gathered::screened(&item.id);
    for child in &item.children {
        if screened {
            // The finder checked this exact file, so its label wins over the folder that holds it.
            for key in guard::path_keys(&child.path) {
                inner.registry.insert(key, TrashRecord { verdict: child.verdict, trashable: child.trashable, chosen: false });
            }
        } else {
            add_record(inner, &child.path, child.verdict, child.trashable, false);
        }
    }
}

fn publish_item(shared: &Shared, generation: u64, item: StorageItem) {
    {
        let mut inner = lock(&shared.inner);
        register(&mut inner, &item);
        inner.emitted.retain(|entry| entry.id != item.id);
        inner.emitted.push(item.clone());
    }
    emit(shared, generation, ScanEvent { kind: "item", item: Some(item), total: None, completed: None, message: None, limited: None });
}

fn note_size(inner: &mut Inner, file_path: &str, bytes: u64) {
    for key in guard::path_keys(file_path) {
        inner.sizes.insert(key, bytes);
    }
}

fn known_size(inner: &Inner, file_path: &str) -> Option<u64> {
    guard::path_keys(file_path).into_iter().find_map(|key| inner.sizes.get(&key).copied())
}

fn measured_size(inner: &Inner, real_path: &str) -> Option<u64> {
    if let Some(size) = known_size(inner, real_path) {
        return Some(size);
    }
    cached_listing(inner, &paths::dirname(real_path)).and_then(|listing| listing.entries.iter().find(|entry| entry.path == real_path).map(|entry| entry.bytes))
}

fn inside_measured(inner: &Inner, file_path: &str) -> bool {
    guard::path_keys(file_path).iter().any(|form| ancestors(form).any(|ancestor| inner.sizes.contains_key(&ancestor)))
}

fn remember_folder(inner: &mut Inner, listing: CachedListing) {
    for key in guard::path_keys(&listing.path) {
        inner.folders.insert(key, listing.clone());
    }
}

fn folder_listing<'a>(inner: &'a Inner, file_path: &str) -> Option<&'a CachedListing> {
    guard::path_keys(file_path).into_iter().find_map(|key| inner.folders.get(&key))
}

fn remember_listing(inner: &mut Inner, listing: CachedListing) {
    for key in guard::path_keys(&listing.path) {
        inner.listings.insert(key, listing.clone());
    }
}

fn cached_listing<'a>(inner: &'a Inner, file_path: &str) -> Option<&'a CachedListing> {
    guard::path_keys(file_path).into_iter().find_map(|key| inner.listings.get(&key))
}

fn forget(inner: &mut Inner, db: &Db, real_path: &str, bytes: u64) {
    let keys: HashSet<String> = guard::path_keys(real_path).into_iter().collect();
    inner.registry.retain(|key, _| {
        !(keys.contains(key) || key.starts_with(&format!("{real_path}/")) || keys.iter().any(|form| key.starts_with(&format!("{form}/"))))
    });
    let listing_keys: Vec<String> = inner.listings.keys().cloned().collect();
    for key in listing_keys {
        let Some(listing) = inner.listings.get(&key) else { continue };
        let listed = guard::path_keys(&listing.path);
        let related = keys.iter().any(|form| listed.iter().any(|item| item == form || item.starts_with(&format!("{form}/")) || form.starts_with(&format!("{item}/"))));
        if related {
            inner.listings.remove(&key);
        }
    }
    forget_folders(inner, db, real_path, bytes);
}

// Drops the listings of a folder that went and of what was inside it, and takes it out of the folders above.
fn forget_folders(inner: &mut Inner, db: &Db, real_path: &str, bytes: u64) {
    drop_running(inner, Some(real_path));
    let path = real_path.to_string();
    db.write(move |store| store.delete_folder(&path));
    let mut above = Vec::new();
    inner.folders.retain(|key, listing| {
        if !related(&listing.path, real_path) {
            return true;
        }
        if !listing.complete || holds(real_path, &listing.path) {
            return false;
        }
        take_out(listing, real_path, bytes);
        if *key == plain(key) {
            above.push(listing.clone());
        }
        true
    });
    for listing in above {
        next_token(inner, &listing.path);
        db.write(move |store| store.save_folder(&saved_folder(&listing)));
    }
}

fn related(a: &str, b: &str) -> bool {
    a == b || a.starts_with(&format!("{b}/")) || b.starts_with(&format!("{a}/"))
}

fn drop_running(inner: &mut Inner, prefix: Option<&str>) {
    let folders: Vec<String> = inner.running.keys().filter(|folder| prefix.map_or(true, |prefix| related(folder, prefix))).cloned().collect();
    for folder in folders {
        if let Some(job) = inner.running.remove(&folder) {
            job.cancel.store(true, Ordering::SeqCst);
        }
    }
}

// Opening a folder on another branch stops measuring the one left behind, so the disk works on what is on screen.
// What was already measured is kept, and opening that folder again measures only the rest.
fn abandon_unrelated(shared: &Shared, inner: &mut Inner, folder: &str) {
    let left: Vec<String> = inner.running.keys().filter(|path| !related(path, folder)).cloned().collect();
    for path in left {
        let Some(job) = inner.running.remove(&path) else { continue };
        job.cancel.store(true, Ordering::SeqCst);
        if folder_listing(inner, &path).is_some_and(|saved| saved.complete) {
            continue;
        }
        let listing = job.partial();
        remember_folder(inner, listing.clone());
        save(shared, &listing);
    }
}

fn reuse_sizes(preview: &mut [MeasuredEntry], saved: &[MeasuredEntry]) {
    let prior: HashMap<&str, &MeasuredEntry> = saved.iter().map(|entry| (entry.path.as_str(), entry)).collect();
    for entry in preview {
        if let Some(old) = prior.get(entry.path.as_str()) {
            if old.sized {
                entry.bytes = old.bytes;
                entry.sized = true;
                entry.detail = old.detail.clone();
            }
        }
    }
}

fn to_folder_entry(inner: &Inner, entry: &MeasuredEntry, parent: &Label, measured: bool) -> FolderEntry {
    let mut classified = classify_entry(&entry.name, &entry.path, &ParentClass { verdict: parent.verdict, trashable: parent.trashable, chosen: parent.chosen });
    if let Some(known) = guard::lookup_record(&inner.registry, &entry.path) {
        classified.verdict = known.verdict;
        classified.trashable = known.trashable;
        classified.chosen = known.chosen;
    }
    // Never offer what `trash_decision` would refuse.
    if classified.trashable && guard::may_move(&entry.path, &inner.home).is_err() {
        classified.trashable = false;
    }
    FolderEntry {
        name: entry.name.clone(),
        path: entry.path.clone(),
        bytes: entry.bytes,
        kind: entry.kind,
        verdict: classified.verdict,
        summary: classified.summary.to_string(),
        trashable: classified.trashable,
        chosen: classified.chosen,
        measured,
        // A row whose summary only repeats its folder's gets facts of its own instead.
        detail: if classified.generic { entry.detail.clone() } else { None },
    }
}

fn listing_result(inner: &Inner, real: &str, class: &Label, measured: &CachedListing, measuring: bool, token: u64) -> FolderResult {
    let mut entries: Vec<FolderEntry> = measured
        .entries
        .iter()
        .map(|entry| {
            let known = if entry.sized { None } else { known_size(inner, &entry.path) };
            let mut row = entry.clone();
            if let Some(bytes) = known {
                row.bytes = bytes;
            }
            to_folder_entry(inner, &row, class, entry.sized || known.is_some())
        })
        .collect();
    entries.sort_by(|a, b| if measuring { cmp_name(&a.name, &b.name) } else { b.bytes.cmp(&a.bytes).then_with(|| cmp_name(&a.name, &b.name)) });
    let rest = if entries.len() > SHOW_CAP { entries.split_off(SHOW_CAP) } else { Vec::new() };
    let smaller_bytes = rest.iter().map(|entry| entry.bytes).sum();
    FolderResult::ok(FolderListing {
        path: real.to_string(),
        name: {
            let name = paths::basename(real);
            if name.is_empty() { real.to_string() } else { name }
        },
        bytes: measured.bytes,
        verdict: class.verdict,
        summary: class.summary.clone(),
        trashable: class.trashable,
        entries,
        smaller_count: rest.len() as u32,
        smaller_bytes,
        limited: measured.limited,
        measuring,
        token,
    })
}

fn listing_from_job(inner: &Inner, job: &RunningJob) -> FolderResult {
    listing_result(inner, &job.path, &job.class, &job.listing(job.bytes()), true, job.token)
}

fn preview_entries(folder: &str) -> Option<Vec<MeasuredEntry>> {
    let entries = std::fs::read_dir(folder).ok()?;
    Some(
        entries
            .flatten()
            .filter_map(|entry| {
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.is_empty() {
                    return None;
                }
                let directory = entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false);
                Some(MeasuredEntry { path: paths::join(&[folder, &name]), kind: entry_kind(&name, !directory), name, bytes: 0, sized: false, detail: None })
            })
            .collect(),
    )
}

fn entry_kind(name: &str, file: bool) -> EntryKind {
    if file {
        EntryKind::File
    } else if name.to_lowercase().ends_with(".app") {
        EntryKind::App
    } else {
        EntryKind::Folder
    }
}

fn file_bytes(file_path: &str) -> u64 {
    match std::fs::symlink_metadata(file_path) {
        Ok(meta) if meta.is_dir() => 0,
        Ok(meta) => disk::on_disk(&meta),
        Err(_) => 0,
    }
}

fn job_is(inner: &Inner, folder: &str, token: u64) -> bool {
    inner.running.get(folder).is_some_and(|job| job.token == token && !job.cancel.load(Ordering::SeqCst))
}

// Rows can be sized while they wait, when a folder opened inside this one finishes first.
fn row_sized(shared: &Shared, folder: &str, token: u64, index: usize) -> bool {
    let inner = lock(&shared.inner);
    inner.running.get(folder).filter(|job| job.token == token).and_then(|job| job.entries.get(index)).map_or(true, |entry| entry.sized)
}

fn record_size(shared: &Shared, folder: &str, token: u64, index: usize, file_path: &str, bytes: u64, detail: Option<EntryDetail>) -> bool {
    let mut inner = lock(&shared.inner);
    let Some(job) = inner.running.get_mut(folder).filter(|job| job.token == token) else { return false };
    let Some(entry) = job.entries.get_mut(index).filter(|entry| entry.path == file_path) else { return false };
    entry.bytes = bytes;
    entry.sized = true;
    entry.detail = detail;
    true
}

fn folder_detail(profile: Profile) -> EntryDetail {
    EntryDetail {
        kind: folder_kind(&profile.names),
        items: Some(profile.items),
        largest: profile.largest.map(|(name, bytes)| LargestPart { name, bytes }),
        modified: profile.newest,
    }
}

fn file_detail(name: &str, profile: Profile) -> EntryDetail {
    EntryDetail { kind: file_kind(name), items: None, largest: None, modified: profile.newest }
}

async fn measure_folder(shared: Arc<Shared>, folder: String, token: u64, generation: u64, cancel: Arc<AtomicBool>) {
    let targets: Vec<(usize, String, String, EntryKind, bool)> = {
        let inner = lock(&shared.inner);
        let Some(job) = inner.running.get(&folder).filter(|job| job.token == token) else { return };
        let parent = ParentClass { verdict: job.class.verdict, trashable: job.class.trashable, chosen: job.class.chosen };
        job.entries
            .iter()
            .enumerate()
            .filter(|(_, entry)| !entry.sized)
            .map(|(index, entry)| {
                let generic = classify_entry(&entry.name, &entry.path, &parent).generic;
                (index, entry.path.clone(), entry.name.clone(), entry.kind, generic)
            })
            .collect()
    };
    let total = targets.len() as u32;
    let batch = Arc::new(Mutex::new(Vec::<SizeUpdate>::new()));
    let done = Arc::new(AtomicU32::new(0));
    let finished = Arc::new(AtomicBool::new(false));
    let ticker = tokio::spawn(tick(shared.clone(), folder.clone(), token, total, batch.clone(), done.clone(), finished.clone()));
    let walker = shared.clone();
    let walked = folder.clone();
    let denied = tokio::task::spawn_blocking(move || {
        let stop = || cancel.load(Ordering::Relaxed) || generation != walker.generation.load(Ordering::SeqCst);
        let walk = Walk::new(&stop, None);
        browse_pool().install(|| {
            targets.par_iter().for_each(|(index, file_path, name, kind, generic)| {
                if walk.halted() || row_sized(&walker, &walked, token, *index) {
                    return;
                }
                let (bytes, detail) = if *kind == EntryKind::File {
                    (file_bytes(file_path), file_detail(name, walk.profile(Path::new(file_path))))
                } else {
                    let profile = walk.profile(Path::new(file_path));
                    (profile.total, folder_detail(profile))
                };
                if walk.halted() || !record_size(&walker, &walked, token, *index, file_path, bytes, Some(detail.clone())) {
                    return;
                }
                lock(&batch).push(SizeUpdate { path: file_path.clone(), bytes, detail: generic.then_some(detail) });
                done.fetch_add(1, Ordering::Relaxed);
            });
        });
        walk.denied()
    })
    .await
    .unwrap_or(false);
    finished.store(true, Ordering::SeqCst);
    let _ = ticker.await;
    finish_folder(&shared, &folder, token, generation, denied);
}

// Sends the sizes gathered since the last tick, keeps the activity list current, and saves progress now and then.
async fn tick(shared: Arc<Shared>, folder: String, token: u64, total: u32, batch: Arc<Mutex<Vec<SizeUpdate>>>, done: Arc<AtomicU32>, finished: Arc<AtomicBool>) {
    let busy: Busy = shared.activity.begin("folder", Some(paths::basename(&folder)));
    let mut saved_at = Instant::now();
    let mut saved_done = 0;
    loop {
        let last = finished.load(Ordering::SeqCst);
        if !flush_sizes(&shared, &folder, token, &batch) {
            return;
        }
        let measured = done.load(Ordering::Relaxed);
        busy.progress(None, measured, total);
        if last {
            return;
        }
        if measured != saved_done && saved_at.elapsed() >= SAVE_EVERY {
            save_partial(&shared, &folder, token);
            saved_at = Instant::now();
            saved_done = measured;
        }
        tokio::time::sleep(FLUSH_EVERY).await;
    }
}

fn flush_sizes(shared: &Shared, folder: &str, token: u64, batch: &Mutex<Vec<SizeUpdate>>) -> bool {
    let sizes = std::mem::take(&mut *lock(batch));
    let update = {
        let inner = lock(&shared.inner);
        let Some(job) = inner.running.get(folder).filter(|job| job.token == token) else { return false };
        if sizes.is_empty() {
            return true;
        }
        FolderUpdate {
            path: folder.to_string(),
            token,
            bytes: job.bytes(),
            sizes,
            entries: None,
            smaller_count: 0,
            smaller_bytes: 0,
            measuring: true,
            limited: job.limited,
        }
    };
    emit_folder(shared, update);
    true
}

fn save_partial(shared: &Shared, folder: &str, token: u64) {
    let listing = {
        let mut inner = lock(&shared.inner);
        let Some(job) = inner.running.get(folder).filter(|job| job.token == token) else { return };
        if folder_listing(&inner, folder).is_some_and(|saved| saved.complete) {
            return;
        }
        let listing = job.partial();
        remember_folder(&mut inner, listing.clone());
        listing
    };
    save(shared, &listing);
}

fn finish_folder(shared: &Shared, folder: &str, token: u64, generation: u64, denied: bool) {
    let mut inner = lock(&shared.inner);
    if generation != shared.generation.load(Ordering::SeqCst) || !job_is(&inner, folder, token) {
        return;
    }
    let Some(mut job) = inner.running.remove(folder) else { return };
    if denied {
        job.limited = true;
    }
    let mut unresolved = false;
    for entry in &mut job.entries {
        if entry.sized {
            continue;
        }
        match known_size(&inner, &entry.path) {
            Some(bytes) => {
                entry.bytes = bytes;
                entry.sized = true;
            }
            None => unresolved = true,
        }
    }
    job.known = 0;
    let bytes = job.bytes();
    job.entries.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| cmp_name(&a.name, &b.name)));
    let listing = CachedListing { path: job.path.clone(), bytes, entries: job.entries, limited: job.limited, complete: !unresolved, full: true };
    remember_folder(&mut inner, listing.clone());
    for entry in listing.entries.iter().filter(|entry| entry.sized) {
        note_size(&mut inner, &entry.path, entry.bytes);
    }
    let result = listing_result(&inner, folder, &job.class, &listing, false, token);
    if let Some(shown) = result.listing.as_ref() {
        for entry in &shown.entries {
            add_record(&mut inner, &entry.path, entry.verdict, entry.trashable, entry.chosen);
        }
    }
    drop(inner);
    save(shared, &listing);
    if listing.complete {
        bubble(shared, folder, bytes);
    }
    if let Some(shown) = result.listing {
        emit_folder(
            shared,
            FolderUpdate {
                path: folder.to_string(),
                token,
                bytes,
                sizes: Vec::new(),
                entries: Some(shown.entries),
                smaller_count: shown.smaller_count,
                smaller_bytes: shown.smaller_bytes,
                measuring: false,
                limited: shown.limited,
            },
        );
    }
}

// A finished folder passes its size to the folder above, whether that one is measuring or saved.
fn bubble(shared: &Shared, child_path: &str, bytes: u64) {
    let parent_path = paths::dirname(child_path);
    let mut inner = lock(&shared.inner);
    note_size(&mut inner, child_path, bytes);
    if parent_path.is_empty() || parent_path == child_path {
        return;
    }
    let generation = shared.generation.load(Ordering::SeqCst);
    if let Some(parent) = inner.running.get_mut(&parent_path) {
        if parent.generation != generation {
            return;
        }
        let Some(entry) = parent.entries.iter_mut().find(|entry| entry.path == child_path) else { return };
        entry.bytes = bytes;
        entry.sized = true;
        let update = FolderUpdate {
            path: parent.path.clone(),
            token: parent.token,
            bytes: parent.bytes(),
            sizes: vec![SizeUpdate { path: child_path.to_string(), bytes, detail: None }],
            entries: None,
            smaller_count: 0,
            smaller_bytes: 0,
            measuring: true,
            limited: parent.limited,
        };
        drop(inner);
        emit_folder(shared, update);
        return;
    }
    let Some(saved_path) = folder_listing(&inner, &parent_path).map(|listing| listing.path.clone()) else { return };
    if paths::resolve(&saved_path) != paths::resolve(&parent_path) {
        return;
    }
    let key = guard::path_keys(&saved_path).into_iter().find(|key| inner.folders.contains_key(key));
    let Some(key) = key else { return };
    let Some(mut saved) = inner.folders.remove(&key) else { return };
    let Some(row) = saved.entries.iter_mut().find(|entry| entry.path == child_path) else {
        inner.folders.insert(key, saved);
        return;
    };
    row.bytes = bytes;
    row.sized = true;
    if saved.entries.iter().all(|entry| entry.sized) {
        saved.complete = true;
    }
    let token = inner.listing_tokens.get(&parent_path).copied().unwrap_or(0);
    let update = FolderUpdate {
        path: parent_path,
        token,
        bytes: saved.bytes,
        sizes: vec![SizeUpdate { path: child_path.to_string(), bytes, detail: None }],
        entries: None,
        smaller_count: 0,
        smaller_bytes: 0,
        measuring: false,
        limited: saved.limited,
    };
    remember_folder(&mut inner, saved.clone());
    drop(inner);
    emit_folder(shared, update);
    save(shared, &saved);
}

fn save(shared: &Shared, listing: &CachedListing) {
    let folder = saved_folder(listing);
    shared.db.write(move |store| store.save_folder(&folder));
}

fn saved_folder(listing: &CachedListing) -> SavedFolder {
    SavedFolder {
        path: listing.path.clone(),
        bytes: listing.bytes,
        limited: listing.limited,
        complete: listing.complete,
        entries: listing
            .entries
            .iter()
            .map(|entry| SavedFolderEntry {
                name: entry.name.clone(),
                path: entry.path.clone(),
                bytes: entry.bytes,
                kind: entry.kind,
                sized: entry.sized,
                detail: entry.detail.clone(),
            })
            .collect(),
    }
}

fn emit(shared: &Shared, generation: u64, event: ScanEvent) {
    if generation != shared.generation.load(Ordering::SeqCst) {
        return;
    }
    if let Some(window) = shared.app.get_webview_window("main") {
        let _ = window.emit("scan:event", &event);
    }
}

fn emit_folder(shared: &Shared, update: FolderUpdate) {
    if let Some(window) = shared.app.get_webview_window("main") {
        let _ = window.emit("folder:update", &update);
    }
}

fn status(message: String, completed: u32, total: u32) -> ScanEvent {
    ScanEvent { kind: "status", message: Some(message), completed: Some(completed), total: Some(total), item: None, limited: None }
}

fn real_path(file_path: &str) -> Option<String> {
    std::fs::canonicalize(file_path).ok().map(|path| path.to_string_lossy().to_string())
}

fn expand_tilde(file_path: &str, home: &str) -> String {
    if file_path == "~" {
        home.to_string()
    } else if let Some(rest) = file_path.strip_prefix("~/") {
        format!("{home}/{rest}")
    } else {
        file_path.to_string()
    }
}

// One Finder request for the whole batch, which also says where each thing landed. If it fails part way, each path
// is tried again on its own, and a path that is already gone counts as moved.
fn move_to_bin(reals: &[String]) -> Vec<(bool, Option<String>)> {
    if reals.is_empty() {
        return Vec::new();
    }
    if let Ok(places) = bin::move_with_finder(reals) {
        return places.into_iter().map(|place| (true, place)).collect();
    }
    reals
        .iter()
        .map(|real| {
            if std::fs::symlink_metadata(real).is_err() {
                return (true, None);
            }
            match bin::move_with_finder(std::slice::from_ref(real)) {
                Ok(places) => (true, places.into_iter().next().flatten()),
                Err(()) => (trash::delete(real).is_ok() || std::fs::symlink_metadata(real).is_err(), None),
            }
        })
        .collect()
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poison| poison.into_inner())
}

async fn pool<T, F, Fut>(items: Vec<T>, limit: usize, f: F)
where
    T: Send + 'static,
    F: Fn(T) -> Fut + Send + Sync + 'static,
    Fut: std::future::Future<Output = ()> + Send + 'static,
{
    if items.is_empty() {
        return;
    }
    let f = Arc::new(f);
    let limit = limit.max(1).min(items.len());
    let semaphore = Arc::new(tokio::sync::Semaphore::new(limit));
    let mut tasks = Vec::new();
    for item in items {
        let f = f.clone();
        let semaphore = semaphore.clone();
        tasks.push(tokio::spawn(async move {
            let Ok(_permit) = semaphore.acquire_owned().await else { return };
            f(item).await;
        }));
    }
    for task in tasks {
        let _ = task.await;
    }
}

async fn measure_root(shared: Arc<Shared>, spec: RootSpec, generation: u64, threads: &'static rayon::ThreadPool) -> Option<StorageItem> {
    let deadline = Instant::now() + Duration::from_millis(spec.timeout_ms);
    let walker = shared.clone();
    let root = spec.path.clone();
    let expand = spec.expand;
    let (total, dirs, limited, timed_out) = tokio::task::spawn_blocking(move || {
        let stop = || generation != walker.generation.load(Ordering::SeqCst);
        let walk = Walk::new(&stop, Some(deadline));
        let (total, dirs) = threads.install(|| {
            if expand {
                let tree = walk.tree(Path::new(&root));
                (tree.total, tree.dirs)
            } else {
                (walk.size(Path::new(&root)), Vec::new())
            }
        });
        (total, dirs, walk.denied(), walk.timed_out())
    })
    .await
    .ok()?;
    if generation != shared.generation.load(Ordering::SeqCst) {
        return None;
    }
    let file_children = if spec.expand && FILE_ROOTS.contains(&spec.id.as_str()) { top_level_files(&spec.path).await } else { Vec::new() };
    if generation != shared.generation.load(Ordering::SeqCst) {
        return None;
    }
    if spec.expand && !timed_out {
        let dirs: HashMap<String, u64> = dirs.iter().cloned().collect();
        let parts = RootParts { loose: total.saturating_sub(dirs.values().sum()), dirs };
        keep_parts(&shared, &spec.path, parts);
    }
    Some(root_item(&shared, spec, total, dirs, file_children, limited, timed_out))
}

fn keep_parts(shared: &Shared, path: &str, parts: RootParts) {
    lock(&shared.inner).parts.insert(path.to_string(), parts.clone());
    let path = path.to_string();
    shared.db.write(move |store| store.save_parts(&path, &parts));
}

/// Words a measured place as its shelf row, with its biggest parts.
fn root_item(shared: &Shared, spec: RootSpec, total: u64, dirs: Vec<(String, u64)>, file_children: Vec<MeasuredEntry>, limited: bool, timed_out: bool) -> StorageItem {
    let mut merged: HashMap<String, MeasuredEntry> = HashMap::new();
    for (dir_path, bytes) in dirs {
        let name = paths::basename(&dir_path);
        if name.is_empty() || bytes < 1 {
            continue;
        }
        let kind = entry_kind(&name, false);
        merged.insert(paths::resolve(&dir_path), MeasuredEntry { name, path: dir_path, bytes, kind, sized: true, detail: None });
    }
    for file in file_children {
        merged.insert(paths::resolve(&file.path), file);
    }
    let mut entries: Vec<MeasuredEntry> = merged.into_values().collect();
    entries.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| cmp_name(&a.name, &b.name)));
    {
        let mut inner = lock(&shared.inner);
        if spec.expand {
            remember_listing(
                &mut inner,
                CachedListing { path: spec.path.clone(), bytes: total, entries: entries.clone(), limited: limited || timed_out, complete: true, full: false },
            );
        }
        note_size(&mut inner, &spec.path, total);
        for entry in &entries {
            note_size(&mut inner, &entry.path, entry.bytes);
        }
    }
    let parent = ParentClass { verdict: spec.verdict, trashable: spec.trashable, chosen: false };
    let children = entries.iter().filter(|entry| entry.bytes >= 1_000_000).take(PREVIEW_CHILDREN).map(|entry| child_of(&spec, entry, &parent)).collect();
    let mut detail = spec.detail.clone();
    if timed_out {
        detail.push_str(" Spaera stopped measuring this folder so the rest of the scan could finish. The size may be low.");
    } else if limited {
        detail.push_str(" macOS hid some files here, so this size may be low.");
    }
    StorageItem {
        id: spec.id,
        title: spec.title,
        path: spec.path,
        bytes: total,
        verdict: spec.verdict,
        group: spec.group,
        summary: spec.summary,
        detail,
        children,
        trashable: spec.trashable,
        lift_from_parent: spec.lift_from_parent,
        shadow: false,
        complete: !timed_out,
        limited,
    }
}

fn child_of(spec: &RootSpec, entry: &MeasuredEntry, parent: &ParentClass) -> StorageChild {
    let classified = classify_entry(&entry.name, &entry.path, parent);
    let described = describe_child(&spec.id, &entry.name);
    let trashable = spec.child_trash.map(|check| check(&entry.name)).unwrap_or(classified.trashable) && guard::may_move(&entry.path, &paths::home_dir()).is_ok();
    StorageChild {
        name: entry.name.clone(),
        path: entry.path.clone(),
        bytes: entry.bytes,
        kind: Some(entry.kind),
        verdict: classified.verdict,
        summary: if classified.verdict == spec.verdict { described } else { classified.summary.to_string() },
        trashable,
    }
}

async fn top_level_files(dir: &str) -> Vec<MeasuredEntry> {
    let dir = dir.to_string();
    tokio::task::spawn_blocking(move || {
        let Ok(entries) = std::fs::read_dir(&dir) else { return Vec::new() };
        let files: Vec<std::fs::DirEntry> = entries.flatten().filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file())).take(401).collect();
        if files.len() > 400 {
            return Vec::new();
        }
        files
            .into_iter()
            .filter_map(|entry| {
                let meta = entry.metadata().ok()?;
                let bytes = disk::on_disk(&meta);
                if !meta.is_file() || bytes < 1_000_000 {
                    return None;
                }
                let name = entry.file_name().to_string_lossy().into_owned();
                Some(MeasuredEntry { path: paths::join(&[&dir, &name]), name, bytes, kind: EntryKind::File, sized: true, detail: None })
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

/// Dependency and build folders inside projects, from one walk of the home folder, as two rows:
/// dependencies (optional) and build output (safe to delete).
async fn find_projects(shared: Arc<Shared>, generation: u64) -> Vec<StorageItem> {
    let home = lock(&shared.inner).home.clone();
    let Ok(found) = tokio::task::spawn_blocking(move || gathered::project_folders(&home)).await else { return Vec::new() };
    if generation != shared.generation.load(Ordering::SeqCst) {
        return Vec::new();
    }
    let (dependencies, builds): (Vec<Found>, Vec<Found>) = found.into_iter().partition(|entry| entry.verdict == Verdict::Optional);
    let rows = [
        Gather {
            id: "node-modules",
            title: "Project dependencies",
            group: "Developer",
            verdict: Verdict::Optional,
            summary: "node_modules folders and Python virtual environments inside your projects. The projects stay.",
            detail: "These are installed dependencies, not your source. Move one project's folder to the Bin if you are not working on it. The next install downloads it again. The space is already inside the folder that holds the project.",
            find: |_| Vec::new(),
            min_bytes: 1_000_000,
            screened: false,
        },
        Gather {
            id: "project-builds",
            title: "Project build files",
            group: "Developer",
            verdict: Verdict::Clear,
            summary: "Build output and caches inside your projects: Rust target, .next, .turbo and others.",
            detail: "Build tools write these and make them again on the next build, which takes longer once. Your source stays. The space is already inside the folder that holds the project.",
            find: |_| Vec::new(),
            min_bytes: 1_000_000,
            screened: false,
        },
    ];
    let mut items = Vec::new();
    for (gather, found) in rows.iter().zip([dependencies, builds]) {
        if let Some(item) = gathered_item(shared.clone(), generation, gather, found).await {
            items.push(item);
        }
    }
    items
}

async fn find_gathered(shared: Arc<Shared>, generation: u64, gather: &Gather) -> Option<StorageItem> {
    let home = lock(&shared.inner).home.clone();
    let find = gather.find;
    let found = tokio::task::spawn_blocking(move || find(&home)).await.ok()?;
    gathered_item(shared, generation, gather, found).await
}

const GATHERED_MEASURED: usize = 160;
const GATHERED_SHOWN: usize = 80;

/// Measures what a finder offered and words it as one row whose children are the folders and files themselves.
async fn gathered_item(shared: Arc<Shared>, generation: u64, gather: &Gather, found: Vec<Found>) -> Option<StorageItem> {
    if found.is_empty() || generation != shared.generation.load(Ordering::SeqCst) {
        return None;
    }
    let min_bytes = gather.min_bytes;
    let children = Arc::new(Mutex::new(Vec::new()));
    pool(found.into_iter().take(GATHERED_MEASURED).collect(), 4, {
        let shared = shared.clone();
        let children = children.clone();
        move |entry: Found| {
            let shared = shared.clone();
            let children = children.clone();
            async move {
                if generation != shared.generation.load(Ordering::SeqCst) {
                    return;
                }
                let file = tokio::fs::symlink_metadata(&entry.path).await.is_ok_and(|meta| meta.is_file());
                let bytes = directory_bytes(shared.clone(), &entry.path, generation).await;
                if bytes < min_bytes {
                    return;
                }
                lock(&children).push(StorageChild {
                    name: entry.name,
                    path: entry.path,
                    bytes,
                    kind: Some(if file { EntryKind::File } else { EntryKind::Folder }),
                    verdict: entry.verdict,
                    summary: entry.summary,
                    trashable: entry.trashable,
                });
            }
        }
    })
    .await;
    let mut children = lock(&children).clone();
    if children.is_empty() || generation != shared.generation.load(Ordering::SeqCst) {
        return None;
    }
    children.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| cmp_name(&a.name, &b.name)));
    children.truncate(GATHERED_SHOWN);
    let bytes = children.iter().map(|child| child.bytes).sum();
    Some(StorageItem {
        id: gather.id.to_string(),
        title: gather.title.to_string(),
        path: String::new(),
        bytes,
        verdict: gather.verdict,
        group: gather.group.to_string(),
        summary: gather.summary.to_string(),
        detail: gather.detail.to_string(),
        children,
        trashable: false,
        lift_from_parent: true,
        shadow: false,
        complete: true,
        limited: false,
    })
}

async fn find_leftovers(shared: Arc<Shared>, generation: u64) -> Option<StorageItem> {
    let home = lock(&shared.inner).home.clone();
    let found = tokio::task::spawn_blocking(move || {
        let installed = leftovers::installed_ids(&home);
        leftovers::find(&home, &installed)
    })
    .await
    .ok()?;
    if found.is_empty() || generation != shared.generation.load(Ordering::SeqCst) {
        return None;
    }
    let children = Arc::new(Mutex::new(Vec::new()));
    pool(found.into_iter().take(120).collect(), 3, {
        let shared = shared.clone();
        let children = children.clone();
        move |leftover: leftovers::Leftover| {
            let shared = shared.clone();
            let children = children.clone();
            async move {
                if generation != shared.generation.load(Ordering::SeqCst) {
                    return;
                }
                let bytes = directory_bytes(shared.clone(), &leftover.path, generation).await;
                if bytes < 1_000_000 {
                    return;
                }
                lock(&children).push(StorageChild {
                    name: leftover.name,
                    path: leftover.path,
                    bytes,
                    kind: Some(EntryKind::Folder),
                    verdict: Verdict::Optional,
                    summary: format!("{} for {}. No app on this Mac goes by that name.", leftover.place, leftover.id),
                    trashable: true,
                });
            }
        }
    })
    .await;
    let mut children = lock(&children).clone();
    if children.is_empty() {
        return None;
    }
    children.sort_by(|a, b| b.bytes.cmp(&a.bytes));
    children.truncate(60);
    let bytes = children.iter().map(|child| child.bytes).sum();
    Some(StorageItem {
        id: "app-leftovers".to_string(),
        title: "Leftovers from removed apps".to_string(),
        path: String::new(),
        bytes,
        verdict: Verdict::Optional,
        group: "Apps".to_string(),
        summary: "Library folders named after apps that are no longer on this Mac.".to_string(),
        detail: "Apps leave data, caches and saved windows behind when you drag them to the Bin. Spaera found no installed app, and no other app from the same maker, that uses these names. If you still use the app from somewhere Spotlight cannot see, keep its folder. Everything goes to the Bin, so you can put it back.".to_string(),
        children,
        trashable: false,
        lift_from_parent: true,
        shadow: false,
        complete: true,
        limited: false,
    })
}

async fn find_large_files(shared: Arc<Shared>, generation: u64) -> Vec<StorageItem> {
    let home = lock(&shared.inner).home.clone();
    let shared_find = shared.clone();
    let query = format!("kMDItemFSSize >= {LARGE_FILE_BYTES}");
    let found = tokio::task::spawn_blocking(move || {
        exec::run_command("mdfind", &["-onlyin".to_string(), home, query], Duration::from_secs(15), &shared_find.processes, || {
            generation == shared_find.generation.load(Ordering::SeqCst)
        })
    })
    .await
    .ok();
    let Some(found) = found else { return Vec::new() };
    let paths: Vec<String> = found.stdout.lines().map(str::trim).filter(|line| !line.is_empty()).take(80).map(str::to_string).collect();
    let files = Arc::new(Mutex::new(Vec::new()));
    let budget = Arc::new(AtomicU64::new(8));
    pool(paths, 6, {
        let shared = shared.clone();
        let files = files.clone();
        let budget = budget.clone();
        move |file_path: String| {
            let shared = shared.clone();
            let files = files.clone();
            let budget = budget.clone();
            async move {
                if generation != shared.generation.load(Ordering::SeqCst) || lock(&files).len() >= 40 {
                    return;
                }
                let Ok(meta) = tokio::fs::symlink_metadata(&file_path).await else { return };
                if meta.file_type().is_symlink() {
                    return;
                }
                let bytes = if meta.is_file() {
                    disk::on_disk(&meta)
                } else if meta.is_dir() {
                    let known = known_size(&lock(&shared.inner), &file_path);
                    if let Some(known) = known {
                        known
                    } else if inside_measured(&lock(&shared.inner), &file_path) {
                        return;
                    } else {
                        let claimed = budget.fetch_update(Ordering::SeqCst, Ordering::SeqCst, |left| left.checked_sub(1)).is_ok();
                        if !claimed {
                            return;
                        }
                        directory_bytes(shared.clone(), &file_path, generation).await
                    }
                } else {
                    return;
                };
                if bytes < LARGE_FILE_BYTES {
                    return;
                }
                let classified = classify_large_file(&file_path);
                let movable = guard::may_move(&file_path, &paths::home_dir()).is_ok();
                lock(&files).push(StorageItem {
                    id: format!("large:{file_path}"),
                    title: paths::basename(&file_path),
                    path: file_path,
                    bytes,
                    verdict: classified.verdict,
                    group: "Large files".to_string(),
                    summary: classified.summary,
                    detail: classified.detail,
                    children: Vec::new(),
                    trashable: classified.trashable && movable,
                    lift_from_parent: false,
                    shadow: true,
                    complete: true,
                    limited: false,
                });
            }
        }
    })
    .await;
    let mut files = lock(&files).clone();
    files.sort_by(|a, b| b.bytes.cmp(&a.bytes));
    files.truncate(40);
    files
}

async fn directory_bytes(shared: Arc<Shared>, folder: &str, generation: u64) -> u64 {
    if let Some(known) = known_size(&lock(&shared.inner), folder) {
        return known;
    }
    let walker = shared.clone();
    let root = folder.to_string();
    let total = tokio::task::spawn_blocking(move || {
        let stop = || generation != walker.generation.load(Ordering::SeqCst);
        let walk = Walk::new(&stop, Some(Instant::now() + Duration::from_secs(12)));
        scan_pool().install(|| walk.size(Path::new(&root)))
    })
    .await
    .unwrap_or(0);
    if total > 0 {
        note_size(&mut lock(&shared.inner), folder, total);
    }
    total
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_trash_failure_is_quiet_only_on_cancel() {
        assert_eq!(empty_trash_failure(Some(-128)).error, None);
        assert!(empty_trash_failure(Some(-1743)).error.unwrap().contains("Automation"));
        assert!(empty_trash_failure(None).error.is_some());
    }
}
