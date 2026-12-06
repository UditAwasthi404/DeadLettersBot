//! Local/desktop memory backends. Account/bot memory authority remains Postgres in production.

use std::collections::HashMap;
use std::sync::Mutex;

use async_trait::async_trait;
use serde_json::Value;

#[async_trait]
pub trait MemoryStore: Send + Sync {
    fn backend_name(&self) -> &'static str;
    async fn get(&self, key: &str) -> Option<Value>;
    async fn put(&self, key: &str, value: Value);
}

pub struct SqliteMemory {
    conn: Mutex<rusqlite::Connection>,
}

impl SqliteMemory {
    pub fn open_in_memory() -> Result<Self, String> {
        let conn = rusqlite::Connection::open_in_memory().map_err(|e| e.to_string())?;
        conn.execute(
            "CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
            [],
        )
        .map_err(|e| e.to_string())?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }
}

#[async_trait]
impl MemoryStore for SqliteMemory {
    fn backend_name(&self) -> &'static str {
        "sqlite"
    }

    async fn get(&self, key: &str) -> Option<Value> {
        let conn = self.conn.lock().ok()?;
        let mut stmt = conn
            .prepare("SELECT value FROM kv WHERE key = ?1")
            .ok()?;
        let raw: String = stmt.query_row([key], |row| row.get(0)).ok()?;
        serde_json::from_str(&raw).ok()
    }

    async fn put(&self, key: &str, value: Value) {
        let Ok(conn) = self.conn.lock() else { return };
        let raw = value.to_string();
        let _ = conn.execute(
            "INSERT INTO kv(key, value) VALUES(?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            rusqlite::params![key, raw],
        );
    }
}

/// Postgres-backed memory. Requires `DATABASE_URL` and a reachable server.
pub struct PostgresMemory {
    pool: sqlx::PgPool,
}

impl PostgresMemory {
    pub async fn connect(database_url: &str) -> Result<Self, String> {
        let pool = sqlx::postgres::PgPoolOptions::new()
            .max_connections(4)
            .connect(database_url)
            .await
            .map_err(|e| e.to_string())?;
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS agentos_memory (
                key TEXT PRIMARY KEY,
                value JSONB NOT NULL,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )",
        )
        .execute(&pool)
        .await
        .map_err(|e| e.to_string())?;
        Ok(Self { pool })
    }
}

#[async_trait]
impl MemoryStore for PostgresMemory {
    fn backend_name(&self) -> &'static str {
        "postgres"
    }

    async fn get(&self, key: &str) -> Option<Value> {
        let row: Option<(serde_json::Value,)> =
            sqlx::query_as("SELECT value FROM agentos_memory WHERE key = $1")
                .bind(key)
                .fetch_optional(&self.pool)
                .await
                .ok()
                .flatten();
        row.map(|r| r.0)
    }

    async fn put(&self, key: &str, value: Value) {
        let _ = sqlx::query(
            "INSERT INTO agentos_memory(key, value) VALUES($1, $2)
             ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()",
        )
        .bind(key)
        .bind(value)
        .execute(&self.pool)
        .await;
    }
}

/// In-process map for unit tests without SQLite.
pub struct MapMemory {
    inner: Mutex<HashMap<String, Value>>,
}

impl Default for MapMemory {
    fn default() -> Self {
        Self {
            inner: Mutex::new(HashMap::new()),
        }
    }
}

#[async_trait]
impl MemoryStore for MapMemory {
    fn backend_name(&self) -> &'static str {
        "map"
    }

    async fn get(&self, key: &str) -> Option<Value> {
        self.inner.lock().ok()?.get(key).cloned()
    }

    async fn put(&self, key: &str, value: Value) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.insert(key.to_string(), value);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn sqlite_roundtrip() {
        let mem = SqliteMemory::open_in_memory().unwrap();
        mem.put("a", Value::String("b".into())).await;
        assert_eq!(mem.get("a").await, Some(Value::String("b".into())));
    }
}
