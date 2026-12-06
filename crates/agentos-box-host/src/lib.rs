//! Rust gateway host. axum routes live behind the `server` feature (default).

mod budget;
#[cfg(feature = "server")]
mod memory;
#[cfg(feature = "server")]
mod server;

use agentos_shared::{peer_hop_budget_exceeded_default, PEER_MESSAGE_HOP_BUDGET};

pub use budget::{budget_caps, clamp_step_budget, stop_reason, StopReason, DEFAULT_STEP_BUDGET};

#[cfg(feature = "server")]
pub use memory::{MapMemory, MemoryStore, PostgresMemory, SqliteMemory};
#[cfg(feature = "server")]
pub use server::{router, serve, AppState, InferenceRequest};

/// Returns whether the Rust gateway binary is wired.
pub fn rust_gateway_available() -> bool {
    cfg!(feature = "server")
}

pub fn peer_message_allowed(hop_count: u32) -> bool {
    !peer_hop_budget_exceeded_default(hop_count)
}

pub fn peer_hop_limit() -> u32 {
    PEER_MESSAGE_HOP_BUDGET
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hop_gate_matches_ts() {
        assert!(peer_message_allowed(5));
        assert!(!peer_message_allowed(6));
        assert_eq!(peer_hop_limit(), 5);
        assert!(rust_gateway_available());
    }
}
