//! Keeps what the window shows in step with the disk between scans. macOS says which folders changed (`watch.rs`) and
//! `Changes` keeps what that makes stale. The open folder is measured again when the window asks (`refresh_folder`);
//! shelf rows are measured again one at a time in the background (`keep_shelves_current`).
//!
//! Staying light matters more than being instant. Nothing is watched or measured while the window is hidden, shelf rows
//! wait until Spaera is in front, only the part of a place that changed is measured, and it all runs on `quiet_pool`.

use std::collections::HashSet;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};

use super::*;
use crate::catalog::static_roots;
use crate::changes::{holds, plain, touches, Change, Index, Stale};
use crate::model::FolderRefresh;
use crate::watch::Watcher;

const LOOK_EVERY: Duration = Duration::from_secs(1);
// Behind other apps only the open folder is kept current, and this only notices the window being hidden.
const LOOK_BEHIND: Duration = Duration::from_secs(10);
const LOOK_HIDDEN: Duration = Duration::from_secs(60);
// Finder reports a move a moment after it is done, so rows are not measured while one is still settling.
const SETTLE: Duration = Duration::from_secs(3);
const MEASURE_FOR: Duration = Duration::from_secs(60);
// Rows that only list what nobody has touched for a while. Something used again leaves them.
const UNTOUCHED: &[&str] = &["unfinished-downloads", "agent-chats"];
const DAY: Duration = Duration::from_secs(24 * 60 * 60);

/// Whether anyone can see the window, and which folder it shows.
#[derive(Default)]
pub(super) struct Sight {
    front: AtomicBool,
    visible: AtomicBool,
    /// Counts the folders opened, so work for one that was left stops.
    pub(super) opened: AtomicU64,
    changed: tokio::sync::Notify,
}

/// Marks a move to or from the Bin under way. Nothing measured meanwhile is shown, because it may count the thing twice.
pub struct Moving(Arc<Shared>);

impl Moving {
    pub(super) fn begin(shared: &Arc<Shared>) -> Self {
        let mut inner = lock(&shared.inner);
        inner.moving += 1;
        inner.moves += 1;
        drop(inner);
        Self(shared.clone())
    }
}

impl Drop for Moving {
    fn drop(&mut self) {
        let mut inner = lock(&self.0.inner);
        inner.moving -= 1;
        inner.moves += 1;
        inner.moved_at = Some(Instant::now());
        inner.changes.hurry();
    }
}

#[derive(Clone)]
enum Part {
    Path(String),
    Inside(String),
}

fn part_of(root: &str, changed: &str) -> String {
    let name = changed.strip_prefix(root).and_then(|rest| rest.strip_prefix('/')).and_then(|rest| rest.split('/').next());
    name.filter(|name| !name.is_empty()).map_or_else(|| root.to_string(), |name| format!("{root}/{name}"))
}

enum Fresh {
    Row(StorageItem),
    Gone,
    Unknown,
}

impl Scanner {
    /// Follows the disk for as long as Spaera runs.
    pub fn follow(&self) {
        let home = lock(&self.shared.inner).home.clone();
        // Spaera's own saves would otherwise look like changes, and each refresh would cause the next.
        let own: Vec<String> = ["Application Support/Stow", "WebKit/com.webtkdev.stow", "Caches/com.webtkdev.stow", "HTTPStorages/com.webtkdev.stow", "Saved Application State/com.webtkdev.stow.savedState"]
            .iter()
            .map(|folder| paths::join(&[&home, "Library", folder]))
            .collect();
        let mut above: HashSet<String> = static_roots(&home).iter().map(|spec| paths::dirname(&spec.path)).collect();
        above.insert(paths::join(&[&home, "Library/Developer/Xcode"]));
        let scanner = self.clone();
        let watcher = Watcher::new("/", move |changes| {
            let changes: Vec<Change> = changes
                .into_iter()
                .map(|change| Change { path: plain(&change.path), deep: change.deep })
                .filter(|change| !own.iter().any(|folder| holds(folder, &change.path)))
                .collect();
            scanner.note_changes(&changes, &above);
        });
        self.note_missing();
        // The window may have come to the front before anything listened for it.
        if self.shared.app.get_webview_window("main").is_some_and(|window| window.is_focused().unwrap_or(false)) {
            self.in_front(true);
        }
        tauri::async_runtime::spawn(keep_shelves_current(self.shared.clone(), watcher));
    }

    /// The window now shows this folder. Claude opens folders too, which must not take the window's place.
    pub fn viewed(&self, result: FolderResult) -> FolderResult {
        if let Some(listing) = &result.listing {
            let folder = Some(plain(&listing.path));
            let mut inner = lock(&self.shared.inner);
            if inner.viewing != folder {
                inner.viewing = folder;
                self.shared.sight.opened.fetch_add(1, Ordering::SeqCst);
            }
        }
        result
    }

    /// The window came to the front, or went behind another app or out of sight.
    pub fn in_front(&self, front: bool) {
        self.shared.sight.front.store(front, Ordering::SeqCst);
        self.shared.sight.changed.notify_one();
    }

    // Things deleted while Spaera was closed leave the shelves now. Sizes that changed wait for the next scan or change.
    fn note_missing(&self) {
        let mut guard = lock(&self.shared.inner);
        let inner = &mut *guard;
        for item in &inner.emitted {
            let parts = item.children.iter().filter(|_| item.path.is_empty()).map(|child| (child.path.as_str(), Some(child.path.as_str())));
            let whole = (!item.path.is_empty()).then_some((item.path.as_str(), None));
            for (path, part) in parts.chain(whole) {
                if went_or_grew(path, false) {
                    inner.changes.note_item(&item.id, part);
                }
            }
        }
    }

    /// The person did something that frees space, such as a developer tool's cleanup, so its rows are measured next.
    pub fn hurry(&self) {
        lock(&self.shared.inner).changes.hurry();
    }

    /// Hold this while something other than `trash_many` moves things, such as a worktree removal.
    pub fn moving(&self) -> Moving {
        Moving::begin(&self.shared)
    }

    fn note_changes(&self, changes: &[Change], above_roots: &HashSet<String>) {
        if changes.is_empty() {
            return;
        }
        let viewing = {
            let mut guard = lock(&self.shared.inner);
            let inner = &mut *guard;
            let rows = Index::new(inner.emitted.iter().flat_map(|item| {
                let parts = item.children.iter().filter(|_| item.path.is_empty()).map(|child| (plain(&child.path), (item.id.clone(), Part::Path(child.path.clone()))));
                let whole = (!item.path.is_empty()).then(|| (plain(&item.path), (item.id.clone(), Part::Inside(plain(&item.path)))));
                parts.chain(whole).collect::<Vec<_>>()
            }));
            for change in changes {
                let folders = &inner.folders;
                inner.changes.note_folders(change, |path| folders.contains_key(path), || folders.keys().map(|path| plain(path)).collect());
                for (id, part) in rows.reached(change, went_or_grew) {
                    // For a place of its own, the part is the folder directly inside it that changed, or the place itself.
                    let part = match part {
                        Part::Path(path) => path,
                        Part::Inside(root) => part_of(&root, &change.path),
                    };
                    inner.changes.note_item(&id, Some(&part));
                }
                inner.roots_changed |= above_roots.contains(&change.path);
            }
            inner.viewing.clone().filter(|folder| changes.iter().any(|change| touches(change, folder)))
        };
        if let (Some(folder), Some(window)) = (viewing, self.shared.app.get_webview_window("main")) {
            let _ = window.emit("folder:changed", &folder);
        }
    }

    /// The open folder as it is now. Only what changed since it was measured is measured again, so this is cheap to ask.
    pub async fn refresh_folder(&self, file_path: &str) -> FolderRefresh {
        if !guard::valid_path(file_path) {
            return FolderRefresh::later();
        }
        self.hydrated().await;
        let probe = file_path.to_string();
        let found = tokio::task::spawn_blocking(move || real_path(&probe).filter(|real| Path::new(real).is_dir())).await;
        let Ok(found) = found else { return FolderRefresh::later() };
        let Some(real) = found else { return FolderRefresh::gone() };
        let generation = self.shared.generation.load(Ordering::SeqCst);
        let (saved, stale, moves) = {
            let mut inner = lock(&self.shared.inner);
            // Reading a folder part way through a move would count what moved twice.
            if inner.moving > 0 {
                return FolderRefresh::later();
            }
            let Some(class) = folder_label(&mut inner, &real) else { return FolderRefresh::later() };
            if let Some(job) = inner.running.get(&real).filter(|job| job.generation == generation) {
                return FolderRefresh::from(listing_from_job(&inner, job));
            }
            let saved = folder_listing(&inner, &real).filter(|saved| saved.full && saved.complete).cloned();
            let stale = if saved.is_some() { inner.changes.take_folder(&real) } else { None };
            if let (Some(saved), None) = (&saved, &stale) {
                let token = inner.listing_tokens.get(&real).copied().unwrap_or(0);
                return FolderRefresh::from(listing_result(&inner, &real, &class, saved, false, token));
            }
            (saved, stale.unwrap_or_default(), inner.moves)
        };
        // Nothing finished to compare with, so it is measured like a folder opened for the first time.
        let Some(saved) = saved else { return FolderRefresh::from(self.open_folder(&real).await) };

        let shared = self.shared.clone();
        let opened = self.shared.sight.opened.load(Ordering::SeqCst);
        let folder = real.clone();
        let wanted = stale.clone();
        let measured = tokio::task::spawn_blocking(move || {
            let sight = &shared.sight;
            let halt = || generation != shared.generation.load(Ordering::Relaxed) || opened != sight.opened.load(Ordering::Relaxed) || !sight.visible.load(Ordering::Relaxed);
            measure_again(&folder, &saved, &wanted, &halt)
        })
        .await
        .ok()
        .flatten();

        let mut inner = lock(&self.shared.inner);
        let current = generation == self.shared.generation.load(Ordering::SeqCst) && moves == inner.moves;
        let (Some(listing), true) = (measured, current) else {
            // Something moved or a scan began meanwhile. The changes stay noted for the next try.
            inner.changes.stale(&real, stale);
            return FolderRefresh::later();
        };
        let Some(class) = folder_label(&mut inner, &real) else { return FolderRefresh::later() };
        for entry in &listing.entries {
            note_size(&mut inner, &entry.path, entry.bytes);
        }
        note_size(&mut inner, &real, listing.bytes);
        remember_folder(&mut inner, listing.clone());
        register_entries(&mut inner, &listing.entries, &class);
        let token = next_token(&mut inner, &real);
        let result = listing_result(&inner, &real, &class, &listing, false, token);
        drop(inner);
        save(&self.shared, &listing);
        FolderRefresh::from(result)
    }
}

/// Reads the folder's names again, and measures the rows that are new or changed. Files are always cheap enough to read.
pub(super) fn measure_again(folder: &str, saved: &CachedListing, stale: &Stale, halt: &(dyn Fn() -> bool + Sync)) -> Option<CachedListing> {
    let mut entries = preview_entries(folder)?;
    let prior: HashMap<&str, &MeasuredEntry> = saved.entries.iter().map(|entry| (entry.path.as_str(), entry)).collect();
    let walk = Walk::new(halt, None);
    quiet_pool().install(|| {
        entries.par_iter_mut().for_each(|entry| {
            let kept = prior.get(entry.path.as_str()).filter(|old| {
                old.sized && old.kind == entry.kind && !stale.all && !stale.rows.contains(&plain(&entry.path)) && (!stale.list || (entry.kind != EntryKind::File && !newer_than_measured(old)))
            });
            if let Some(old) = kept {
                *entry = (*old).clone();
                return;
            }
            let profile = walk.profile(Path::new(&entry.path));
            entry.sized = true;
            if entry.kind == EntryKind::File {
                entry.bytes = file_bytes(&entry.path);
                entry.detail = Some(file_detail(&entry.name, profile));
            } else {
                entry.bytes = profile.total;
                entry.detail = Some(folder_detail(profile));
            }
        });
    });
    if walk.halted() {
        return None;
    }
    entries.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| cmp_name(&a.name, &b.name)));
    let bytes = entries.iter().map(|entry| entry.bytes).sum();
    Some(CachedListing { path: saved.path.clone(), bytes, entries, limited: saved.limited || walk.denied(), complete: true, full: true })
}

// Cheap to ask, and enough to notice what was added or removed at the top of a folder while nobody was watching.
fn newer_than_measured(row: &MeasuredEntry) -> bool {
    let Some(newest) = row.detail.as_ref().and_then(|detail| detail.modified) else { return false };
    let modified = std::fs::symlink_metadata(&row.path).ok().and_then(|meta| meta.modified().ok());
    modified.and_then(|at| at.duration_since(SystemTime::UNIX_EPOCH).ok()).is_some_and(|age| age.as_millis() as u64 > newest)
}

/// Takes something that moved out of a listing that holds it, so the folder above need not be measured again.
pub(super) fn take_out(listing: &mut CachedListing, moved: &str, bytes: u64) {
    if let Some(index) = listing.entries.iter().position(|entry| entry.path == moved) {
        let row = listing.entries.remove(index);
        listing.bytes = listing.bytes.saturating_sub(row.bytes);
        return;
    }
    if paths::dirname(moved) == listing.path {
        return;
    }
    if let Some(row) = listing.entries.iter_mut().find(|entry| holds(&entry.path, moved)) {
        row.bytes = row.bytes.saturating_sub(bytes);
    }
    listing.bytes = listing.bytes.saturating_sub(bytes);
}

// A change in the folder above says nothing about what is inside a folder, unless the folder itself went. A file may have grown.
fn went_or_grew(path: &str, direct: bool) -> bool {
    match std::fs::symlink_metadata(path) {
        Ok(meta) => direct && !meta.is_dir(),
        Err(error) => error.kind() == std::io::ErrorKind::NotFound,
    }
}

/// A row a finder made, which a later look at the disk cannot make again on its own.
fn found_by_scan(item: &StorageItem) -> bool {
    item.path.is_empty() || item.shadow
}

/// Keeps what a move takes off those rows, so Put back can show it again.
pub(super) fn keep_taken(inner: &mut Inner, path: &str) {
    for item in inner.emitted.iter().filter(|item| found_by_scan(item)) {
        let children: Vec<StorageChild> = item.children.iter().filter(|child| child.path == path).cloned().collect();
        if item.path == path || !children.is_empty() {
            let bytes = if item.path == path { item.bytes } else { children.iter().map(|child| child.bytes).sum() };
            inner.taken.push((path.to_string(), StorageItem { bytes, children, ..item.clone() }));
        }
    }
}

/// Shows again what `keep_taken` kept for a path that is back.
pub(super) fn give_back(shared: &Shared, inner: &mut Inner, path: &str) {
    let (back, taken) = std::mem::take(&mut inner.taken).into_iter().partition(|(kept, _)| plain(kept) == plain(path));
    inner.taken = taken;
    let back: Vec<(String, StorageItem)> = back;
    for (_, mut item) in back {
        let old = inner.emitted.iter().find(|entry| entry.id == item.id).cloned();
        if let Some(old) = old.as_ref().filter(|old| old.path.is_empty()) {
            item.children.retain(|child| old.children.iter().all(|entry| entry.path != child.path));
            item.children.extend(old.children.iter().cloned());
            item.children.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| cmp_name(&a.name, &b.name)));
            item.bytes = item.children.iter().map(|child| child.bytes).sum();
        }
        show_row(shared, inner, old.as_ref(), item);
    }
}

async fn keep_shelves_current(shared: Arc<Shared>, mut watcher: Watcher) {
    loop {
        let sight = &shared.sight;
        let front = sight.front.load(Ordering::SeqCst);
        let visible = front || on_screen(&shared);
        sight.visible.store(visible, Ordering::SeqCst);
        watcher.set(visible);
        let wait = if front { LOOK_EVERY } else if visible { LOOK_BEHIND } else { LOOK_HIDDEN };
        let _ = tokio::time::timeout(wait, sight.changed.notified()).await;
        // Someone working in another app gets the whole machine. The changes stay noted until they are back.
        if !front || !sight.front.load(Ordering::SeqCst) {
            continue;
        }
        let generation = shared.generation.load(Ordering::SeqCst);
        let (due, roots, moves) = {
            let mut inner = lock(&shared.inner);
            let settling = inner.moving > 0 || inner.moved_at.is_some_and(|at| at.elapsed() < SETTLE);
            if inner.scanning || settling || inner.emitted.is_empty() {
                continue;
            }
            let roots = std::mem::take(&mut inner.roots_changed);
            (inner.changes.next_item(Instant::now()), roots, inner.moves)
        };
        if roots {
            find_new_roots(&shared).await;
        }
        let Some((id, parts)) = due else { continue };
        let Some(old) = lock(&shared.inner).emitted.iter().find(|item| item.id == id).cloned() else { continue };
        let began = Instant::now();
        let fresh = measure_row(&shared, &old, &parts, generation).await;
        let took = began.elapsed();
        let mut inner = lock(&shared.inner);
        if generation != shared.generation.load(Ordering::SeqCst) {
            continue;
        }
        if moves != inner.moves {
            put_off(&mut inner, &id, &parts);
            continue;
        }
        inner.changes.rest(&id, Instant::now(), took);
        match fresh {
            Fresh::Row(item) => show_row(&shared, &mut inner, Some(&old), item),
            Fresh::Gone => {
                inner.emitted.retain(|item| item.id != id);
                inner.changes.forget_item(&id);
                let gone = id.clone();
                shared.db.write(move |store| store.update_item(&gone, None));
                send_row(&shared, "gone", old);
            }
            Fresh::Unknown => {}
        }
    }
}

fn on_screen(shared: &Shared) -> bool {
    shared.app.get_webview_window("main").is_some_and(|window| window.is_visible().unwrap_or(true) && !window.is_minimized().unwrap_or(false))
}

fn put_off(inner: &mut Inner, id: &str, parts: &HashSet<String>) {
    inner.changes.note_item(id, None);
    for part in parts {
        inner.changes.note_item(id, Some(part));
    }
}

fn send_row(shared: &Shared, kind: &'static str, item: StorageItem) {
    let generation = shared.generation.load(Ordering::SeqCst);
    emit(shared, generation, ScanEvent { kind, item: Some(item), total: None, completed: None, message: None, limited: None });
}

// Called with the lock held, so a move cannot slip between measuring a row and showing it.
fn show_row(shared: &Shared, inner: &mut Inner, old: Option<&StorageItem>, item: StorageItem) {
    if old.is_some_and(|old| same_row(old, &item)) {
        return;
    }
    register(inner, &item);
    match inner.emitted.iter_mut().find(|entry| entry.id == item.id) {
        Some(entry) => *entry = item.clone(),
        None => inner.emitted.push(item.clone()),
    }
    let saved = item.clone();
    shared.db.write(move |store| store.update_item(&saved.id, Some(&saved)));
    send_row(shared, "item", item);
}

fn same_row(old: &StorageItem, new: &StorageItem) -> bool {
    old.bytes == new.bytes
        && old.complete == new.complete
        && old.limited == new.limited
        && old.children.len() == new.children.len()
        && old.children.iter().zip(&new.children).all(|(a, b)| a.path == b.path && a.bytes == b.bytes)
}

// A place Spaera knows about can appear after the scan, such as ~/.npm after the first install.
async fn find_new_roots(shared: &Arc<Shared>) {
    let generation = shared.generation.load(Ordering::SeqCst);
    let home = lock(&shared.inner).home.clone();
    let Ok(specs) = tokio::task::spawn_blocking(move || discover_roots(&home)).await else { return };
    for spec in specs {
        let known = lock(&shared.inner).emitted.iter().any(|item| item.id == spec.id);
        if known {
            continue;
        }
        let Some(item) = measure_root(shared.clone(), spec, generation, quiet_pool()).await else { return };
        let mut inner = lock(&shared.inner);
        if generation != shared.generation.load(Ordering::SeqCst) {
            return;
        }
        show_row(shared, &mut inner, None, item);
    }
}

async fn measure_row(shared: &Arc<Shared>, old: &StorageItem, parts: &HashSet<String>, generation: u64) -> Fresh {
    if old.path.is_empty() {
        return measure_gathered(shared, old, parts, generation).await;
    }
    let path = old.path.clone();
    let there = tokio::task::spawn_blocking(move || match std::fs::symlink_metadata(&path) {
        Ok(_) => Some(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Some(false),
        Err(_) => None,
    })
    .await
    .ok()
    .flatten();
    match there {
        Some(true) => {}
        Some(false) => return Fresh::Gone,
        None => return Fresh::Unknown,
    }
    if old.shadow {
        let Some(bytes) = fresh_bytes(shared, &old.path, generation).await else { return Fresh::Unknown };
        return if bytes < LARGE_FILE_BYTES { Fresh::Gone } else { Fresh::Row(StorageItem { bytes, ..old.clone() }) };
    }
    let home = lock(&shared.inner).home.clone();
    let id = old.id.clone();
    let spec = tokio::task::spawn_blocking(move || discover_roots(&home).into_iter().find(|spec| spec.id == id)).await.ok().flatten();
    let Some(spec) = spec else { return Fresh::Unknown };
    let known = lock(&shared.inner).parts.get(&spec.path).cloned();
    if spec.expand && !parts.is_empty() {
        if let Some(known) = known {
            return measure_parts(shared, spec, old, known, parts, generation).await;
        }
        // Only a scan reads a whole big place. The next one notes its parts.
        if is_heavy(&spec) {
            return Fresh::Unknown;
        }
    }
    match measure_root(shared.clone(), spec, generation, quiet_pool()).await {
        // Without Full Disk Access the Bin reads as empty, and what Spaera moved there is the better number.
        Some(item) if item.id == "trash" && item.limited => Fresh::Unknown,
        // Cut short, so the last full measurement is the better number.
        Some(item) if !item.complete && old.complete => Fresh::Unknown,
        Some(item) => Fresh::Row(item),
        None => Fresh::Unknown,
    }
}

// Measures only the folders in a place that changed, and adds the rest up from what is known.
async fn measure_parts(shared: &Arc<Shared>, spec: RootSpec, old: &StorageItem, mut known: RootParts, changed: &HashSet<String>, generation: u64) -> Fresh {
    let walker = shared.clone();
    let root = spec.path.clone();
    let changed = changed.clone();
    let measured = tokio::task::spawn_blocking(move || {
        let stop = || generation != walker.generation.load(Ordering::SeqCst);
        let walk = Walk::new(&stop, Some(Instant::now() + MEASURE_FOR));
        let again = quiet_pool().install(|| update_parts(&walk, &root, &mut known, &changed));
        (again && !walk.halted()).then(|| (known, walk.denied()))
    })
    .await
    .ok()
    .flatten();
    let Some((parts, denied)) = measured else { return Fresh::Unknown };
    if old.id == "trash" && denied {
        return Fresh::Unknown;
    }
    let files = if FILE_ROOTS.contains(&spec.id.as_str()) { top_level_files(&spec.path).await } else { Vec::new() };
    if generation != shared.generation.load(Ordering::SeqCst) {
        return Fresh::Unknown;
    }
    let total = parts.total();
    let dirs = parts.dirs.iter().map(|(path, bytes)| (path.clone(), *bytes)).collect();
    keep_parts(shared, &spec.path, parts);
    Fresh::Row(root_item(shared, spec, total, dirs, files, old.limited || denied, false))
}

/// False when the place could not be read.
fn update_parts(walk: &Walk, root: &str, parts: &mut RootParts, changed: &HashSet<String>) -> bool {
    let mut measure: Vec<String> = changed.iter().filter(|path| parts.dirs.contains_key(*path)).cloned().collect();
    if changed.contains(root) {
        let Some((loose, dirs)) = walk.top(Path::new(root)) else { return false };
        let there: HashSet<String> = dirs.into_iter().collect();
        parts.loose = loose;
        parts.dirs.retain(|path, _| there.contains(path));
        measure.retain(|path| there.contains(path));
        measure.extend(there.into_iter().filter(|path| !parts.dirs.contains_key(path)));
    }
    for path in measure {
        if std::fs::symlink_metadata(&path).is_err() {
            parts.dirs.remove(&path);
            continue;
        }
        let bytes = walk.size(Path::new(&path));
        parts.dirs.insert(path, bytes);
    }
    true
}

// A gathered row keeps what its finder offered: things that went leave it, and the ones that changed are measured again.
async fn measure_gathered(shared: &Arc<Shared>, old: &StorageItem, parts: &HashSet<String>, generation: u64) -> Fresh {
    let mut item = old.clone();
    let mut children = Vec::new();
    for mut child in std::mem::take(&mut item.children) {
        if !parts.contains(&child.path) {
            children.push(child);
            continue;
        }
        let meta = match tokio::fs::symlink_metadata(&child.path).await {
            Ok(meta) => meta,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(_) => return Fresh::Unknown,
        };
        let used = meta.modified().ok().is_some_and(|at| SystemTime::now().duration_since(at).map_or(true, |age| age < DAY));
        if used && UNTOUCHED.contains(&item.id.as_str()) {
            continue;
        }
        let Some(bytes) = fresh_bytes(shared, &child.path, generation).await else { return Fresh::Unknown };
        child.bytes = bytes;
        children.push(child);
    }
    if children.is_empty() {
        return Fresh::Gone;
    }
    children.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| cmp_name(&a.name, &b.name)));
    item.bytes = children.iter().map(|child| child.bytes).sum();
    item.children = children;
    Fresh::Row(item)
}

// Unlike `directory_bytes`, never answers from memory. None when it could not finish.
async fn fresh_bytes(shared: &Arc<Shared>, path: &str, generation: u64) -> Option<u64> {
    let walker = shared.clone();
    let root = path.to_string();
    let bytes = tokio::task::spawn_blocking(move || {
        let stop = || generation != walker.generation.load(Ordering::SeqCst);
        let walk = Walk::new(&stop, Some(Instant::now() + MEASURE_FOR));
        let bytes = quiet_pool().install(|| walk.size(Path::new(&root)));
        (!walk.halted()).then_some(bytes)
    })
    .await
    .ok()
    .flatten()?;
    note_size(&mut lock(&shared.inner), path, bytes);
    Some(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, bytes: usize) {
        std::fs::write(path, vec![7u8; bytes]).unwrap();
    }

    fn names(listing: &CachedListing) -> Vec<&str> {
        listing.entries.iter().map(|entry| entry.name.as_str()).collect()
    }

    #[test]
    fn measures_only_what_changed() {
        let root = std::env::temp_dir().join(format!("spaera-live-{}", std::process::id()));
        let folder = root.to_string_lossy().into_owned();
        for name in ["big/deep", "small"] {
            std::fs::create_dir_all(root.join(name)).unwrap();
        }
        write(&root.join("big/deep/a"), 400_000);
        write(&root.join("small/a"), 40_000);
        write(&root.join("note.txt"), 9_000);
        let empty = CachedListing { path: folder.clone(), bytes: 0, entries: Vec::new(), limited: false, complete: true, full: true };
        let first = measure_again(&folder, &empty, &Stale::everything(), &|| false).unwrap();
        assert_eq!(names(&first), ["big", "small", "note.txt"]);

        // A new folder, a grown one and a deleted file, with the change deep inside `big` not reported.
        std::fs::create_dir_all(root.join("new")).unwrap();
        write(&root.join("new/a"), 200_000);
        write(&root.join("small/b"), 900_000);
        write(&root.join("big/deep/b"), 900_000);
        std::fs::remove_file(root.join("note.txt")).unwrap();
        let stale = Stale { list: true, all: false, rows: HashSet::from([format!("{folder}/small")]) };
        let second = measure_again(&folder, &first, &stale, &|| false).unwrap();
        assert_eq!(names(&second), ["small", "big", "new"]);
        assert_eq!(second.entries[1].bytes, first.entries[0].bytes);
        assert_eq!(second.bytes, second.entries.iter().map(|entry| entry.bytes).sum::<u64>());
        assert!(measure_again(&folder, &first, &stale, &|| true).is_none());

        // Something added at the top of `big` shows in its own date, so it is noticed without a report.
        std::thread::sleep(std::time::Duration::from_millis(20));
        write(&root.join("big/c"), 10_000);
        let third = measure_again(&folder, &second, &Stale { list: true, all: false, rows: HashSet::new() }, &|| false).unwrap();
        assert_eq!(names(&third), ["big", "small", "new"]);

        std::fs::remove_dir_all(&root).unwrap();
        assert!(measure_again(&folder, &first, &stale, &|| false).is_none());
    }

    #[test]
    fn a_place_is_added_up_from_the_parts_that_changed() {
        let root = std::env::temp_dir().join(format!("spaera-parts-{}", std::process::id()));
        let folder = root.to_string_lossy().into_owned();
        for name in ["a", "b", "c"] {
            std::fs::create_dir_all(root.join(name)).unwrap();
            write(&root.join(name).join("x"), 100_000);
        }
        write(&root.join("loose"), 50_000);
        let never = || false;
        let mut parts = RootParts::default();
        assert!(update_parts(&Walk::new(&never, None), &folder, &mut parts, &HashSet::from([folder.clone()])));
        assert_eq!(parts.total(), Walk::new(&never, None).size(&root));

        write(&root.join("a/y"), 300_000);
        std::fs::remove_dir_all(root.join("b")).unwrap();
        std::fs::create_dir_all(root.join("d")).unwrap();
        write(&root.join("d/x"), 70_000);
        std::fs::remove_file(root.join("loose")).unwrap();
        assert!(update_parts(&Walk::new(&never, None), &folder, &mut parts, &HashSet::from([folder.clone(), format!("{folder}/a")])));
        assert_eq!(parts.total(), Walk::new(&never, None).size(&root));
        assert_eq!(parts.dirs.len(), 3);
        std::fs::remove_dir_all(&root).unwrap();
        assert!(!update_parts(&Walk::new(&never, None), &folder, &mut parts, &HashSet::from([folder.clone()])));
    }

    #[test]
    fn a_change_names_the_part_it_is_in() {
        assert_eq!(part_of("/u/Caches", "/u/Caches/Google/Chrome/x"), "/u/Caches/Google");
        assert_eq!(part_of("/u/Caches", "/u/Caches"), "/u/Caches");
        assert_eq!(part_of("/u/Caches", "/u"), "/u/Caches");
    }

    #[test]
    fn a_move_leaves_the_listings_above_it_right() {
        let row = |path: &str, bytes| MeasuredEntry { name: paths::basename(path), path: path.to_string(), bytes, kind: EntryKind::Folder, sized: true, detail: None };
        let mut parent = CachedListing { path: "/u/a".into(), bytes: 100, entries: vec![row("/u/a/b", 70), row("/u/a/c", 30)], limited: false, complete: true, full: true };
        let mut above = CachedListing { path: "/u".into(), bytes: 150, entries: vec![row("/u/a", 100), row("/u/ab", 50)], limited: false, complete: true, full: true };
        take_out(&mut parent, "/u/a/b", 70);
        take_out(&mut above, "/u/a/b", 70);
        assert_eq!((parent.bytes, parent.entries.len()), (30, 1));
        assert_eq!((above.bytes, above.entries[0].bytes, above.entries[1].bytes), (80, 30, 50));
    }
}
