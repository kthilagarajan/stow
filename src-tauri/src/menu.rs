use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager};

use crate::model::app_version;

pub fn install_menu(app: &AppHandle) -> tauri::Result<()> {
    let check = MenuItem::with_id(app, "check-updates", "Check for Updates…", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?;
    let about = PredefinedMenuItem::about(
        app,
        None,
        Some(AboutMetadata {
            name: Some("Spaera".into()),
            version: Some(app_version()),
            copyright: Some("Scanning stays on this Mac.".into()),
            ..Default::default()
        }),
    )?;
    let app_menu = Submenu::with_items(
        app,
        "Spaera",
        true,
        &[
            &about,
            &check,
            &PredefinedMenuItem::separator(app)?,
            &settings,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;
    let help_item = MenuItem::with_id(app, "help", "Spaera Help", true, Some("CmdOrCtrl+Shift+/"))?;
    let help = Submenu::with_items(app, "Help", true, &[&help_item])?;
    let menu = Menu::with_items(app, &[&app_menu, &edit, &window, &help])?;
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| {
        let name = match event.id().as_ref() {
            "help" => return open_help(),
            "check-updates" => "update:requested",
            "settings" => "settings:requested",
            _ => return,
        };
        if let Some(window) = app.get_webview_window("main") {
            // Both open a dialog, which nobody would see in a window closed into the menu bar.
            crate::menubar::show_main(app);
            let _ = window.emit(name, ());
        }
    });
    Ok(())
}

/// The help page on Spaera's website. Fixed here, so the window can only ask for this one page.
const HELP_URL: &str = "https://spaera.manymagic.com/help/";

pub fn open_help() {
    let _ = std::process::Command::new("open").arg(HELP_URL).spawn();
}

// Spaera Plus: the page with prices and checkout. The window can only ask for this fixed address.
// A test build (STOW_PLUS_URL set at build time) opens the test site, whose checkout charges nothing.
const PLUS_URL: &str = match option_env!("STOW_PLUS_URL") {
    Some(url) if !url.is_empty() => url,
    _ => "https://spaera.manymagic.com/plus/",
};

pub fn open_plus() {
    let _ = std::process::Command::new("open").arg(PLUS_URL).spawn();
}
