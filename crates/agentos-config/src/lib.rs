//! Local desktop prefs / window state — not the Postgres memory authority.

mod pet;
mod shell;

use serde::{Deserialize, Serialize};
use thiserror::Error;

pub use pet::{accept_notice, clamp_pet, snap_pet, PetNotice, PetPoint, WorkArea, PET_SIZE};
pub use shell::{
    allow_external_url, migrate_settings, settings_contain_secret, updater_enabled,
    DesktopSettings, TrayAction, WindowAction, UPDATER_ENABLED,
};

pub const SETTINGS_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct WindowBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WindowState {
    pub bounds: WindowBounds,
    #[serde(default)]
    pub maximized: bool,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum WindowStateError {
    #[error("invalid window state payload")]
    Invalid,
    #[error("window smaller than minimum")]
    TooSmall,
    #[error("window not visible on any display")]
    Offscreen,
}

/// Port of `packages/desktop/src/window-state.ts` `parseWindowState`.
pub fn parse_window_state(
    value: &serde_json::Value,
    displays: &[WindowBounds],
    minimum: WindowBounds,
) -> Result<WindowState, WindowStateError> {
    let obj = value.as_object().ok_or(WindowStateError::Invalid)?;
    let bounds_v = obj.get("bounds").ok_or(WindowStateError::Invalid)?;
    let bounds_o = bounds_v.as_object().ok_or(WindowStateError::Invalid)?;
    let x = number_field(bounds_o, "x")?;
    let y = number_field(bounds_o, "y")?;
    let width = number_field(bounds_o, "width")?;
    let height = number_field(bounds_o, "height")?;
    if width < minimum.width || height < minimum.height {
        return Err(WindowStateError::TooSmall);
    }
    let visible = displays.iter().any(|display| {
        x < display.x + display.width
            && x + width > display.x
            && y < display.y + display.height
            && y + height > display.y
    });
    if !visible {
        return Err(WindowStateError::Offscreen);
    }
    let maximized = obj
        .get("maximized")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    Ok(WindowState {
        bounds: WindowBounds {
            x,
            y,
            width,
            height,
        },
        maximized,
    })
}

fn number_field(
    obj: &serde_json::Map<String, serde_json::Value>,
    key: &str,
) -> Result<f64, WindowStateError> {
    let v = obj.get(key).ok_or(WindowStateError::Invalid)?;
    let n = v.as_f64().ok_or(WindowStateError::Invalid)?;
    if !n.is_finite() {
        return Err(WindowStateError::Invalid);
    }
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn accepts_visible_bounds() {
        let displays = [WindowBounds {
            x: 0.0,
            y: 0.0,
            width: 1920.0,
            height: 1080.0,
        }];
        let minimum = WindowBounds {
            x: 0.0,
            y: 0.0,
            width: 800.0,
            height: 600.0,
        };
        let value = json!({
            "bounds": { "x": 100, "y": 80, "width": 1280, "height": 860 },
            "maximized": false
        });
        let state = parse_window_state(&value, &displays, minimum).unwrap();
        assert_eq!(state.bounds.width, 1280.0);
        assert!(!state.maximized);
    }

    #[test]
    fn rejects_offscreen() {
        let displays = [WindowBounds {
            x: 0.0,
            y: 0.0,
            width: 800.0,
            height: 600.0,
        }];
        let minimum = WindowBounds {
            x: 0.0,
            y: 0.0,
            width: 400.0,
            height: 300.0,
        };
        let value = json!({
            "bounds": { "x": 9000, "y": 9000, "width": 500, "height": 400 }
        });
        assert_eq!(
            parse_window_state(&value, &displays, minimum).unwrap_err(),
            WindowStateError::Offscreen
        );
    }
}
