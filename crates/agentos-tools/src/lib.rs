//! Incremental port of `@agentos/tools` pure helpers.
//! Browser/CDP/Playwright stay in the Node sidecar until Phase 1+ packaging lands.

mod budget;
mod geometry;
mod native_uia;
mod normalize;
mod recovery;
mod uia;

pub use budget::{
    retry_pause_ms, step_budget, task_budget, BudgetReason, StepBudget, TaskBudgetLimits,
    TaskBudgetResult, TaskBudgetUsage,
};
pub use geometry::{
    css_to_image, css_to_screen, image_scale, image_to_css, interpret_click_selector, jpeg_size,
    looks_like_submit_name, next_jpeg_quality, normalize_navigate_url, Point, ScreenGeometry,
    SCREENSHOT_BYTE_BUDGET,
};
pub use native_uia::capture_host_uia;
pub use normalize::{
    fuzzy_label_match, normalize_checkbox, normalize_date, normalize_number, normalize_time,
};
pub use recovery::{
    choose_recovery, credential_wall, mark_ref, needs_user, retry_backoff_ms, should_paste,
    zoom_clip, Recovery, RecoveryKind, ZoomClip, PASTE_THRESHOLD,
};
pub use uia::{native_uia_compiled, UiaError, UiaNode, UiaSnapshot};

/// Canonical agent VM display size (matches Xvfb in `ensure-bot-browser.sh`).
pub const AGENT_DISPLAY_WIDTH: u32 = 1280;
pub const AGENT_DISPLAY_HEIGHT: u32 = 800;

/// Terminal focus geometry when raised alongside the 1280×800 canvas.
pub const TERMINAL_FOCUS_WIDTH: u32 = 1120;
pub const TERMINAL_FOCUS_HEIGHT: u32 = 640;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agent_resolution_matches_vm() {
        assert_eq!(AGENT_DISPLAY_WIDTH, 1280);
        assert_eq!(AGENT_DISPLAY_HEIGHT, 800);
    }
}
