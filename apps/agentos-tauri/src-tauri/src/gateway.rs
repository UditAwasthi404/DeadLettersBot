//! Gateway HTTP proxy, session store, and WebSocket/VNC client for the Tauri host.

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{mpsc, Mutex};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::header::{AUTHORIZATION, HeaderValue};
use tokio_tungstenite::tungstenite::Message;

const RECONNECT_CAP_MS: u64 = 30_000;

#[derive(Clone, Serialize, Deserialize)]
pub struct Session {
    pub base_url: String,
    pub token: String,
}

#[derive(Default)]
struct GatewayInner {
    base_url: Option<String>,
    token: Option<String>,
    user_disconnected: bool,
    generation: u64,
    frame_tx: Option<mpsc::UnboundedSender<String>>,
    vnc_tx: Option<mpsc::UnboundedSender<Vec<u8>>>,
    vnc_epoch: u64,
    local_policy: HashMap<String, String>,
    pending_local: HashMap<String, mpsc::Sender<String>>,
}

pub struct GatewayState {
    inner: Mutex<GatewayInner>,
    reconnect_attempt: AtomicU64,
}

impl GatewayState {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(GatewayInner::default()),
            reconnect_attempt: AtomicU64::new(0),
        }
    }
}

fn session_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("session.json"))
}

pub fn clean_token(raw: &str) -> String {
    let compact: String = raw.chars().filter(|c| !c.is_whitespace()).collect();
    if let Some(start) = compact.find("eyJ") {
        let rest = &compact[start..];
        let parts: Vec<_> = rest.split('.').collect();
        if parts.len() >= 3 {
            let end = parts[0].len() + 1 + parts[1].len() + 1 + parts[2].len();
            return rest[..end].to_string();
        }
    }
    compact
}

fn persist_session(app: &AppHandle, session: &Session) -> Result<(), String> {
    let path = session_path(app)?;
    let body = serde_json::to_string(session).map_err(|e| e.to_string())?;
    fs::write(path, body).map_err(|e| e.to_string())
}

fn clear_session(app: &AppHandle) -> Result<(), String> {
    let path = session_path(app)?;
    let _ = fs::remove_file(path);
    Ok(())
}

fn read_session(app: &AppHandle) -> Result<Option<Session>, String> {
    let path = session_path(app)?;
    if !path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let parsed: Session = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    if parsed.base_url.is_empty() || parsed.token.is_empty() {
        return Ok(None);
    }
    Ok(Some(parsed))
}

fn emit_status(app: &AppHandle, status: &str) {
    let _ = app.emit("gateway:status", status);
}

fn emit_frame(app: &AppHandle, frame: &Value) {
    let _ = app.emit("gateway:frame", frame);
    if frame.get("type").and_then(|v| v.as_str()) == Some("localExecRequest") {
        let _ = app.emit("local:execRequest", frame);
    }
    let _ = app.emit("pet:gateway-frame", frame);
}

async fn open_socket(app: AppHandle, state: Arc<GatewayState>, generation: u64) {
    let (base, token) = {
        let guard = state.inner.lock().await;
        if guard.user_disconnected {
            return;
        }
        match (guard.base_url.clone(), guard.token.clone()) {
            (Some(b), Some(t)) => (b, t),
            _ => return,
        }
    };

    let mut ws_url = match url::Url::parse(&base) {
        Ok(u) => u,
        Err(e) => {
            emit_status(&app, &format!("bad gateway url: {e}"));
            return;
        }
    };
    let _ = ws_url.set_scheme(if ws_url.scheme() == "https" { "wss" } else { "ws" });
    ws_url.set_path("/ws");
    ws_url.set_query(None);
    ws_url.set_fragment(None);

    let mut request = match ws_url.as_str().into_client_request() {
        Ok(r) => r,
        Err(e) => {
            emit_status(&app, &e.to_string());
            return;
        }
    };
    let auth = format!("Bearer {token}");
    match HeaderValue::from_str(&auth) {
        Ok(v) => {
            request.headers_mut().insert(AUTHORIZATION, v);
        }
        Err(e) => {
            emit_status(&app, &e.to_string());
            return;
        }
    }

    let connect = tokio_tungstenite::connect_async(request).await;
    let (stream, _) = match connect {
        Ok(s) => s,
        Err(e) => {
            emit_status(&app, &e.to_string());
            Box::pin(schedule_reconnect(app, state, generation)).await;
            return;
        }
    };

    let (mut write, mut read) = stream.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    {
        let mut guard = state.inner.lock().await;
        if generation != guard.generation {
            return;
        }
        guard.frame_tx = Some(tx);
    }

    state.reconnect_attempt.store(0, Ordering::SeqCst);
    emit_status(&app, "connected");

    let writer = async {
        while let Some(frame) = rx.recv().await {
            if write.send(Message::Text(frame.into())).await.is_err() {
                break;
            }
        }
    };

    let reader_app = app.clone();
    let reader = async {
        while let Some(msg) = read.next().await {
            match msg {
                Ok(Message::Text(text)) => {
                    if let Ok(frame) = serde_json::from_str::<Value>(&text) {
                        emit_frame(&reader_app, &frame);
                    }
                }
                Ok(Message::Close(_)) | Err(_) => break,
                _ => {}
            }
        }
    };

    tokio::select! {
        _ = writer => {}
        _ = reader => {}
    }

    {
        let mut guard = state.inner.lock().await;
        if generation == guard.generation {
            guard.frame_tx = None;
        }
    }
    emit_status(&app, "disconnected");
    Box::pin(schedule_reconnect(app, state, generation)).await;
}

fn schedule_reconnect(
    app: AppHandle,
    state: Arc<GatewayState>,
    generation: u64,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send>> {
    Box::pin(async move {
        {
            let guard = state.inner.lock().await;
            if guard.user_disconnected || generation != guard.generation {
                return;
            }
        }
        let attempt = state.reconnect_attempt.fetch_add(1, Ordering::SeqCst);
        let delay =
            (500u64.saturating_mul(2u64.saturating_pow(attempt as u32))).min(RECONNECT_CAP_MS);
        tokio::time::sleep(Duration::from_millis(delay)).await;
        {
            let guard = state.inner.lock().await;
            if guard.user_disconnected || generation != guard.generation {
                return;
            }
        }
        Box::pin(open_socket(app, state, generation)).await;
    })
}

#[tauri::command]
pub async fn api_request(
    app: AppHandle,
    state: State<'_, Arc<GatewayState>>,
    base_url: String,
    token: String,
    path: String,
    method: Option<String>,
    body: Option<Value>,
) -> Result<Value, String> {
    let base = url::Url::parse(&base_url).map_err(|e| e.to_string())?;
    if !matches!(base.scheme(), "http" | "https") || !path.starts_with("/v1/") {
        return Err("invalid API request".into());
    }
    let origin = base.origin().ascii_serialization();
    let cleaned = clean_token(&token);
    {
        let mut guard = state.inner.lock().await;
        guard.base_url = Some(origin.clone());
        if !cleaned.is_empty() {
            guard.token = Some(cleaned.clone());
        }
    }
    let client = reqwest::Client::new();
    let url = url::Url::parse(&origin)
        .map_err(|e| e.to_string())?
        .join(&path)
        .map_err(|e| e.to_string())?;
    let mut req = match method.as_deref().unwrap_or("GET") {
        "POST" => client.post(url),
        "PUT" => client.put(url),
        "PATCH" => client.patch(url),
        "DELETE" => client.delete(url),
        _ => client.get(url),
    };
    req = req.header("Content-Type", "application/json");
    if !cleaned.is_empty() {
        req = req.header("Authorization", format!("Bearer {cleaned}"));
    }
    if let Some(b) = body {
        req = req.json(&b);
    }
    let response = req.send().await.map_err(|e| e.to_string())?;
    let status = response.status();
    let text = response.text().await.map_err(|e| e.to_string())?;
    let data: Value = if text.is_empty() {
        Value::Null
    } else {
        serde_json::from_str(&text).map_err(|_| {
            if !status.is_success() {
                format!("HTTP {}", status.as_u16())
            } else {
                format!("invalid JSON from {path}")
            }
        })?
    };
    if !status.is_success() {
        let message = data
            .get("error")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
        return Err(message);
    }
    let _ = app;
    Ok(data)
}

#[tauri::command]
pub async fn gateway_connect(
    app: AppHandle,
    state: State<'_, Arc<GatewayState>>,
    base_url: String,
    token: String,
) -> Result<bool, String> {
    let base = url::Url::parse(&base_url).map_err(|e| e.to_string())?;
    if !matches!(base.scheme(), "http" | "https") {
        return Err("invalid gateway URL".into());
    }
    let cleaned = clean_token(&token);
    if cleaned.is_empty() {
        return Err("invalid token".into());
    }
    let origin = base.origin().ascii_serialization();
    let client = reqwest::Client::new();
    let probe = client
        .get(
            url::Url::parse(&origin)
                .map_err(|e| e.to_string())?
                .join("/v1/bots")
                .map_err(|e| e.to_string())?,
        )
        .header("Authorization", format!("Bearer {cleaned}"))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !probe.status().is_success() {
        let _ = clear_session(&app);
        let text = probe.text().await.unwrap_or_default();
        let message = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|v| v.get("error")?.as_str().map(str::to_string))
            .unwrap_or_else(|| {
                if text.is_empty() {
                    "HTTP probe failed".into()
                } else {
                    text
                }
            });
        return Err(message);
    }

    let generation = {
        let mut guard = state.inner.lock().await;
        guard.base_url = Some(origin.clone());
        guard.token = Some(cleaned.clone());
        guard.user_disconnected = false;
        guard.generation += 1;
        guard.frame_tx = None;
        guard.generation
    };
    state.reconnect_attempt.store(0, Ordering::SeqCst);
    persist_session(
        &app,
        &Session {
            base_url: origin,
            token: cleaned,
        },
    )?;
    let app2 = app.clone();
    let owned: Arc<GatewayState> = Arc::clone(&state);
    tauri::async_runtime::spawn(async move {
        open_socket(app2, owned, generation).await;
    });
    Ok(true)
}

#[tauri::command]
pub async fn gateway_update_token(
    app: AppHandle,
    state: State<'_, Arc<GatewayState>>,
    token: String,
) -> Result<bool, String> {
    let cleaned = clean_token(&token);
    if cleaned.is_empty() {
        return Err("invalid token".into());
    }
    let base = {
        let mut guard = state.inner.lock().await;
        guard.token = Some(cleaned.clone());
        guard.base_url.clone()
    };
    if let Some(base_url) = base {
        persist_session(
            &app,
            &Session {
                base_url,
                token: cleaned,
            },
        )?;
    }
    Ok(true)
}

#[tauri::command]
pub async fn gateway_restore(app: AppHandle) -> Result<Option<Session>, String> {
    read_session(&app)
}

#[tauri::command]
pub async fn gateway_send(
    state: State<'_, Arc<GatewayState>>,
    frame: Value,
) -> Result<(), String> {
    let guard = state.inner.lock().await;
    let tx = guard
        .frame_tx
        .as_ref()
        .ok_or_else(|| "gateway is not connected".to_string())?;
    let text = serde_json::to_string(&frame).map_err(|e| e.to_string())?;
    tx.send(text).map_err(|_| "gateway is not connected".to_string())
}

#[tauri::command]
pub async fn gateway_disconnect(state: State<'_, Arc<GatewayState>>) -> Result<(), String> {
    let mut guard = state.inner.lock().await;
    guard.user_disconnected = true;
    guard.generation += 1;
    guard.frame_tx = None;
    Ok(())
}

#[tauri::command]
pub async fn set_local_policy(
    state: State<'_, Arc<GatewayState>>,
    bot_id: String,
    policy: String,
) -> Result<(), String> {
    if bot_id.is_empty() {
        return Ok(());
    }
    if !matches!(
        policy.as_str(),
        "never" | "always_confirm" | "always_allow"
    ) {
        return Ok(());
    }
    state.inner.lock().await.local_policy.insert(bot_id, policy);
    Ok(())
}

#[tauri::command]
pub async fn reply_local_exec(
    state: State<'_, Arc<GatewayState>>,
    decision: String,
    frame: Value,
) -> Result<(), String> {
    let run_id = frame.get("runId").and_then(|v| v.as_str()).unwrap_or("");
    let action_id = frame.get("actionId").and_then(|v| v.as_str()).unwrap_or("");
    let key = format!("{run_id}:{action_id}");
    let mut guard = state.inner.lock().await;
    if let Some(tx) = guard.pending_local.remove(&key) {
        let choice = if matches!(decision.as_str(), "allow" | "deny" | "allow_session") {
            decision
        } else {
            "deny".into()
        };
        let _ = tx.send(choice).await;
    }
    Ok(())
}

fn allowed_oauth_host(host: &str) -> bool {
    matches!(
        host,
        "accounts.google.com"
            | "login.microsoftonline.com"
            | "login.salesforce.com"
            | "oauth.pstmn.io"
    ) || host.ends_with(".google.com")
        || host.ends_with(".salesforce.com")
}

#[tauri::command]
pub async fn connector_connect(
    base_url: String,
    token: String,
    service: String,
) -> Result<bool, String> {
    if !matches!(
        service.as_str(),
        "gmail" | "google-calendar" | "google-drive" | "microsoft" | "salesforce"
    ) {
        return Err("unsupported connector".into());
    }
    let base = url::Url::parse(&base_url).map_err(|e| e.to_string())?;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let url = base
        .join(&format!("/v1/connectors/oauth/start/{service}"))
        .map_err(|e| e.to_string())?;
    let response = client
        .get(url)
        .header("Authorization", format!("Bearer {token}"))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = response.status().as_u16();
    let destination = response
        .headers()
        .get("location")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    if !(300..400).contains(&status) || destination.is_none() {
        return Err(format!("OAuth start failed: HTTP {status}"));
    }
    let oauth = url::Url::parse(destination.as_ref().unwrap()).map_err(|e| e.to_string())?;
    let host = oauth.host_str().unwrap_or("");
    if !allowed_oauth_host(host) {
        return Err("OAuth provider returned an unexpected URL".into());
    }
    crate::open_external_url(oauth.to_string())?;
    Ok(true)
}

#[tauri::command]
pub async fn vnc_open(
    app: AppHandle,
    state: State<'_, Arc<GatewayState>>,
    bot_id: String,
) -> Result<bool, String> {
    if !bot_id
        .chars()
        .all(|c| c.is_ascii_hexdigit() || c == '-')
        || bot_id.len() < 32
    {
        return Err("invalid bot id".into());
    }
    let (base, token, epoch) = {
        let mut guard = state.inner.lock().await;
        guard.vnc_epoch += 1;
        guard.vnc_tx = None;
        (
            guard.base_url.clone().ok_or_else(|| "gateway is not connected".to_string())?,
            guard.token.clone().ok_or_else(|| "gateway is not connected".to_string())?,
            guard.vnc_epoch,
        )
    };

    let mut ws_url = url::Url::parse(&base).map_err(|e| e.to_string())?;
    let _ = ws_url.set_scheme(if ws_url.scheme() == "https" { "wss" } else { "ws" });
    ws_url.set_path("/vnc");
    ws_url.set_query(Some(&format!("botId={bot_id}")));

    let mut request = ws_url
        .as_str()
        .into_client_request()
        .map_err(|e| e.to_string())?;
    request.headers_mut().insert(
        AUTHORIZATION,
        HeaderValue::from_str(&format!("Bearer {token}")).map_err(|e| e.to_string())?,
    );

    let (stream, _) = tokio_tungstenite::connect_async(request)
        .await
        .map_err(|e| e.to_string())?;
    let (mut write, mut read) = stream.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<Vec<u8>>();
    {
        let mut guard = state.inner.lock().await;
        if epoch != guard.vnc_epoch {
            return Err("VM screen open was superseded".into());
        }
        guard.vnc_tx = Some(tx);
    }

    let app_reader = app.clone();
    let state_reader = Arc::clone(&state);
    tauri::async_runtime::spawn(async move {
        let writer = async {
            while let Some(bytes) = rx.recv().await {
                if write.send(Message::Binary(bytes.into())).await.is_err() {
                    break;
                }
            }
        };
        let reader = async {
            while let Some(msg) = read.next().await {
                match msg {
                    Ok(Message::Binary(bin)) => {
                        let nums: Vec<u8> = bin.to_vec();
                        let _ = app_reader.emit("vnc:data", nums);
                    }
                    Ok(Message::Close(_)) | Err(_) => break,
                    _ => {}
                }
            }
        };
        tokio::select! {
            _ = writer => {}
            _ = reader => {}
        }
        {
            let mut guard = state_reader.inner.lock().await;
            if guard.vnc_epoch == epoch {
                guard.vnc_tx = None;
            }
        }
        let _ = app_reader.emit("vnc:status", "The VM screen connection closed.");
    });
    Ok(true)
}

#[tauri::command]
pub async fn vnc_send(
    state: State<'_, Arc<GatewayState>>,
    bytes: Vec<u8>,
) -> Result<(), String> {
    if bytes.is_empty() {
        return Ok(());
    }
    let guard = state.inner.lock().await;
    if let Some(tx) = guard.vnc_tx.as_ref() {
        let _ = tx.send(bytes);
    }
    Ok(())
}

#[tauri::command]
pub async fn vnc_close(state: State<'_, Arc<GatewayState>>) -> Result<(), String> {
    let mut guard = state.inner.lock().await;
    guard.vnc_epoch += 1;
    guard.vnc_tx = None;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans_embedded_jwt() {
        let raw = "prefix eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature trailing";
        let cleaned = clean_token(raw);
        assert!(cleaned.starts_with("eyJ"));
        assert!(cleaned.contains('.'));
    }
}
