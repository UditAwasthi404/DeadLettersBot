//! Nimbus Kitty pet window: settings, drag, IPC events, transparency helpers.

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use agentos_config::{accept_notice, clamp_pet, PetNotice, PetPoint as ConfigPoint, WorkArea};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PetSettings {
    pub enabled: bool,
    pub size: String,
    pub shortcut: String,
    pub sound: bool,
    pub do_not_disturb: bool,
    pub dnd_schedule_enabled: bool,
    pub dnd_start: String,
    pub dnd_end: String,
    pub launch_on_login: bool,
    pub notify_steps: bool,
    pub notify_done: bool,
    pub notify_failed: bool,
    pub notify_approvals: bool,
    pub notify_input: bool,
    pub recent_prompts: Vec<String>,
}

impl Default for PetSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            size: "M".into(),
            shortcut: "Ctrl+Shift+Space".into(),
            sound: false,
            do_not_disturb: false,
            dnd_schedule_enabled: false,
            dnd_start: "22:00".into(),
            dnd_end: "08:00".into(),
            launch_on_login: false,
            notify_steps: true,
            notify_done: true,
            notify_failed: true,
            notify_approvals: true,
            notify_input: true,
            recent_prompts: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct PetPositions {
    positions: std::collections::HashMap<String, PetPoint>,
    #[serde(default)]
    active_display_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PetPoint {
    pub x: f64,
    pub y: f64,
}

struct DragState {
    cursor: PetPoint,
    window: PetPoint,
}

pub struct PetState {
    settings: Mutex<PetSettings>,
    positions: Mutex<PetPositions>,
    agent_id: Mutex<String>,
    drag: Mutex<Option<DragState>>,
    last_seq: Mutex<u64>,
    data_dir: PathBuf,
}

impl PetState {
    pub fn load(app: &AppHandle) -> Result<Self, String> {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|e| e.to_string())?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let settings = read_settings(&dir.join("nimbus-kitty-settings.json"));
        let positions = read_positions(&dir.join("nimbus-kitty-positions.json"));
        Ok(Self {
            settings: Mutex::new(settings),
            positions: Mutex::new(positions),
            agent_id: Mutex::new(String::new()),
            drag: Mutex::new(None),
            last_seq: Mutex::new(0),
            data_dir: dir,
        })
    }

    fn save_settings(&self) -> Result<(), String> {
        let settings = self.settings.lock().map_err(|e| e.to_string())?;
        let body = serde_json::to_string_pretty(&*settings).map_err(|e| e.to_string())?;
        fs::write(self.data_dir.join("nimbus-kitty-settings.json"), body)
            .map_err(|e| e.to_string())
    }

    fn save_positions(&self) -> Result<(), String> {
        let positions = self.positions.lock().map_err(|e| e.to_string())?;
        let body = serde_json::to_string_pretty(&*positions).map_err(|e| e.to_string())?;
        fs::write(self.data_dir.join("nimbus-kitty-positions.json"), body)
            .map_err(|e| e.to_string())
    }
}

fn read_settings(path: &PathBuf) -> PetSettings {
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn read_positions(path: &PathBuf) -> PetPositions {
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn pet_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("pet")
        .ok_or_else(|| "pet window missing".into())
}

fn main_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("main")
        .ok_or_else(|| "main window missing".into())
}

#[tauri::command]
pub fn pet_get_settings(state: State<'_, PetState>) -> Result<PetSettings, String> {
    Ok(state.settings.lock().map_err(|e| e.to_string())?.clone())
}

#[tauri::command]
pub fn pet_update_settings(
    app: AppHandle,
    state: State<'_, PetState>,
    patch: Value,
) -> Result<PetSettings, String> {
    {
        let mut settings = state.settings.lock().map_err(|e| e.to_string())?;
        if let Some(v) = patch.get("enabled").and_then(|x| x.as_bool()) {
            settings.enabled = v;
        }
        if let Some(v) = patch.get("size").and_then(|x| x.as_str()) {
            if matches!(v, "S" | "M" | "L") {
                settings.size = v.into();
            }
        }
        if let Some(v) = patch.get("shortcut").and_then(|x| x.as_str()) {
            settings.shortcut = v.into();
        }
        if let Some(v) = patch.get("sound").and_then(|x| x.as_bool()) {
            settings.sound = v;
        }
        if let Some(v) = patch.get("doNotDisturb").and_then(|x| x.as_bool()) {
            settings.do_not_disturb = v;
        }
        if let Some(v) = patch.get("dndScheduleEnabled").and_then(|x| x.as_bool()) {
            settings.dnd_schedule_enabled = v;
        }
        if let Some(v) = patch.get("dndStart").and_then(|x| x.as_str()) {
            settings.dnd_start = v.into();
        }
        if let Some(v) = patch.get("dndEnd").and_then(|x| x.as_str()) {
            settings.dnd_end = v.into();
        }
        if let Some(v) = patch.get("launchOnLogin").and_then(|x| x.as_bool()) {
            settings.launch_on_login = v;
            crate::shell_host::set_autostart(v);
        }
        if let Some(v) = patch.get("notifySteps").and_then(|x| x.as_bool()) {
            settings.notify_steps = v;
        }
        if let Some(v) = patch.get("notifyDone").and_then(|x| x.as_bool()) {
            settings.notify_done = v;
        }
        if let Some(v) = patch.get("notifyFailed").and_then(|x| x.as_bool()) {
            settings.notify_failed = v;
        }
        if let Some(v) = patch.get("notifyApprovals").and_then(|x| x.as_bool()) {
            settings.notify_approvals = v;
        }
        if let Some(v) = patch.get("notifyInput").and_then(|x| x.as_bool()) {
            settings.notify_input = v;
        }
        if let Some(arr) = patch.get("recentPrompts").and_then(|x| x.as_array()) {
            settings.recent_prompts = arr
                .iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .take(3)
                .collect();
        }
    }
    state.save_settings()?;
    let settings = state.settings.lock().map_err(|e| e.to_string())?.clone();
    let _ = app.emit("pet:settings", &settings);
    Ok(settings)
}

#[tauri::command]
pub fn pet_set_context(state: State<'_, PetState>, agent_id: String) -> Result<(), String> {
    *state.agent_id.lock().map_err(|e| e.to_string())? = agent_id;
    Ok(())
}

#[tauri::command]
pub fn pet_update_recent_prompt(
    app: AppHandle,
    state: State<'_, PetState>,
    prompt: String,
) -> Result<PetSettings, String> {
    {
        let mut settings = state.settings.lock().map_err(|e| e.to_string())?;
        settings.recent_prompts.retain(|p| p != &prompt);
        settings.recent_prompts.insert(0, prompt);
        settings.recent_prompts.truncate(3);
    }
    state.save_settings()?;
    let settings = state.settings.lock().map_err(|e| e.to_string())?.clone();
    let _ = app.emit("pet:settings", &settings);
    Ok(settings)
}

#[tauri::command]
pub fn pet_set_expanded(app: AppHandle, expanded: bool) -> Result<(), String> {
    let win = pet_window(&app)?;
    let (w, h) = if expanded { (320.0, 420.0) } else { (160.0, 160.0) };
    win.set_size(tauri::Size::Logical(tauri::LogicalSize::new(w, h)))
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn pet_set_interactive(app: AppHandle, interactive: bool) -> Result<(), String> {
    let win = pet_window(&app)?;
    win.set_ignore_cursor_events(!interactive)
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn pet_drag_start(
    app: AppHandle,
    state: State<'_, PetState>,
    point: PetPoint,
) -> Result<(), String> {
    let win = pet_window(&app)?;
    let pos = win.outer_position().map_err(|e| e.to_string())?;
    *state.drag.lock().map_err(|e| e.to_string())? = Some(DragState {
        cursor: point,
        window: PetPoint {
            x: pos.x as f64,
            y: pos.y as f64,
        },
    });
    Ok(())
}

#[tauri::command]
pub fn pet_drag_move(
    app: AppHandle,
    state: State<'_, PetState>,
    point: PetPoint,
    seq: Option<u64>,
) -> Result<(), String> {
    if let Some(s) = seq {
        let mut last = state.last_seq.lock().map_err(|e| e.to_string())?;
        let notice = PetNotice {
            seq: s,
            action_id: "drag".into(),
            tool_name: "pet".into(),
        };
        if !accept_notice(*last, &notice) {
            return Ok(());
        }
        *last = s;
    }
    let drag = state.drag.lock().map_err(|e| e.to_string())?;
    let Some(drag) = drag.as_ref() else {
        return Ok(());
    };
    let dx = point.x - drag.cursor.x;
    let dy = point.y - drag.cursor.y;
    let next = clamp_pet(
        ConfigPoint {
            x: drag.window.x + dx,
            y: drag.window.y + dy,
        },
        WorkArea {
            x: -10_000.0,
            y: -10_000.0,
            width: 30_000.0,
            height: 30_000.0,
        },
    );
    let win = pet_window(&app)?;
    win.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(
        next.x as i32,
        next.y as i32,
    )))
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn pet_drag_end(state: State<'_, PetState>) -> Result<(), String> {
    *state.drag.lock().map_err(|e| e.to_string())? = None;
    Ok(())
}

#[tauri::command]
pub fn pet_focus_main(app: AppHandle) -> Result<(), String> {
    let win = main_window(&app)?;
    win.show().map_err(|e| e.to_string())?;
    win.set_focus().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn pet_focus_task(app: AppHandle, task: Value) -> Result<(), String> {
    pet_focus_main(app.clone())?;
    let _ = app.emit("pet:focus-task", task);
    Ok(())
}

#[tauri::command]
pub fn pet_reset_position(app: AppHandle, state: State<'_, PetState>) -> Result<(), String> {
    let win = pet_window(&app)?;
    win.set_position(tauri::Position::Logical(tauri::LogicalPosition::new(40.0, 40.0)))
        .map_err(|e| e.to_string())?;
    {
        let mut positions = state.positions.lock().map_err(|e| e.to_string())?;
        positions.positions.insert(
            "primary".into(),
            PetPoint { x: 40.0, y: 40.0 },
        );
    }
    state.save_positions()?;
    Ok(())
}

#[tauri::command]
pub fn pet_open_settings(app: AppHandle) -> Result<(), String> {
    pet_focus_main(app.clone())?;
    let _ = app.emit("pet:open-settings", ());
    Ok(())
}

#[tauri::command]
pub fn pet_settings_opened() -> Result<(), String> {
    Ok(())
}

#[tauri::command]
pub fn pet_submit(app: AppHandle, request: Value) -> Result<bool, String> {
    let _ = app.emit("pet:event", serde_json::json!({
        "type": "prompt-sent",
        "prompt": request.get("prompt").cloned().unwrap_or(Value::Null)
    }));
    let _ = app.emit("pet:submit", request);
    Ok(true)
}

#[tauri::command]
pub fn pet_add_attachment(file: Value) -> Result<Value, String> {
    let name = file
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("file")
        .to_string();
    let mime = file
        .get("mimeType")
        .and_then(|v| v.as_str())
        .unwrap_or("application/octet-stream")
        .to_string();
    let data = file
        .get("dataBase64")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let size = (data.len() as f64 * 0.75) as u64;
    Ok(serde_json::json!({
        "id": uuid::Uuid::new_v4().to_string(),
        "name": name,
        "mimeType": mime,
        "sizeBytes": size,
        "uri": format!("data:{mime};base64,{data}")
    }))
}

#[tauri::command]
pub fn pet_decide(app: AppHandle, request: Value) -> Result<bool, String> {
    let _ = app.emit("pet:decision", request);
    Ok(true)
}

#[tauri::command]
pub fn pet_local_decision(app: AppHandle, choice: String, frame: Value) -> Result<(), String> {
    let _ = app.emit(
        "pet:local-decision",
        serde_json::json!({ "choice": choice, "frame": frame }),
    );
    Ok(())
}

#[tauri::command]
pub fn pet_notify(app: AppHandle, title: String, body: String) -> Result<(), String> {
    crate::shell_host::notify(&app, &title, &body)
}
