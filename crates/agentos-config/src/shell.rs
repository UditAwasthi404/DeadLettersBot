//! Native shell policy: external URLs, tray actions, settings migration, updater gate.

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowAction {
    Minimize,
    Maximize,
    Close,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayAction {
    ShowPet,
    HidePet,
    ToggleDnd,
    OpenSettings,
    Quit,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DesktopSettings {
    pub schema_version: u32,
    #[serde(default)]
    pub shortcut: String,
    #[serde(default)]
    pub launch_on_login: bool,
    #[serde(default)]
    pub do_not_disturb: bool,
}

impl Default for DesktopSettings {
    fn default() -> Self {
        Self {
            schema_version: crate::SETTINGS_SCHEMA_VERSION,
            shortcut: "Ctrl+Shift+Space".into(),
            launch_on_login: false,
            do_not_disturb: false,
        }
    }
}

/// Secrets never belong in the plain settings file.
pub fn settings_contain_secret(value: &Value) -> bool {
    let text = value.to_string().to_ascii_lowercase();
    text.contains("bearer ")
        || text.contains("jwt_secret")
        || text.contains("\"token\"")
        || text.contains("password")
}

pub fn migrate_settings(raw: &Value) -> Result<DesktopSettings, &'static str> {
    if settings_contain_secret(raw) {
        return Err("refusing to migrate a settings file that contains a secret");
    }
    let mut settings = DesktopSettings::default();
    if let Some(obj) = raw.as_object() {
        if let Some(s) = obj.get("shortcut").and_then(|v| v.as_str()) {
            settings.shortcut = s.to_string();
        }
        if let Some(v) = obj.get("launchOnLogin").and_then(|v| v.as_bool()) {
            settings.launch_on_login = v;
        }
        if let Some(v) = obj.get("doNotDisturb").and_then(|v| v.as_bool()) {
            settings.do_not_disturb = v;
        }
    }
    settings.schema_version = crate::SETTINGS_SCHEMA_VERSION;
    Ok(settings)
}

pub fn allow_external_url(raw: &str) -> bool {
    let Ok(url) = url::Url::parse(raw) else {
        return false;
    };
    if !matches!(url.scheme(), "https" | "http") {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    matches!(
        host,
        "accounts.google.com"
            | "github.com"
            | "appleid.apple.com"
            | "login.microsoftonline.com"
            | "login.salesforce.com"
    ) || host.ends_with(".clerk.com")
        || host.ends_with(".clerk.dev")
        || host.ends_with(".clerk.accounts.dev")
}

/// Unsigned auto-update stays off until a signing key exists.
pub const UPDATER_ENABLED: bool = false;

pub fn updater_enabled() -> bool {
    UPDATER_ENABLED
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn migrates_electron_fields_without_secrets() {
        let raw = json!({ "shortcut": "Ctrl+K", "launchOnLogin": true, "doNotDisturb": false });
        let settings = migrate_settings(&raw).unwrap();
        assert_eq!(settings.shortcut, "Ctrl+K");
        assert!(settings.launch_on_login);
        assert_eq!(settings.schema_version, 1);
    }

    #[test]
    fn rejects_token_payload() {
        let raw = json!({ "token": "eyJabc" });
        assert!(migrate_settings(&raw).is_err());
    }

    #[test]
    fn updater_stays_off() {
        assert!(!updater_enabled());
    }
}
