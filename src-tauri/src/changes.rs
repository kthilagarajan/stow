//! What changed on disk since Spaera last measured it. macOS names the folders whose contents changed (`watch.rs`);
//! this works out which opened folders and which shelf rows that makes stale, and when each row is worth measuring again.

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

use crate::paths;

/// A folder whose contents changed. `deep` means macOS only knows that something changed somewhere inside it.
#[derive(Debug, Clone, PartialEq)]
pub struct Change {
    pub path: String,
    pub deep: bool,
}

/// What to look at again in a folder that was already measured.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Stale {
    /// Things were added, removed or rewritten directly inside.
    pub list: bool,
    /// Nothing measured before can be trusted.
    pub all: bool,
    /// Rows with a change somewhere inside them.
    pub rows: HashSet<String>,
}

impl Stale {
    pub fn everything() -> Self {
        Self { list: true, all: true, rows: HashSet::new() }
    }

    pub fn add(&mut self, other: Stale) {
        self.list |= other.list;
        self.all |= other.all;
        self.rows.extend(other.rows);
    }
}

// A row is measured again soon after its first change. While changes keep coming it waits this many times as long as
// measuring it took, so a big folder that is always busy, like Application Support, costs little.
const REST: u32 = 60;
// And after any row, all of them wait this many times as long, so together they work about a thirtieth of the time.
const REST_ALL: u32 = 30;
const REST_LEAST: Duration = Duration::from_secs(5);
const REST_MOST: Duration = Duration::from_secs(15 * 60);

#[derive(Default)]
pub struct Changes {
    folders: HashMap<String, Stale>,
    // Shelf rows by id, with the things that changed in a row that gathers several.
    items: HashMap<String, HashSet<String>>,
    resting: HashMap<String, Instant>,
    all_rest: Option<Instant>,
}

/// The path without the data volume's prefix or a trailing slash, which is how measured folders are kept.
pub fn plain(path: &str) -> String {
    let trimmed = paths::trim_trailing_slash(path);
    match trimmed.strip_prefix("/System/Volumes/Data") {
        Some(rest) if rest.starts_with('/') => rest.to_string(),
        _ => trimmed,
    }
}

pub fn holds(folder: &str, path: &str) -> bool {
    folder == "/" || path == folder || path.strip_prefix(folder).is_some_and(|rest| rest.starts_with('/'))
}

/// Whether a change can alter what is at `path`: the change is inside it, or beside it in the same folder, or somewhere
/// unknown in a folder above it.
pub fn touches(change: &Change, path: &str) -> bool {
    holds(path, &change.path) || paths::dirname(path) == change.path || (change.deep && holds(&change.path, path))
}

/// Finds what a change reaches among many paths, without walking up from each one.
pub struct Index<T> {
    paths: HashMap<String, Vec<T>>,
}

impl<T: Clone> Index<T> {
    pub fn new(entries: impl Iterator<Item = (String, T)>) -> Self {
        let mut paths: HashMap<String, Vec<T>> = HashMap::new();
        for (path, value) in entries {
            paths.entry(path).or_default().push(value);
        }
        Self { paths }
    }

    /// What sits at a path the change is inside, or below a deep change. Of what is below any other change, `below` decides,
    /// told whether the path sits directly in the folder that changed.
    pub fn reached(&self, change: &Change, below: impl Fn(&str, bool) -> bool) -> Vec<T> {
        let mut found = Vec::new();
        let mut folder = change.path.clone();
        loop {
            found.extend(self.paths.get(&folder).into_iter().flatten().cloned());
            let parent = paths::dirname(&folder);
            if parent == folder || parent == "." {
                break;
            }
            folder = parent;
        }
        for (path, values) in &self.paths {
            if *path != change.path && holds(&change.path, path) && (change.deep || below(path, paths::dirname(path) == change.path)) {
                found.extend(values.iter().cloned());
            }
        }
        found
    }
}

impl Changes {
    pub fn clear(&mut self) {
        *self = Self::default();
    }

    /// Notes a change for every measured folder it reaches. `listed` says whether a folder has a saved listing.
    pub fn note_folders(&mut self, change: &Change, listed: impl Fn(&str) -> bool, all_listed: impl Fn() -> Vec<String>) {
        let mut inside: Option<String> = None;
        let mut folder = change.path.clone();
        loop {
            if listed(&folder) {
                let stale = self.folders.entry(folder.clone()).or_default();
                match &inside {
                    None if change.deep => stale.add(Stale::everything()),
                    None => stale.list = true,
                    Some(row) => {
                        stale.rows.insert(row.clone());
                    }
                }
            }
            if folder == "/" || folder == "." {
                break;
            }
            let parent = paths::dirname(&folder);
            inside = Some(folder);
            folder = parent;
        }
        if change.deep {
            for path in all_listed() {
                if path != change.path && holds(&change.path, &path) {
                    self.folders.insert(path, Stale::everything());
                }
            }
        }
    }

    pub fn stale(&mut self, folder: &str, stale: Stale) {
        self.folders.entry(folder.to_string()).or_default().add(stale);
    }

    /// Hands over what is stale in a folder, for whoever is about to measure it.
    pub fn take_folder(&mut self, folder: &str) -> Option<Stale> {
        self.folders.remove(folder)
    }

    pub fn note_item(&mut self, id: &str, part: Option<&str>) {
        self.items.entry(id.to_string()).or_default().extend(part.map(str::to_string));
    }

    pub fn forget_item(&mut self, id: &str) {
        self.items.remove(id);
        self.resting.remove(id);
    }

    /// The next row worth measuring, with what changed in it. Quick rows come first.
    pub fn next_item(&mut self, now: Instant) -> Option<(String, HashSet<String>)> {
        if self.all_rest.is_some_and(|until| until > now) {
            return None;
        }
        let id = self
            .items
            .keys()
            .filter(|id| self.resting.get(*id).map_or(true, |until| *until <= now))
            .min_by_key(|id| (self.resting.get(*id).copied(), id.as_str()))?
            .clone();
        let parts = self.items.remove(&id)?;
        Some((id, parts))
    }

    /// Lets a row rest after it was measured, for longer the longer that took.
    pub fn rest(&mut self, id: &str, now: Instant, took: Duration) {
        self.resting.insert(id.to_string(), now + (took * REST).clamp(REST_LEAST, REST_MOST));
        self.all_rest = Some(now + (took * REST_ALL).min(REST_MOST));
    }

    /// The person just did something that changes sizes, so what changes next is measured without waiting.
    pub fn hurry(&mut self) {
        self.resting.clear();
        self.all_rest = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn change(path: &str) -> Change {
        Change { path: path.to_string(), deep: false }
    }

    fn note(changes: &mut Changes, change: &Change, listed: &[&str]) {
        changes.note_folders(change, |path| listed.contains(&path), || listed.iter().map(|path| path.to_string()).collect());
    }

    #[test]
    fn a_change_marks_the_folder_and_the_rows_above_it() {
        let mut changes = Changes::default();
        note(&mut changes, &change("/u/a/b/c"), &["/u", "/u/a/b/c", "/u/ab"]);
        assert_eq!(changes.take_folder("/u/a/b/c"), Some(Stale { list: true, all: false, rows: HashSet::new() }));
        assert_eq!(changes.take_folder("/u"), Some(Stale { list: false, all: false, rows: HashSet::from(["/u/a".to_string()]) }));
        assert_eq!(changes.take_folder("/u/a"), None);
        assert_eq!(changes.take_folder("/u/ab"), None);
        assert_eq!(changes.take_folder("/u"), None);
    }

    #[test]
    fn a_deep_change_distrusts_everything_inside() {
        let mut changes = Changes::default();
        note(&mut changes, &Change { path: "/u/a".to_string(), deep: true }, &["/u", "/u/a", "/u/a/b", "/u/ab"]);
        assert!(changes.take_folder("/u/a").unwrap().all);
        assert!(changes.take_folder("/u/a/b").unwrap().all);
        assert!(!changes.take_folder("/u").unwrap().all);
        assert_eq!(changes.take_folder("/u/ab"), None);
    }

    #[test]
    fn touches_what_is_inside_or_beside() {
        assert!(touches(&change("/u/Downloads/x"), "/u/Downloads"));
        assert!(touches(&change("/u/Downloads"), "/u/Downloads/big.dmg"));
        assert!(!touches(&change("/u"), "/u/Downloads/big.dmg"));
        assert!(!touches(&change("/u/Down"), "/u/Downloads"));
        assert!(touches(&Change { path: "/u".to_string(), deep: true }, "/u/Downloads/big.dmg"));
    }

    #[test]
    fn an_index_finds_what_a_change_reaches() {
        let index = Index::new([("/u/Downloads", 1), ("/u/Downloads/big.dmg", 2), ("/u/Documents", 3)].into_iter().map(|(path, id)| (path.to_string(), id)));
        let mut found = index.reached(&change("/u/Downloads"), |_, direct| direct);
        found.sort();
        assert_eq!(found, [1, 2]);
        assert_eq!(index.reached(&change("/u/Downloads/x/y"), |_, _| true), [1]);
        assert!(index.reached(&change("/u"), |_, _| false).is_empty());
        // The folder that holds a row can go, taking the row along.
        assert_eq!(index.reached(&change("/u"), |path, direct| !direct && path.ends_with(".dmg")), [2]);
        let mut deep = index.reached(&Change { path: "/u".to_string(), deep: true }, |_, _| false);
        deep.sort();
        assert_eq!(deep, [1, 2, 3]);
    }

    #[test]
    fn plain_paths() {
        assert_eq!(plain("/System/Volumes/Data/Users/alex/"), "/Users/alex");
        assert_eq!(plain("/Users/alex/"), "/Users/alex");
        assert_eq!(plain("/System/Volumes/Database"), "/System/Volumes/Database");
        assert_eq!(plain("/"), "/");
    }

    #[test]
    fn busy_rows_rest_and_hurry_wakes_them() {
        let mut changes = Changes::default();
        let now = Instant::now();
        changes.note_item("caches", None);
        assert_eq!(changes.next_item(now).unwrap().0, "caches");
        assert!(changes.next_item(now).is_none());
        changes.rest("caches", now, Duration::from_secs(3));
        changes.note_item("caches", None);
        changes.note_item("npm", None);
        assert!(changes.next_item(now + Duration::from_secs(80)).is_none());
        assert_eq!(changes.next_item(now + Duration::from_secs(91)).unwrap().0, "npm");
        assert!(changes.next_item(now + Duration::from_secs(170)).is_none());
        assert!(changes.next_item(now + Duration::from_secs(181)).is_some());
        changes.rest("caches", now, Duration::from_secs(3600));
        changes.note_item("caches", None);
        assert!(changes.next_item(now + REST_MOST).is_some());
        changes.rest("caches", now, Duration::from_secs(3));
        changes.note_item("caches", None);
        changes.hurry();
        assert!(changes.next_item(now).is_some());
    }
}
