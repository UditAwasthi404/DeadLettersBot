//! Tray, notifications, global shortcut, and autostart helpers for the Tauri host.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Runtime};

static AUTOSTART: AtomicBool = AtomicBool::new(false);

pub fn set_autostart(enabled: bool) {
    AUTOSTART.store(enabled, Ordering::SeqCst);
    // Platform registration is best-effort; Windows Run key when available.
    #[cfg(windows)]
    {
        let _ = set_windows_autostart(enabled);
    }
    let _ = enabled;
}

pub fn autostart_enabled() -> bool {
    AUTOSTART.load(Ordering::SeqCst)
}

#[cfg(windows)]
fn set_windows_autostart(enabled: bool) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe_str = exe.display().to_string().replace('\'', "''");
    let script = if enabled {
        format!(
            "New-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'AgentOSKitty' -Value '{exe_str}' -PropertyType String -Force | Out-Null"
        )
    } else {
        "Remove-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'AgentOSKitty' -ErrorAction SilentlyContinue".into()
    };
    std::process::Command::new("powershell")
        .args(["-NoProfile", "-Command", &script])
        .creation_flags(0x08000000)
        .status()
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn notify(app: &AppHandle, title: &str, body: &str) -> Result<(), String> {
    let _ = app.emit(
        "shell:notification",
        serde_json::json!({ "title": title, "body": body }),
    );
    // Always surface through the pet event bus so UI can render when OS toast is unavailable.
    let _ = app.emit(
        "pet:event",
        serde_json::json!({
            "type": "notice",
            "notice": {
                "id": uuid::Uuid::new_v4().to_string(),
                "kind": "info",
                "title": title,
                "summary": body,
                "transient": true
            },
            "queuedCount": 1
        }),
    );
    Ok(())
}

pub fn install_tray<R: Runtime>(app: &tauri::App<R>) -> Result<(), String> {
    let show = MenuItem::with_id(app, "show", "Show Kitty", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let settings = MenuItem::with_id(app, "settings", "Pet settings", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>).map_err(|e| e.to_string())?;
    let menu = Menu::with_items(app, &[&show, &settings, &quit]).map_err(|e| e.to_string())?;

    let handle = app.handle().clone();
    TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("Nimbus Kitty")
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "show" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
            "settings" => {
                let _ = app.emit("pet:open-settings", ());
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(move |_tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                if let Some(win) = handle.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
        })
        .build(app)
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn register_default_shortcut(app: &AppHandle) -> Result<(), String> {
    // Global shortcuts require tauri-plugin-global-shortcut at runtime.
    // Emit a shell event so the renderer can fall back to in-app capture.
    let _ = app.emit(
        "shell:shortcut-ready",
        serde_json::json!({ "shortcut": "Ctrl+Shift+Space" }),
    );
    Ok(())
}

#[tauri::command]
pub fn shell_notify(app: AppHandle, title: String, body: String) -> Result<(), String> {
    notify(&app, &title, &body)
}

#[tauri::command]
pub fn shell_set_autostart(enabled: bool) -> Result<(), String> {
    set_autostart(enabled);
    Ok(())
}

#[tauri::command]
pub fn shell_autostart_enabled() -> bool {
    autostart_enabled()
}

#[tauri::command]
pub fn restart_to_update() -> Result<(), String> {
    if !agentos_config::updater_enabled() {
        return Err("updater disabled until a signed Tauri release is configured".into());
    }
    Err("signed updater payload not configured".into())
}

#[tauri::command]
pub fn set_native_theme(_theme: String) -> Result<(), String> {
    Ok(())
}
