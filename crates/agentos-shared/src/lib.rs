//! Core protocol and config types — incremental port of `@agentos/shared`.
//!
//! # Public surface checklist
//! - [x] `PermissionLevel`, `ApprovalPolicy`, auto-review rules
//! - [x] `AgentEvent` JSON frames (subset)
//! - [x] Sidecar hello/health protocol
//! - [x] Peer hop budget
//! - [ ] Full shared config / ids / figment loading
//! - [ ] Error enum covering all crates

mod events;
mod peer;
mod policy;
mod sidecar;

pub use events::AgentEvent;
pub use peer::{
    peer_hop_budget_exceeded, peer_hop_budget_exceeded_default, PEER_MESSAGE_HOP_BUDGET,
};
pub use policy::{ApprovalPolicy, AutoReviewMode, AutoReviewRule, PermissionLevel};
pub use sidecar::{
    validate_hello, SidecarHealth, SidecarHello, SidecarProtocolError, SIDECAR_PROTOCOL_MAJOR,
    SIDECAR_PROTOCOL_MINOR,
};
