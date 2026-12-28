#[cfg(not(target_os = "macos"))]
compile_error!("Spaera runs on macOS.");

mod activity;
mod assistant;
mod bin;
mod bridge;
mod catalog;
mod changes;
mod classify;
mod commands;
mod demo;
mod devtools;
mod describe;
mod disk;
mod exec;
mod guard;
mod icons;
mod info;
mod items;
mod gathered;
mod leftovers;
mod mcp;
mod menu;
mod menubar;
mod model;
mod paths;
mod scanner;
mod store;
mod suggest;
mod systemdata;
mod updates;
mod vault;
mod version;
mod volume;
mod watch;
mod window;
mod worktrees;

use std::sync::{Arc, Mutex};

use tauri::{Manager, RunEvent};

use crate::activity::Activity;
use crate::demo::is_demo;
use crate::devtools::DevTools;
use crate::icons::Icons;
use crate::mcp::Claude;
use crate::menubar::MenuBar;
use crate::scanner::Scanner;
use crate::store::{Db, Store};
use crate::updates::Updates;
use crate::worktrees::Worktrees;
use crate::window::{apply_theme, background, data_dir, install_icon, system_dark};

pub struct AppState {
    pub scanner: Scanner,
    pub icons: Arc<Icons>,
    pub updates: Arc<Mutex<Updates>>,
    pub activity: Arc<Activity>,
    pub devtools: Arc<DevTools>,
    pub worktrees: Arc<Worktrees>,
    pub menubar: Arc<MenuBar>,
    pub claude: Arc<Claude>,
    db: Db,
}

/// `Spaera --mcp`, which Claude runs: a pipe to the running app. See bridge.rs.
pub fn run_mcp() {
    bridge::run()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            menubar::show_main(app);
        }))
        // With the menu bar item on, closing the window keeps Spaera running there. Open Spaera or the Dock icon brings it back.
        .on_window_event(|window, event| {
            if let (tauri::WindowEvent::Focused(front), "main") = (event, window.label()) {
                if let Some(state) = window.app_handle().try_state::<AppState>() {
                    state.scanner.in_front(*front);
                }
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let kept = window.app_handle().try_state::<AppState>().is_some_and(|state| state.menubar.prefs().shown);
                if kept {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            let dir = data_dir(app.handle());
            std::fs::create_dir_all(&dir).map_err(|error| -> Box<dyn std::error::Error> { Box::new(error) })?;
            let store = Store::open(&dir.join("stow.sqlite")).map_err(|error| -> Box<dyn std::error::Error> { error.into() })?;
            let saved = if is_demo() { None } else { store.read_scan() };
            let db = Db::new(store);
            let activity = Activity::new(app.handle().clone());
            let scanner = Scanner::new(app.handle().clone(), db.clone(), activity.clone());
            if let Some(saved) = saved {
                scanner.hydrate(saved.items);
            }
            if is_demo() {
                scanner.ready();
            } else {
                let scanner = scanner.clone();
                let db = db.clone();
                // Folder requests wait for this, so it must say ready even if a saved row cannot be read.
                std::thread::spawn(move || {
                    let alone = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| db.read(|store| store.read_left_alone()))).unwrap_or_default();
                    scanner.load_left_alone(alone);
                    let parts = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| db.read(|store| store.read_parts()))).unwrap_or_default();
                    scanner.load_parts(parts);
                    let folders = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| db.read(|store| store.read_folders()))).unwrap_or_default();
                    scanner.hydrate_folders(folders);
                    scanner.ready();
                    scanner.follow();
                });
            }
            let icons = Arc::new(Icons::new());
            let warming = icons.clone();
            std::thread::spawn(move || warming.warm());
            let menubar = MenuBar::new(app.handle().clone(), db.clone());
            let claude = Claude::new(app.handle().clone(), db.clone());
            claude.listen();
            app.manage(AppState {
                scanner,
                icons,
                updates: Arc::new(Mutex::new(Updates::new())),
                activity,
                devtools: Arc::new(DevTools::new()),
                worktrees: Arc::new(Worktrees::new()),
                menubar,
                claude,
                db,
            });
            menu::install_menu(app.handle())?;
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_background_color(Some(background(system_dark())));
                let _ = apply_theme(&window, "system");
            }
            install_icon(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::meta,
            commands::get_volume,
            commands::load_scan,
            commands::empty_trash,
            commands::scan,
            commands::reveal,
            commands::trash,
            commands::trash_many,
            commands::open_folder,
            commands::refresh_folder,
            commands::go_to,
            commands::pick_folder,
            commands::suggested_folders,
            commands::info,
            commands::set_theme,
            commands::check_update,
            commands::download_update,
            commands::install_update,
            commands::open_release_page,
            commands::open_help,
            commands::open_plus,
            commands::file_icons,
            commands::ask,
            commands::activity,
            commands::dev_tools,
            commands::clean_dev_tool,
            commands::worktrees,
            commands::remove_worktree,
            commands::reveal_worktree,
            commands::moved,
            commands::put_back,
            commands::left_alone,
            commands::set_left_alone,
            commands::menu_bar,
            commands::set_menu_bar,
            commands::set_ready_bytes,
            commands::system_data,
            commands::remote_vault,
            commands::notify_machine_low,
            commands::set_remote_vault,
            commands::claude,
            commands::set_claude,
            commands::add_claude_desktop,
            commands::claude_answer,
        ])
        .build(tauri::generate_context!())
        .expect("error while running Spaera")
        .run(|app, event| {
            if let RunEvent::Reopen { .. } = event {
                menubar::show_main(app);
            }
            if matches!(event, RunEvent::Exit) {
                if let Some(state) = app.try_state::<AppState>() {
                    state.scanner.stop();
                    state.icons.stop();
                    state.devtools.stop();
                    state.worktrees.stop();
                    state.claude.stop();
                }
            }
        });
}
