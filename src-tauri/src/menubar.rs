use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, Wry};

use crate::model::VolumeInfo;
use crate::store::Db;

const TRAY_ID: &str = "stow-menu-bar";
const CHECK_EVERY: Duration = Duration::from_secs(5 * 60);
// The low-space choices Settings offers, in GB. Zero is off.
const ALERT_CHOICES: [u64; 4] = [0, 10, 20, 50];
const PREFS_KEY: &str = "menu-bar";

/// The menu bar item and the low-space note. Both read free space here, in Rust, so they work while the window is closed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuBarPrefs {
    pub shown: bool,
    // Notify once when free space drops under this many GB. Zero is off.
    pub alert_gb: u64,
}

impl Default for MenuBarPrefs {
    fn default() -> Self {
        Self { shown: false, alert_gb: 10 }
    }
}

struct Items {
    free: MenuItem<Wry>,
    ready: MenuItem<Wry>,
}

pub struct MenuBar {
    app: AppHandle,
    db: Db,
    prefs: Mutex<MenuBarPrefs>,
    items: Mutex<Option<Items>>,
    volume: Mutex<Option<VolumeInfo>>,
    // What the window last said is safe to delete.
    ready: AtomicU64,
    // Set once the note went out, so it goes out once until space recovers.
    warned: AtomicBool,
}

impl MenuBar {
    pub fn new(app: AppHandle, db: Db) -> Arc<Self> {
        let saved = db.read(|store| store.read_setting(PREFS_KEY));
        let prefs = saved.and_then(|raw| serde_json::from_str::<MenuBarPrefs>(&raw).ok()).map(valid).unwrap_or_default();
        let bar = Arc::new(Self {
            app,
            db,
            prefs: Mutex::new(prefs),
            items: Mutex::new(None),
            volume: Mutex::new(None),
            ready: AtomicU64::new(0),
            warned: AtomicBool::new(false),
        });
        bar.apply();
        let watcher = Arc::downgrade(&bar);
        std::thread::Builder::new()
            .name("stow-free-space".to_string())
            .spawn(move || loop {
                let Some(bar) = watcher.upgrade() else { return };
                bar.refresh();
                drop(bar);
                std::thread::sleep(CHECK_EVERY);
            })
            .ok();
        bar
    }

    pub fn prefs(&self) -> MenuBarPrefs {
        *lock(&self.prefs)
    }

    pub fn set_prefs(self: &Arc<Self>, prefs: MenuBarPrefs) -> MenuBarPrefs {
        let prefs = valid(prefs);
        *lock(&self.prefs) = prefs;
        if let Ok(raw) = serde_json::to_string(&prefs) {
            self.db.write(move |store| store.write_setting(PREFS_KEY, &raw));
        }
        self.warned.store(false, Ordering::SeqCst);
        self.apply();
        let bar = self.clone();
        std::thread::spawn(move || bar.refresh());
        prefs
    }

    pub fn ready(&self) -> u64 {
        self.ready.load(Ordering::SeqCst)
    }

    pub fn set_ready(&self, bytes: u64) {
        self.ready.store(bytes, Ordering::SeqCst);
        self.show_numbers();
    }

    // Adds or removes the menu bar item to match the setting.
    fn apply(&self) {
        let shown = self.prefs().shown;
        let mut items = lock(&self.items);
        if shown && items.is_none() {
            *items = build_tray(&self.app).ok();
        } else if !shown && items.is_some() {
            *items = None;
            let _ = self.app.remove_tray_by_id(TRAY_ID);
        }
        drop(items);
        self.show_numbers();
    }

    /// A newer reading of the disk, from here or from the window, so both show the same number.
    pub fn note_volume(&self, volume: VolumeInfo) {
        *lock(&self.volume) = Some(volume);
        self.show_numbers();
    }

    pub fn has_volume(&self) -> bool {
        lock(&self.volume).is_some()
    }

    fn refresh(&self) {
        let Ok(volume) = crate::volume::read_volume() else { return };
        let free = volume.free_bytes;
        let name = volume.name.clone();
        self.note_volume(volume);
        self.maybe_warn(free, &name);
    }

    fn show_numbers(&self) {
        let volume = lock(&self.volume).clone();
        let ready = self.ready.load(Ordering::SeqCst);
        // Menu changes wait for the main thread, so no lock is held while they happen.
        let Some((free, ready_item)) = lock(&self.items).as_ref().map(|items| (items.free.clone(), items.ready.clone())) else { return };
        if let Some(volume) = volume {
            let _ = free.set_text(format!("{} free of {}", format_bytes(volume.free_bytes), format_bytes(volume.total_bytes)));
            if let Some(tray) = self.app.tray_by_id(TRAY_ID) {
                let _ = tray.set_title(Some(format!("{} free", format_bytes(volume.free_bytes))));
                let _ = tray.set_tooltip(Some(format!("{} free on {}", format_bytes(volume.free_bytes), volume.name)));
            }
        }
        let _ = ready_item.set_text(if ready > 0 { format!("{} is safe to delete", format_bytes(ready)) } else { "Nothing safe to delete on the last scan".to_string() });
    }

    fn maybe_warn(&self, free: u64, name: &str) {
        if crate::demo::is_demo() {
            return;
        }
        let limit = self.prefs().alert_gb.saturating_mul(1_000_000_000);
        if limit == 0 {
            return;
        }
        if free >= limit.saturating_add(2_000_000_000) {
            self.warned.store(false, Ordering::SeqCst);
            return;
        }
        if free >= limit || self.warned.swap(true, Ordering::SeqCst) {
            return;
        }
        let ready = self.ready.load(Ordering::SeqCst);
        let body = if ready > 0 {
            format!("Spaera’s last scan found {} that is safe to delete.", format_bytes(ready))
        } else {
            "Open Spaera to see what is taking the space.".to_string()
        };
        notify(&format!("{} left on {}", format_bytes(free), name), &body);
    }
}

// Machines: a paired machine dropped under the level set in Settings › Machines. Rust words the note
// so the window can only choose which machine, never what it says.
pub fn notify_machine_low(name: &str, free: u64) {
    let name: String = name.chars().filter(|c| !c.is_control()).take(64).collect();
    let name = if name.trim().is_empty() { "A paired machine".to_string() } else { name };
    notify(&format!("{} left on {}", format_bytes(free), name), "Open Spaera to see what can go, or set a scheduled cleanup for it.");
}

// A plain macOS notification under Spaera's name. Nothing in it leaves the Mac.
fn notify(title: &str, body: &str) {
    let _ = mac_notification_sys::set_application("com.webtkdev.stow");
    let _ = mac_notification_sys::send_notification(title, None, body, None);
}

fn build_tray(app: &AppHandle) -> tauri::Result<Items> {
    let free = MenuItem::with_id(app, "tray-free", "Reading the disk…", false, None::<&str>)?;
    let ready = MenuItem::with_id(app, "tray-ready", "Nothing safe to delete on the last scan", false, None::<&str>)?;
    let open = MenuItem::with_id(app, "tray-open", "Open Spaera", true, None::<&str>)?;
    let scan = MenuItem::with_id(app, "tray-scan", "Scan Again", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tray-quit", "Quit Spaera", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[&free, &ready, &PredefinedMenuItem::separator(app)?, &open, &scan, &PredefinedMenuItem::separator(app)?, &quit],
    )?;
    TrayIconBuilder::with_id(TRAY_ID)
        .title("Spaera")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray-open" => show_main(app),
            // Demo mode never reads the real disk.
            "tray-scan" if crate::demo::is_demo() => {}
            "tray-scan" => {
                if let Some(state) = app.try_state::<crate::AppState>() {
                    let scanner = state.scanner.clone();
                    tauri::async_runtime::spawn(async move {
                        scanner.start().await;
                    });
                }
            }
            "tray-quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(Items { free, ready })
}

/// Brings the window back, after it was closed into the menu bar or hidden.
pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn valid(prefs: MenuBarPrefs) -> MenuBarPrefs {
    let alert_gb = if ALERT_CHOICES.contains(&prefs.alert_gb) { prefs.alert_gb } else { MenuBarPrefs::default().alert_gb };
    MenuBarPrefs { alert_gb, ..prefs }
}

/// Sizes the way the window words them: decimal units, fewer digits as numbers grow.
pub fn format_bytes(bytes: u64) -> String {
    const UNITS: [&str; 5] = ["bytes", "KB", "MB", "GB", "TB"];
    if bytes == 0 {
        return "0 KB".to_string();
    }
    if bytes < 1000 {
        return format!("{bytes} bytes");
    }
    let exp = ((bytes as f64).log10() / 3.0).floor().min(4.0) as usize;
    let value = bytes as f64 / 1000f64.powi(exp as i32);
    let digits = if exp >= 3 { 1 } else if value >= 100.0 { 0 } else if value >= 10.0 { 1 } else { 2 };
    let text = format!("{value:.digits$}");
    let text = if text.contains('.') { text.trim_end_matches('0').trim_end_matches('.').to_string() } else { text };
    format!("{text} {}", UNITS[exp])
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poison| poison.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_read_like_the_window() {
        assert_eq!(format_bytes(0), "0 KB");
        assert_eq!(format_bytes(512), "512 bytes");
        assert_eq!(format_bytes(1_500_000), "1.5 MB");
        assert_eq!(format_bytes(212_400_000_000), "212.4 GB");
        assert_eq!(format_bytes(8_000_000_000), "8 GB");
        assert_eq!(format_bytes(1_000_000_000_000), "1 TB");
    }

    #[test]
    fn unknown_alert_levels_fall_back() {
        assert_eq!(valid(MenuBarPrefs { shown: true, alert_gb: 7 }), MenuBarPrefs { shown: true, alert_gb: 10 });
        assert_eq!(valid(MenuBarPrefs { shown: false, alert_gb: 0 }), MenuBarPrefs { shown: false, alert_gb: 0 });
    }
}
