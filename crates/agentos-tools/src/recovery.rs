//! Stuck-action recovery planner — port of `packages/tools/src/computer-recovery.ts` pure helpers.

use regex::Regex;
use std::sync::OnceLock;

pub const PASTE_THRESHOLD: usize = 120;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RecoveryKind {
    Rescreenshot,
    Scroll,
    Keyboard,
    Alternate,
    Ask,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Recovery {
    pub kind: RecoveryKind,
    pub hint: String,
    pub key: Option<&'static str>,
}

pub fn should_paste(text: &str) -> bool {
    text.len() >= PASTE_THRESHOLD
}

pub fn needs_user(url: &str, names: &[String]) -> Option<String> {
    static WALL: OnceLock<Regex> = OnceLock::new();
    let wall = WALL.get_or_init(|| {
        Regex::new(
            r"(?i)captcha|log in|log-in|login|sign in|sign-in|password|verify you are human|two-factor|2fa|one-time code|otp",
        )
        .unwrap()
    });
    let blob = format!("{url}\n{}", names.join("\n"));
    if !wall.is_match(&blob) {
        return None;
    }
    Some(
        "A login, captcha, or verification wall is on screen. Call SecureHandoff so the user can take over. Do not guess passwords or captcha answers."
            .into(),
    )
}

pub fn choose_recovery(repeats: u32, user_needed: Option<&str>) -> Recovery {
    if let Some(hint) = user_needed {
        return Recovery {
            kind: RecoveryKind::Ask,
            hint: hint.to_string(),
            key: None,
        };
    }
    if repeats >= 5 {
        return Recovery {
            kind: RecoveryKind::Ask,
            hint: "This is not changing. Call SecureHandoff if a person must continue, or SendToUser with what you tried and stop.".into(),
            key: None,
        };
    }
    if repeats >= 4 {
        return Recovery {
            kind: RecoveryKind::Keyboard,
            key: Some("Tab"),
            hint: "Move focus with Tab, then press Enter on the focused control.".into(),
        };
    }
    if repeats >= 3 {
        return Recovery {
            kind: RecoveryKind::Scroll,
            hint: "Scroll and look again. The control may be offscreen.".into(),
            key: None,
        };
    }
    if repeats >= 2 {
        return Recovery {
            kind: RecoveryKind::Alternate,
            hint: "Pick a different mark/ref from the latest element list. Do not repeat the same click.".into(),
            key: None,
        };
    }
    Recovery {
        kind: RecoveryKind::Rescreenshot,
        hint:
            "The screen looked unchanged. Screenshot again and use mark/ref from the element list."
                .into(),
        key: None,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ZoomClip {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

fn clamp(value: i32, min: i32, max: i32) -> i32 {
    value.max(min).min(max)
}

pub fn zoom_clip(x: i32, y: i32, size: i32, viewport_w: i32, viewport_h: i32) -> ZoomClip {
    let span = {
        let rounded = if size == 0 { 240 } else { size };
        rounded.clamp(80, 640)
    };
    let width = span.min(viewport_w.max(1));
    let height = span.min(viewport_h.max(1));
    let left = clamp(x - width / 2, 0, (viewport_w - width).max(0));
    let top = clamp(y - height / 2, 0, (viewport_h - height).max(0));
    ZoomClip {
        x: left,
        y: top,
        width,
        height,
    }
}

pub fn mark_ref(mark: Option<u32>) -> Option<String> {
    match mark {
        Some(m) if (1..=100).contains(&m) => Some(format!("@e{m}")),
        _ => None,
    }
}

/// Recovery retry backoff (distinct from harness `retry_pause_ms`).
pub fn retry_backoff_ms(attempt: u32) -> u64 {
    if attempt == 0 {
        return 0;
    }
    (40u64.saturating_mul(2u64.saturating_pow(attempt - 1))).min(400)
}

pub fn credential_wall(
    url: &str,
    asks_for_secret: bool,
    has_password_field: bool,
) -> Option<String> {
    static LOGIN_URL: OnceLock<Regex> = OnceLock::new();
    let login_url = LOGIN_URL.get_or_init(|| {
        Regex::new(r"(?i)/(login|signin|sign-in|challenge|checkpoint)\b|accounts\.").unwrap()
    });
    if login_url.is_match(url) || asks_for_secret || (has_password_field && asks_for_secret) {
        return Some(
            "A sign-in step needs the user. Call SecureHandoff. Do not type a password, code, or payment detail."
                .into(),
        );
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paste_and_recovery_ladder() {
        assert!(!should_paste("short"));
        assert!(should_paste(&"x".repeat(120)));
        assert_eq!(choose_recovery(0, None).kind, RecoveryKind::Rescreenshot);
        assert_eq!(choose_recovery(5, None).kind, RecoveryKind::Ask);
        assert_eq!(mark_ref(Some(3)).as_deref(), Some("@e3"));
        assert_eq!(mark_ref(Some(0)), None);
        assert_eq!(retry_backoff_ms(0), 0);
        assert_eq!(retry_backoff_ms(1), 40);
    }

    #[test]
    fn zoom_stays_in_viewport() {
        let clip = zoom_clip(10, 10, 240, 100, 100);
        assert!(clip.x >= 0 && clip.y >= 0);
        assert!(clip.x + clip.width <= 100);
        assert!(clip.y + clip.height <= 100);
    }
}
