mod gateway;
mod pet_host;
mod shell_host;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use agentos_agent_core::check_permission;
use agentos_config::{allow_external_url, updater_enabled as updater_is_enabled, WindowAction};
use agentos_shared::ApprovalPolicy;
use agentos_sidecar::{on_sidecar_crash, PendingAction, SidecarProcess, SidecarSpec};
use agentos_tools::{AGENT_DISPLAY_HEIGHT, AGENT_DISPLAY_WIDTH};
use serde::Serialize;
use tauri::Manager;

struct SidecarState {
    child: Option<SidecarProcess>,
    pending: Vec<PendingAction>,
}

#[derive(Serialize)]
struct DesktopCapabilities {
    agent_display_width: u32,
    agent_display_height: u32,
    rust_permissions: bool,
    host: &'static str,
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
        host: "tauri",
    }
}

fn sidecar_script() -> PathBuf {
    let playwright = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../sidecar/playwright.mjs");
    if playwright.exists() {
        playwright
    } else {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../sidecar/hello.mjs")
    }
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
    let proc = SidecarProcess::spawn(&SidecarSpec::node_hello(sidecar_script()))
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
fn sidecar_rpc(
    state: tauri::State<'_, Mutex<SidecarState>>,
    method: String,
    params: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let mut guard = state.lock().map_err(|e| e.to_string())?;
    if guard.child.is_none() {
        return Err("sidecar not started".into());
    }
    if matches!(method.as_str(), "click" | "type" | "navigate" | "fill") {
        guard.pending.push(PendingAction {
            id: uuid::Uuid::new_v4().to_string(),
            tool_name: method.clone(),
            mutating: true,
        });
    }
    guard
        .child
        .as_mut()
        .ok_or_else(|| "sidecar not started".to_string())?
        .request_json(&method, params)
        .map_err(|e| e.to_string())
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

pub(crate) fn open_external_url(url: String) -> Result<(), String> {
    if !allow_external_url(&url) {
        // Still allow http(s) without credentials for OAuth / docs.
        let parsed = url::Url::parse(&url).map_err(|e| e.to_string())?;
        if !matches!(parsed.scheme(), "http" | "https")
            || !parsed.username().is_empty()
            || parsed.password().is_some()
        {
            return Err("external url is not allowed".into());
        }
    }
    #[cfg(windows)]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &url])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    open_external_url(url)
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

#[tauri::command]
fn platform() -> String {
    std::env::consts::OS.to_string()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(Mutex::new(SidecarState {
            child: None,
            pending: Vec::new(),
        }))
        .manage(Arc::new(gateway::GatewayState::new()))
        .setup(|app| {
            let pet = pet_host::PetState::load(app.handle())?;
            app.manage(pet);
            if let Err(err) = shell_host::install_tray(app) {
                eprintln!("tray setup skipped: {err}");
            }
            let _ = shell_host::register_default_shortcut(app.handle());
            // Auto-start Playwright sidecar when Node is available.
            if let Ok(mut guard) = app.state::<Mutex<SidecarState>>().lock() {
                if guard.child.is_none() {
                    match SidecarProcess::spawn(&SidecarSpec::node_hello(sidecar_script())) {
                        Ok(proc) => guard.child = Some(proc),
                        Err(err) => eprintln!("sidecar start skipped: {err}"),
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            agentos_capabilities,
            platform,
            sidecar_start,
            sidecar_health,
            sidecar_rpc,
            sidecar_crash_reset,
            window_control,
            open_external,
            updater_enabled,
            gateway::api_request,
            gateway::gateway_connect,
            gateway::gateway_update_token,
            gateway::gateway_restore,
            gateway::gateway_send,
            gateway::gateway_disconnect,
            gateway::set_local_policy,
            gateway::reply_local_exec,
            gateway::connector_connect,
            gateway::vnc_open,
            gateway::vnc_send,
            gateway::vnc_close,
            pet_host::pet_get_settings,
            pet_host::pet_update_settings,
            pet_host::pet_set_context,
            pet_host::pet_update_recent_prompt,
            pet_host::pet_set_expanded,
            pet_host::pet_set_interactive,
            pet_host::pet_drag_start,
            pet_host::pet_drag_move,
            pet_host::pet_drag_end,
            pet_host::pet_focus_main,
            pet_host::pet_focus_task,
            pet_host::pet_reset_position,
            pet_host::pet_open_settings,
            pet_host::pet_settings_opened,
            pet_host::pet_submit,
            pet_host::pet_add_attachment,
            pet_host::pet_decide,
            pet_host::pet_local_decision,
            pet_host::pet_notify,
            shell_host::shell_notify,
            shell_host::shell_set_autostart,
            shell_host::shell_autostart_enabled,
            shell_host::restart_to_update,
            shell_host::set_native_theme,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
