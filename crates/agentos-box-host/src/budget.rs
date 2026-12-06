//! Authoritative turn budgets. Desktop local limits must not raise these.

pub const DEFAULT_STEP_BUDGET: u32 = 50;
pub const DEFAULT_TOKEN_BUDGET: u32 = 200_000;
pub const DEFAULT_TIME_BUDGET_MS: u64 = 900_000;
pub const MAX_STEP_BUDGET: u32 = 500;
pub const MAX_TOKEN_BUDGET: u32 = 5_000_000;
pub const MAX_TIME_BUDGET_MS: u64 = 3_600_000;

pub fn budget_caps() -> (u32, u32, u64) {
    (MAX_STEP_BUDGET, MAX_TOKEN_BUDGET, MAX_TIME_BUDGET_MS)
}

pub fn clamp_step_budget(requested: Option<u32>) -> u32 {
    let value = requested.unwrap_or(DEFAULT_STEP_BUDGET).max(1);
    value.min(DEFAULT_STEP_BUDGET).min(budget_caps().0)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StopReason {
    Token,
    Time,
}

pub fn stop_reason(tokens: u32, elapsed_ms: u64) -> Option<StopReason> {
    if tokens >= DEFAULT_TOKEN_BUDGET {
        Some(StopReason::Token)
    } else if elapsed_ms >= DEFAULT_TIME_BUDGET_MS {
        Some(StopReason::Time)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn step_budget_never_exceeds_server_cap() {
        assert_eq!(clamp_step_budget(Some(10_000)), DEFAULT_STEP_BUDGET);
        assert_eq!(clamp_step_budget(Some(0)), 1);
        assert_eq!(clamp_step_budget(None), DEFAULT_STEP_BUDGET);
    }

    #[test]
    fn max_caps_match_ts_config() {
        assert_eq!(MAX_TOKEN_BUDGET, 5_000_000);
        assert_eq!(MAX_TIME_BUDGET_MS, 3_600_000);
        assert_eq!(MAX_STEP_BUDGET, 500);
    }

    #[test]
    fn tokens_stop_before_time() {
        assert_eq!(
            stop_reason(DEFAULT_TOKEN_BUDGET, 1),
            Some(StopReason::Token)
        );
    }
}
