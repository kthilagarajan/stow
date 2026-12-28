//! Asks macOS which folders change (FSEvents), so the window can follow what happens in Finder, Terminal and other apps.
//! It only hears folder names, from this Mac, while Spaera runs. Nothing is written down.

use std::ffi::{c_char, c_void, CStr, CString};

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
    static kCFRunLoopDefaultMode: Ref;
    static kCFTypeArrayCallBacks: c_void;
    fn CFStringCreateWithCString(allocator: Ref, text: *const c_char, encoding: u32) -> Ref;
    fn CFArrayCreate(allocator: Ref, values: *const Ref, count: isize, callbacks: *const c_void) -> Ref;
    fn CFRunLoopGetCurrent() -> Ref;
    fn CFRunLoopRun();
}

#[link(name = "CoreServices", kind = "framework")]
extern "C" {
    fn FSEventStreamCreate(allocator: Ref, callback: Callback, context: *const Context, paths: Ref, since: u64, latency: f64, flags: u32) -> Ref;
    fn FSEventStreamScheduleWithRunLoop(stream: Ref, run_loop: Ref, mode: Ref);
    fn FSEventStreamStart(stream: Ref) -> u8;
}

const UTF8: u32 = 0x0800_0100;
const SINCE_NOW: u64 = u64::MAX;
// The first change is told at once, and the ones that follow in the same second together.
const NO_DEFER: u32 = 0x02;
const LATENCY: f64 = 1.0;
// Set when macOS lost track, or merged many changes into one for the folder that holds them.
const MUST_SCAN_SUBDIRS: u32 = 0x01;

type Listener = Box<dyn Fn(Vec<Change>) + Send>;

extern "C" fn heard(_stream: Ref, info: *mut c_void, count: usize, paths: *const *const c_char, flags: *const u32, _ids: *const u64) {
    // A panic must not cross back into macOS.
    let _ = std::panic::catch_unwind(|| {
        // SAFETY: `info` is the listener leaked in `watch`, and macOS passes `count` paths and flags that live for this call.
        let changes = unsafe {
            (0..count)
                .map(|index| Change {
                    path: CStr::from_ptr(*paths.add(index)).to_string_lossy().into_owned(),
                    deep: *flags.add(index) & MUST_SCAN_SUBDIRS != 0,
                })
                .collect()
        };
        let listener = unsafe { &*(info as *const Listener) };
        listener(changes);
    });
}

/// Calls `listener` with the folders that change under `root`, on a thread of its own, for as long as Spaera runs.
pub fn watch(root: &str, listener: impl Fn(Vec<Change>) + Send + 'static) {
    let Ok(root) = CString::new(root) else { return };
    let listener: Listener = Box::new(listener);
    let _ = std::thread::Builder::new().name("stow-watch".to_string()).spawn(move || {
        // Never freed: the stream lives as long as the app.
        let info = Box::into_raw(Box::new(listener)) as *mut c_void;
        // SAFETY: every pointer handed over outlives the call that takes it, and the stream stays on this thread's run loop.
        unsafe {
            let path = CFStringCreateWithCString(std::ptr::null(), root.as_ptr(), UTF8);
            if path.is_null() {
                return;
            }
            let paths = CFArrayCreate(std::ptr::null(), &path, 1, std::ptr::addr_of!(kCFTypeArrayCallBacks));
            let context = Context { version: 0, info, retain: std::ptr::null(), release: std::ptr::null(), describe: std::ptr::null() };
            let stream = FSEventStreamCreate(std::ptr::null(), heard, &context, paths, SINCE_NOW, LATENCY, NO_DEFER);
            if stream.is_null() {
                return;
            }
            FSEventStreamScheduleWithRunLoop(stream, CFRunLoopGetCurrent(), kCFRunLoopDefaultMode);
            if FSEventStreamStart(stream) != 0 {
                CFRunLoopRun();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    #[test]
    fn hears_about_a_new_file() {
        let folder = std::env::temp_dir().join(format!("spaera-watch-{}", std::process::id()));
        std::fs::create_dir_all(folder.join("inside")).unwrap();
        let real = std::fs::canonicalize(&folder).unwrap().to_string_lossy().into_owned();
        let (sender, receiver) = mpsc::channel();
        watch("/", move |changes| {
            let _ = sender.send(changes);
        });
        let deadline = Instant::now() + Duration::from_secs(20);
        let mut heard = false;
        let mut round = 0;
        // The stream takes a moment to start, so the folder keeps changing until it is heard.
        while !heard && Instant::now() < deadline {
            round += 1;
            std::fs::write(folder.join("inside").join(format!("{round}.txt")), b"new").unwrap();
            while let Ok(changes) = receiver.recv_timeout(Duration::from_millis(500)) {
                heard |= changes.iter().any(|change| crate::changes::plain(&change.path) == format!("{real}/inside"));
                if heard {
                    break;
                }
            }
        }
        let _ = std::fs::remove_dir_all(&folder);
        assert!(heard);
    }
}
