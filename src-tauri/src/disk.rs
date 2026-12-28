use std::collections::HashSet;
use std::fs::{self, Metadata};
use std::io::ErrorKind;
use std::os::unix::fs::MetadataExt;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

use rayon::prelude::*;
use rayon::{ThreadPool, ThreadPoolBuilder};

// Walking is mostly waiting on the file system, so both pools run more threads than there are cores.
// Browsing gets its own pool so a folder the person opened is never queued behind the full scan.
pub fn browse_pool() -> &'static ThreadPool {
    static POOL: OnceLock<ThreadPool> = OnceLock::new();
    POOL.get_or_init(|| build_pool("stow-browse", (cores() * 2).max(8)))
}

pub fn scan_pool() -> &'static ThreadPool {
    static POOL: OnceLock<ThreadPool> = OnceLock::new();
    POOL.get_or_init(|| build_pool("stow-scan", cores().max(4)))
}

/// For keeping up with changes in the background: two threads that macOS lets everything else go ahead of.
pub fn quiet_pool() -> &'static ThreadPool {
    static POOL: OnceLock<ThreadPool> = OnceLock::new();
    POOL.get_or_init(|| {
        ThreadPoolBuilder::new()
            .num_threads(2)
            .thread_name(|index| format!("stow-quiet-{index}"))
            .start_handler(|_| {
                // SAFETY: only lowers the priority of the thread that calls it.
                unsafe { libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_UTILITY, 0) };
            })
            .build()
            .expect("Spaera could not start its disk threads")
    })
}

fn cores() -> usize {
    std::thread::available_parallelism().map(|count| count.get()).unwrap_or(4)
}

fn build_pool(name: &'static str, threads: usize) -> ThreadPool {
    ThreadPoolBuilder::new()
        .num_threads(threads)
        .thread_name(move |index| format!("{name}-{index}"))
        .build()
        .expect("Spaera could not start its disk threads")
}

/// Bytes, and the newest modification time seen, in milliseconds since 1970.
#[derive(Clone, Copy, Default)]
struct Sum {
    bytes: u64,
    newest: u64,
}

impl Sum {
    fn add(self, other: Sum) -> Sum {
        Sum { bytes: self.bytes + other.bytes, newest: self.newest.max(other.newest) }
    }
}

/// A measured row with what it is made of: its size, items directly inside, the biggest of them, and the newest change anywhere inside.
#[derive(Default)]
pub struct Profile {
    pub total: u64,
    pub items: u32,
    pub largest: Option<(String, u64)>,
    pub newest: Option<u64>,
    // Names directly inside, used to recognise what the folder is.
    pub names: Vec<String>,
}

pub struct Tree {
    pub total: u64,
    pub dirs: Vec<(String, u64)>,
}

/// What a file takes on disk, counted like `du`, not its apparent length. Sparse files such as
/// Docker.raw or a VM disk can claim the whole drive while holding far less.
pub fn on_disk(meta: &Metadata) -> u64 {
    meta.blocks().saturating_mul(512)
}

/// Measures like `du -k`: allocated blocks, each hard link once, symlinks not followed, one volume only.
pub struct Walk<'a> {
    stop: &'a (dyn Fn() -> bool + Sync),
    deadline: Option<Instant>,
    linked: Mutex<HashSet<(u64, u64)>>,
    denied: AtomicBool,
    timed_out: AtomicBool,
}

impl<'a> Walk<'a> {
    pub fn new(stop: &'a (dyn Fn() -> bool + Sync), deadline: Option<Instant>) -> Self {
        Self { stop, deadline, linked: Mutex::new(HashSet::new()), denied: AtomicBool::new(false), timed_out: AtomicBool::new(false) }
    }

    pub fn denied(&self) -> bool {
        self.denied.load(Ordering::Relaxed)
    }

    pub fn timed_out(&self) -> bool {
        self.timed_out.load(Ordering::Relaxed)
    }

    pub fn halted(&self) -> bool {
        if (self.stop)() {
            return true;
        }
        if self.deadline.is_some_and(|deadline| Instant::now() >= deadline) {
            self.timed_out.store(true, Ordering::Relaxed);
            return true;
        }
        false
    }

    /// Bytes on disk for a file or a whole folder.
    pub fn size(&self, path: &Path) -> u64 {
        match fs::symlink_metadata(path) {
            Ok(meta) if meta.is_dir() => self.blocks(&meta) + self.inside(path, meta.dev()).bytes,
            Ok(meta) => self.blocks(&meta),
            Err(error) => {
                self.note(&error);
                0
            }
        }
    }

    /// The folder's total and the size of each folder directly inside it, like `du -d 1`.
    pub fn tree(&self, path: &Path) -> Tree {
        let Ok(meta) = fs::symlink_metadata(path) else { return Tree { total: 0, dirs: Vec::new() } };
        let (files, dirs) = self.read(path, meta.dev());
        let dirs: Vec<(String, u64)> = dirs
            .into_par_iter()
            .map(|(child, own)| {
                let bytes = own + self.inside(Path::new(&child), meta.dev()).bytes;
                (child, bytes)
            })
            .collect();
        let total = self.blocks(&meta) + files.bytes + dirs.iter().map(|(_, bytes)| bytes).sum::<u64>();
        Tree { total, dirs }
    }

    /// The folder's own size with the files directly inside it, and the folders directly inside it, none of them measured.
    pub fn top(&self, path: &Path) -> Option<(u64, Vec<String>)> {
        let meta = fs::symlink_metadata(path).ok()?;
        let (files, dirs) = self.read(path, meta.dev());
        Some((self.blocks(&meta) + files.bytes, dirs.into_iter().map(|(child, _)| child).collect()))
    }

    /// Like `size`, and also what the row is made of. Costs the same walk: every entry is already read once to be counted.
    pub fn profile(&self, path: &Path) -> Profile {
        let meta = match fs::symlink_metadata(path) {
            Ok(meta) => meta,
            Err(error) => {
                self.note(&error);
                return Profile::default();
            }
        };
        if !meta.is_dir() {
            return Profile { total: self.blocks(&meta), newest: Some(modified_ms(&meta)).filter(|ms| *ms > 0), ..Profile::default() };
        }
        let device = meta.dev();
        let entries = match fs::read_dir(path) {
            Ok(entries) => entries,
            Err(error) => {
                self.note(&error);
                return Profile { total: self.blocks(&meta), ..Profile::default() };
            }
        };
        let mut newest = modified_ms(&meta);
        let mut names = Vec::new();
        let mut parts: Vec<(String, u64)> = Vec::new();
        let mut dirs: Vec<(String, String, u64)> = Vec::new();
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(child) = entry.metadata() else { continue };
            newest = newest.max(modified_ms(&child));
            if child.is_dir() {
                if child.dev() == device {
                    dirs.push((name.clone(), entry.path().to_string_lossy().into_owned(), self.blocks(&child)));
                }
            } else {
                parts.push((name.clone(), self.blocks(&child)));
            }
            names.push(name);
        }
        let measured: Vec<(String, Sum)> = dirs
            .into_par_iter()
            .map(|(name, child, own)| (name, Sum { bytes: own, newest: 0 }.add(self.inside(Path::new(&child), device))))
            .collect();
        for (name, sum) in measured {
            newest = newest.max(sum.newest);
            parts.push((name, sum.bytes));
        }
        let total = self.blocks(&meta) + parts.iter().map(|(_, bytes)| bytes).sum::<u64>();
        let items = names.iter().filter(|name| name.as_str() != ".DS_Store").count() as u32;
        let largest = parts.into_iter().filter(|(name, bytes)| *bytes > 0 && name != ".DS_Store").max_by(|a, b| a.1.cmp(&b.1).then_with(|| b.0.cmp(&a.0)));
        Profile { total, items, largest, newest: Some(newest).filter(|ms| *ms > 0), names }
    }

    fn inside(&self, path: &Path, device: u64) -> Sum {
        if self.halted() {
            return Sum::default();
        }
        let (files, dirs) = self.read(path, device);
        dirs.into_par_iter().map(|(child, own)| Sum { bytes: own, newest: 0 }.add(self.inside(Path::new(&child), device))).reduce(Sum::default, Sum::add).add(files)
    }

    // Returns everything that is not a folder, and each folder with its own blocks.
    fn read(&self, path: &Path, device: u64) -> (Sum, Vec<(String, u64)>) {
        let entries = match fs::read_dir(path) {
            Ok(entries) => entries,
            Err(error) => {
                self.note(&error);
                return (Sum::default(), Vec::new());
            }
        };
        let mut files = Sum::default();
        let mut dirs = Vec::new();
        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else { continue };
            files.newest = files.newest.max(modified_ms(&meta));
            if meta.is_dir() {
                if meta.dev() == device {
                    dirs.push((entry.path().to_string_lossy().into_owned(), self.blocks(&meta)));
                }
            } else {
                files.bytes += self.blocks(&meta);
            }
        }
        (files, dirs)
    }

    fn blocks(&self, meta: &Metadata) -> u64 {
        if meta.nlink() > 1 && !meta.is_dir() {
            let mut linked = self.linked.lock().unwrap_or_else(|poison| poison.into_inner());
            if !linked.insert((meta.dev(), meta.ino())) {
                return 0;
            }
        }
        on_disk(meta)
    }

    fn note(&self, error: &std::io::Error) {
        if error.kind() == ErrorKind::PermissionDenied {
            self.denied.store(true, Ordering::Relaxed);
        }
    }
}

fn modified_ms(meta: &Metadata) -> u64 {
    let ms = meta.mtime().saturating_mul(1000).saturating_add(meta.mtime_nsec() / 1_000_000);
    u64::try_from(ms).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("stow-disk-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("inner/deeper")).unwrap();
        fs::write(dir.join("top.bin"), vec![1_u8; 64 * 1024]).unwrap();
        fs::write(dir.join("inner/deeper/data.bin"), vec![2_u8; 128 * 1024]).unwrap();
        dir
    }

    #[test]
    fn counts_nested_files_and_lists_folders_one_level_down() {
        let dir = scratch("tree");
        let never = || false;
        let walk = Walk::new(&never, None);
        let tree = walk.tree(&dir);
        assert_eq!(tree.dirs.len(), 1);
        assert!(tree.dirs[0].1 >= 128 * 1024);
        assert!(tree.total >= tree.dirs[0].1 + 64 * 1024);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn profiles_a_folder_with_its_largest_part() {
        let dir = scratch("profile");
        fs::write(dir.join(".DS_Store"), vec![0_u8; 4096]).unwrap();
        let never = || false;
        let walk = Walk::new(&never, None);
        let profile = walk.profile(&dir);
        assert_eq!(profile.total, Walk::new(&never, None).size(&dir));
        assert_eq!(profile.items, 2);
        let (name, bytes) = profile.largest.expect("a largest part");
        assert_eq!(name, "inner");
        assert!(bytes >= 128 * 1024);
        assert!(profile.newest.is_some_and(|ms| ms > 1_600_000_000_000));
        assert!(profile.names.iter().any(|name| name == "top.bin"));

        let file = walk.profile(&dir.join("top.bin"));
        assert!(file.total >= 64 * 1024);
        assert_eq!(file.items, 0);
        assert!(file.largest.is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn counts_a_hard_link_once() {
        let dir = scratch("links");
        fs::hard_link(dir.join("top.bin"), dir.join("again.bin")).unwrap();
        let never = || false;
        let once = Walk::new(&never, None).size(&dir);
        fs::remove_file(dir.join("again.bin")).unwrap();
        let without = Walk::new(&never, None).size(&dir);
        assert_eq!(once, without);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn stops_when_asked() {
        let dir = scratch("stop");
        let always = || true;
        let walk = Walk::new(&always, None);
        assert!(walk.size(&dir) < 128 * 1024);
        let _ = fs::remove_dir_all(&dir);
    }
}
