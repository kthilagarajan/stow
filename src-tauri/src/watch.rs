//! Asks macOS which folders change (FSEvents), so the window can follow what happens in Finder, Terminal and other apps.
//! It only hears folder names, from this Mac. Nothing is written down. macOS keeps its own short history of changes, so
//! Spaera stops listening while its window is hidden and asks for what it missed when the window is back.

use std::ffi::{c_char, c_void, CStr, CString};
use std::sync::atomic::{AtomicU64, Ordering};

use crate::changes::Change;

type Ref = *const c_void;
type Callback = extern "C" fn(Ref, *mut c_void, usize, *const *const c_char, *const u32, *const u64);

#[repr(C)]
struct Context {
    version: isize,
    info: *mut c_void,
    retain: Ref,
    release: Ref,
    describe: Ref,
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    static kCFTypeArrayCallBacks: c_void;
    fn CFStringCreateWithCString(allocator: Ref, text: *const c_char, encoding: u32) -> Ref;
    fn CFArrayCreate(allocator: Ref, values: *const Ref, count: isize, callbacks: *const c_void) -> Ref;
    fn CFRelease(object: Ref);
}

#[link(name = "CoreServices", kind = "framework")]
extern "C" {
    fn FSEventStreamCreate(allocator: Ref, callback: Callback, context: *const Context, paths: Ref, since: u64, latency: f64, flags: u32) -> Ref;
    fn FSEventStreamSetDispatchQueue(stream: Ref, queue: Ref);
    fn FSEventStreamStart(stream: Ref) -> u8;
    fn FSEventStreamStop(stream: Ref);
    fn FSEventStreamInvalidate(stream: Ref);
    fn FSEventStreamRelease(stream: Ref);
    fn FSEventsGetCurrentEventId() -> u64;
}

extern "C" {
    fn dispatch_queue_create(label: *const c_char, attributes: Ref) -> Ref;
    fn dispatch_get_global_queue(class: isize, flags: usize) -> Ref;
    fn dispatch_set_target_queue(queue: Ref, target: Ref);
}

const UTF8: u32 = 0x0800_0100;
const QOS_UTILITY: isize = 0x11;
// The first change is told at once, and the ones that follow in the next two seconds together.
const NO_DEFER: u32 = 0x02;
const LATENCY: f64 = 2.0;
// Set when macOS lost track, or merged many changes into one for the folder that holds them.
const MUST_SCAN_SUBDIRS: u32 = 0x01;

struct Listener {
    tell: Box<dyn Fn(Vec<Change>) + Send + Sync>,
    // The last change heard, to carry on from.
    last: AtomicU64,
}

extern "C" fn heard(_stream: Ref, info: *mut c_void, count: usize, paths: *const *const c_char, flags: *const u32, ids: *const u64) {
    // A panic must not cross back into macOS.
    let _ = std::panic::catch_unwind(|| {
        // SAFETY: `info` is the listener leaked in `Watcher::new`, and macOS passes `count` paths and flags that live for this call.
        let changes = unsafe {
            (0..count)
                .map(|index| Change {
                    path: CStr::from_ptr(*paths.add(index)).to_string_lossy().into_owned(),
                    deep: *flags.add(index) & MUST_SCAN_SUBDIRS != 0,
                })
                .collect()
        };
        let listener = unsafe { &*(info as *const Listener) };
        if count > 0 {
            // SAFETY: as above, there are `count` ids.
            listener.last.fetch_max(unsafe { *ids.add(count - 1) }, Ordering::SeqCst);
        }
        (listener.tell)(changes);
    });
}

/// Hears about changes under one folder while it is on.
pub struct Watcher {
    root: CString,
    listener: &'static Listener,
    queue: Ref,
    stream: Option<Ref>,
}

// SAFETY: the pointers are only used through `&mut self`, and macOS allows these calls from any thread.
unsafe impl Send for Watcher {}

impl Watcher {
    /// `tell` is called on a low priority queue. There is one watcher for as long as Spaera runs, so it is never freed.
    pub fn new(root: &str, tell: impl Fn(Vec<Change>) + Send + Sync + 'static) -> Self {
        let listener: &'static Listener = Box::leak(Box::new(Listener { tell: Box::new(tell), last: AtomicU64::new(0) }));
        // SAFETY: the label outlives the call, and the global queue always exists.
        let queue = unsafe {
            let queue = dispatch_queue_create(c"stow-watch".as_ptr(), std::ptr::null());
            dispatch_set_target_queue(queue, dispatch_get_global_queue(QOS_UTILITY, 0));
            listener.last.store(FSEventsGetCurrentEventId(), Ordering::SeqCst);
            queue
        };
        Self { root: CString::new(root).unwrap_or_default(), listener, queue, stream: None }
    }

    pub fn set(&mut self, on: bool) {
        match (on, self.stream) {
            (true, None) => self.stream = self.start(),
            (false, Some(stream)) => {
                self.stream = None;
                // SAFETY: `stream` came from `start` and is not used again.
                unsafe {
                    FSEventStreamStop(stream);
                    FSEventStreamInvalidate(stream);
                    FSEventStreamRelease(stream);
                }
            }
            _ => {}
        }
    }

    fn start(&self) -> Option<Ref> {
        // SAFETY: every pointer handed over outlives the call that takes it, and the listener is never freed.
        unsafe {
            let path = CFStringCreateWithCString(std::ptr::null(), self.root.as_ptr(), UTF8);
            if path.is_null() {
                return None;
            }
            let paths = CFArrayCreate(std::ptr::null(), &path, 1, std::ptr::addr_of!(kCFTypeArrayCallBacks));
            let info = self.listener as *const Listener as *mut c_void;
            let context = Context { version: 0, info, retain: std::ptr::null(), release: std::ptr::null(), describe: std::ptr::null() };
            let since = self.listener.last.load(Ordering::SeqCst);
            let stream = FSEventStreamCreate(std::ptr::null(), heard, &context, paths, since, LATENCY, NO_DEFER);
            CFRelease(paths);
            CFRelease(path);
            if stream.is_null() {
                return None;
            }
            FSEventStreamSetDispatchQueue(stream, self.queue);
            if FSEventStreamStart(stream) == 0 {
                FSEventStreamInvalidate(stream);
                FSEventStreamRelease(stream);
                return None;
            }
            Some(stream)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    // Keeps changing a folder until the watcher tells about it, since the stream takes a moment to start.
    fn heard_soon(receiver: &mpsc::Receiver<Vec<Change>>, wanted: &str, mut change: impl FnMut(u32)) -> bool {
        let deadline = Instant::now() + Duration::from_secs(25);
        let mut round = 0;
        while Instant::now() < deadline {
            round += 1;
            change(round);
            let until = Instant::now() + Duration::from_secs(3);
            while let Ok(changes) = receiver.recv_timeout(until.saturating_duration_since(Instant::now())) {
                if changes.iter().any(|change| crate::changes::plain(&change.path) == wanted) {
                    return true;
                }
            }
        }
        false
    }

    #[test]
    fn hears_changes_while_on_and_what_it_missed_while_off() {
        let folder = std::env::temp_dir().join(format!("spaera-watch-{}", std::process::id()));
        for name in ["on", "off"] {
            std::fs::create_dir_all(folder.join(name)).unwrap();
        }
        let real = std::fs::canonicalize(&folder).unwrap().to_string_lossy().into_owned();
        let (sender, receiver) = mpsc::sync_channel(10_000);
        let mut watcher = Watcher::new("/", move |changes| {
            let _ = sender.try_send(changes);
        });
        watcher.set(true);
        assert!(heard_soon(&receiver, &format!("{real}/on"), |round| std::fs::write(folder.join(format!("on/{round}")), b"new").unwrap()));
        watcher.set(false);
        std::thread::sleep(Duration::from_secs(1));
        while receiver.try_recv().is_ok() {}
        std::fs::write(folder.join("off/missed"), b"new").unwrap();
        assert!(receiver.recv_timeout(Duration::from_secs(4)).is_err());
        watcher.set(true);
        assert!(heard_soon(&receiver, &format!("{real}/off"), |_| {}));
        watcher.set(false);
        let _ = std::fs::remove_dir_all(&folder);
    }
}
