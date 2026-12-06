//! Peer messaging hop budget — port of `packages/box-host/src/peer-hops.ts`.

pub const PEER_MESSAGE_HOP_BUDGET: u32 = 5;

pub fn peer_hop_budget_exceeded(hop_count: u32, budget: u32) -> bool {
    hop_count > budget
}

pub fn peer_hop_budget_exceeded_default(hop_count: u32) -> bool {
    peer_hop_budget_exceeded(hop_count, PEER_MESSAGE_HOP_BUDGET)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_through_budget_and_blocks_next() {
        assert!(!peer_hop_budget_exceeded_default(5));
        assert!(peer_hop_budget_exceeded_default(6));
    }
}
