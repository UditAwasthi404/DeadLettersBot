//! Task step / token / wall-clock budgets — port of `packages/tools/src/agent-harness.ts`.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StepBudget {
    pub ok: bool,
    pub used: u32,
    pub max: u32,
}

pub fn step_budget(used: u32, max: u32) -> StepBudget {
    StepBudget {
        ok: used <= max,
        used,
        max,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TaskBudgetLimits {
    pub steps: u32,
    pub tokens: u32,
    pub ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TaskBudgetUsage {
    pub steps: u32,
    pub tokens: u32,
    pub ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BudgetReason {
    Steps,
    Tokens,
    Time,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TaskBudgetResult {
    pub ok: bool,
    pub reason: Option<BudgetReason>,
    pub summary: String,
}

pub fn task_budget(used: TaskBudgetUsage, max: TaskBudgetLimits) -> TaskBudgetResult {
    let reason = if used.steps > max.steps {
        Some(BudgetReason::Steps)
    } else if used.tokens >= max.tokens {
        Some(BudgetReason::Tokens)
    } else if used.ms >= max.ms {
        Some(BudgetReason::Time)
    } else {
        None
    };
    match reason {
        None => TaskBudgetResult {
            ok: true,
            reason: None,
            summary: String::new(),
        },
        Some(reason) => {
            let head = match reason {
                BudgetReason::Steps => format!(
                    "Stopped after {} steps (limit {}). The page is unchanged by this stop.",
                    used.steps, max.steps
                ),
                BudgetReason::Tokens => format!(
                    "Stopped after about {} observation tokens (limit {}).",
                    used.tokens, max.tokens
                ),
                BudgetReason::Time => format!(
                    "Stopped after {}s (limit {}s).",
                    used.ms / 1000,
                    max.ms / 1000
                ),
            };
            TaskBudgetResult {
                ok: false,
                reason: Some(reason),
                summary: format!(
                    "{head} Ask to continue and the next turn resumes from the current screen."
                ),
            }
        }
    }
}

pub fn retry_pause_ms(attempt: u32) -> u64 {
    let exp = 200u64.saturating_mul(2u64.saturating_pow(attempt));
    exp.min(2_000)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn step_budget_blocks_when_over() {
        assert!(!step_budget(3, 2).ok);
        assert!(step_budget(2, 2).ok);
    }

    #[test]
    fn task_budget_prefers_steps() {
        let result = task_budget(
            TaskBudgetUsage {
                steps: 5,
                tokens: 1,
                ms: 1,
            },
            TaskBudgetLimits {
                steps: 4,
                tokens: 100,
                ms: 10_000,
            },
        );
        assert!(!result.ok);
        assert_eq!(result.reason, Some(BudgetReason::Steps));
    }

    #[test]
    fn retry_backoff_caps() {
        assert_eq!(retry_pause_ms(0), 200);
        assert_eq!(retry_pause_ms(10), 2_000);
    }
}
