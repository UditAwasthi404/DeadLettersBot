//! axum gateway scaffold. Production traffic still may use Bun until cutover.

use std::net::SocketAddr;
use std::sync::Arc;

use axum::extract::State;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::stream::{self, Stream};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use agentos_inference::mock_stream;

use crate::memory::{MemoryStore, PostgresMemory, SqliteMemory};
use crate::{budget_caps, rust_gateway_available};

#[derive(Clone)]
pub struct AppState {
    pub memory: Arc<dyn MemoryStore>,
}

#[derive(Debug, Serialize)]
struct Health {
    ok: bool,
    rust_gateway: bool,
    memory: String,
}

async fn health(State(state): State<AppState>) -> Json<Health> {
    Json(Health {
        ok: true,
        rust_gateway: rust_gateway_available(),
        memory: state.memory.backend_name().to_string(),
    })
}

#[derive(Debug, Deserialize)]
pub struct InferenceRequest {
    pub prompt: String,
    #[serde(default)]
    pub stream: bool,
}

async fn inference_complete(Json(req): Json<InferenceRequest>) -> Json<Value> {
    Json(json!({
        "id": uuid::Uuid::new_v4().to_string(),
        "output": format!("(rust-inference-stub) {}", req.prompt.chars().take(120).collect::<String>()),
        "usage": { "inputTokens": req.prompt.len(), "outputTokens": 24 },
        "stop": "stub"
    }))
}

async fn inference_stream(
    Json(req): Json<InferenceRequest>,
) -> Sse<impl Stream<Item = Result<Event, std::convert::Infallible>>> {
    let events = mock_stream(&req.prompt);
    let stream = stream::iter(events.into_iter().map(|v| {
        Ok(Event::default().data(serde_json::to_string(&v).unwrap_or_else(|_| "{}".into())))
    }));
    Sse::new(stream).keep_alive(KeepAlive::default())
}

async fn memory_get(
    State(state): State<AppState>,
    axum::extract::Path(key): axum::extract::Path<String>,
) -> Json<Value> {
    let value = state.memory.get(&key).await;
    Json(json!({ "key": key, "value": value }))
}

async fn memory_put(
    State(state): State<AppState>,
    axum::extract::Path(key): axum::extract::Path<String>,
    Json(body): Json<Value>,
) -> Json<Value> {
    let value = body.get("value").cloned().unwrap_or(Value::Null);
    state.memory.put(&key, value.clone()).await;
    Json(json!({ "ok": true, "key": key, "value": value }))
}

async fn budgets() -> Json<Value> {
    let (max_steps, max_tokens, max_wall_ms) = budget_caps();
    Json(json!({
        "maxSteps": max_steps,
        "maxTokens": max_tokens,
        "maxWallMs": max_wall_ms
    }))
}

pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/v1/inference/complete", post(inference_complete))
        .route("/v1/inference/stream", post(inference_stream))
        .route("/v1/memory/{key}", get(memory_get).put(memory_put))
        .route("/v1/budgets", get(budgets))
        .with_state(state)
}

pub async fn serve(addr: SocketAddr, database_url: Option<String>) -> Result<(), String> {
    let memory: Arc<dyn MemoryStore> = if let Some(url) = database_url {
        match PostgresMemory::connect(&url).await {
            Ok(pg) => Arc::new(pg),
            Err(err) => {
                eprintln!("postgres memory unavailable ({err}); falling back to sqlite");
                Arc::new(SqliteMemory::open_in_memory().map_err(|e| e.to_string())?)
            }
        }
    } else {
        Arc::new(SqliteMemory::open_in_memory().map_err(|e| e.to_string())?)
    };
    let state = AppState { memory };
    let app = router(state);
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .map_err(|e| e.to_string())?;
    axum::serve(listener, app)
        .await
        .map_err(|e| e.to_string())
}
