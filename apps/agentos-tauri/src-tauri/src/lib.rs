use std::path::PathBuf;
use std::sync::Mutex;

use agentos_agent_core::check_permission;
use agentos_config::{allow_external_url, updater_enabled as updater_is_enabled, WindowAction};
use agentos_shared::ApprovalPolicy;
use agentos_sidecar::{on_sidecar_crash, PendingAction, SidecarProcess, SidecarSpec};
use agentos_tools::{AGENT_DISPLAY_HEIGHT, AGENT_DISPLAY_WIDTH};
use serde::Serialize;

struct SidecarState {
    child: Option<SidecarProcess>,
    pending: Vec<PendingAction>,
}

#[derive(Serialize)]
struct DesktopCapabilities {
    agent_display_width: u32,
    agent_display_height: u32,
    rust_permissions: bool,
}

#[tauri::command]
fn agentos_capabilities() -> DesktopCapabilities {
    let _ = check_permission(
        "ReadFile",
        agentos_agent_core::STATIC_CATALOG,
        &ApprovalPolicy::default(),
    );
    DesktopCapabilities {
        agent_display_width: AGENT_DISPLAY_WIDTH,
        agent_display_height: AGENT_DISPLAY_HEIGHT,
        rust_permissions: true,
    }
}

fn hello_script() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../sidecar/hello.mjs")
}

#[tauri::command]
fn sidecar_start(state: tauri::State<'_, Mutex<SidecarState>>) -> Result<Vec<String>, String> {
    let mut guard = state.lock().map_err(|e| e.to_string())?;
    if guard.child.is_some() {
        return Ok(guard
            .child
            .as_ref()
            .map(|c| c.hello.capabilities.clone())
            .unwrap_or_default());
    }
    let proc = SidecarProcess::spawn(&SidecarSpec::node_hello(hello_script()))
        .map_err(|e| e.to_string())?;
    let caps = proc.hello.capabilities.clone();
    guard.child = Some(proc);
    Ok(caps)
}

#[tauri::command]
fn sidecar_health(state: tauri::State<'_, Mutex<SidecarState>>) -> Result<bool, String> {
    let mut guard = state.lock().map_err(|e| e.to_string())?;
    let child = guard.child.as_mut().ok_or("sidecar not started")?;
    child.request_health().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_control(window: tauri::Window, action: String) -> Result<(), String> {
    let action = match action.as_str() {
        "minimize" => WindowAction::Minimize,
        "maximize" => WindowAction::Maximize,
        "close" => WindowAction::Close,
        other => return Err(format!("unknown window action {other}")),
    };
    match action {
        WindowAction::Minimize => window.minimize().map_err(|e| e.to_string()),
        WindowAction::Maximize => {
            if window.is_maximized().unwrap_or(false) {
                window.unmaximize().map_err(|e| e.to_string())
            } else {
                window.maximize().map_err(|e| e.to_string())
            }
        }
        WindowAction::Close => window.hide().map_err(|e| e.to_string()),
    }
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    if !allow_external_url(&url) {
        return Err("external url is not on the allowlist".into());
    }
    #[cfg(windows)]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &url])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    {
        let _ = url;
    }
    Ok(())
}

#[tauri::command]
fn updater_enabled() -> bool {
    updater_is_enabled()
}

#[tauri::command]
fn sidecar_crash_reset(
    state: tauri::State<'_, Mutex<SidecarState>>,
) -> Result<Vec<String>, String> {
    let mut guard = state.lock().map_err(|e| e.to_string())?;
    if let Some(child) = guard.child.take() {
        drop(child);
    }
    let policy = on_sidecar_crash(std::mem::take(&mut guard.pending));
    Ok(policy.dropped.into_iter().map(|a| a.tool_name).collect())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(Mutex::new(SidecarState {
            child: None,
            pending: Vec::new(),
        }))
        .invoke_handler(tauri::generate_handler![
            agentos_capabilities,
            sidecar_start,
            sidecar_health,
            sidecar_crash_reset,
            window_control,
            open_external,
            updater_enabled
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
