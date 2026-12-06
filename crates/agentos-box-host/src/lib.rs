//! Scaffold for `@agentos/box-host`. The production gateway still runs on Bun/TypeScript.
//! Pure shared gates live here until axum/WebSocket serving migrates.

mod budget;

use agentos_shared::{peer_hop_budget_exceeded_default, PEER_MESSAGE_HOP_BUDGET};

pub use budget::{budget_caps, clamp_step_budget, stop_reason, StopReason, DEFAULT_STEP_BUDGET};

/// Returns whether the Rust gateway binary is wired (not yet — use `packages/box-host`).
pub fn rust_gateway_available() -> bool {
    false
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
        assert!(!rust_gateway_available());
    }
}
