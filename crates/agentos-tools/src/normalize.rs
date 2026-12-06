//! Value normalization for form fills — pure port of interaction-harness helpers.

use regex::Regex;
use std::sync::OnceLock;

pub fn normalize_checkbox(raw: &str) -> String {
    let text = raw.trim();
    static YES: OnceLock<Regex> = OnceLock::new();
    static NO: OnceLock<Regex> = OnceLock::new();
    let yes = YES.get_or_init(|| Regex::new(r"(?i)^(yes|true|1|on|checked)$").unwrap());
    let no = NO.get_or_init(|| Regex::new(r"(?i)^(no|false|0|off|unchecked)$").unwrap());
    if yes.is_match(text) {
        return "true".into();
    }
    if no.is_match(text) {
        return "false".into();
    }
    text.to_string()
}

pub fn normalize_number(raw: &str) -> String {
    let cleaned = raw.replace(',', "");
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"-?\d+(\.\d+)?").unwrap());
    re.find(&cleaned)
        .map(|m| m.as_str().to_string())
        .unwrap_or_else(|| raw.trim().to_string())
}

pub fn normalize_time(raw: &str) -> String {
    let text = raw.trim();
    static RE12: OnceLock<Regex> = OnceLock::new();
    let re12 = RE12.get_or_init(|| Regex::new(r"(?i)^(\d{1,2}):(\d{2})\s*(AM|PM)$").unwrap());
    if let Some(c) = re12.captures(text) {
        let mut hour: u32 = c[1].parse().unwrap_or(0);
        let minute = &c[2];
        let ampm = c[3].to_ascii_uppercase();
        if ampm == "PM" && hour < 12 {
            hour += 12;
        }
        if ampm == "AM" && hour == 12 {
            hour = 0;
        }
        return format!("{hour:02}:{minute}");
    }
    static RE24: OnceLock<Regex> = OnceLock::new();
    let re24 = RE24.get_or_init(|| Regex::new(r"^(\d{1,2}):(\d{2})$").unwrap());
    if let Some(c) = re24.captures(text) {
        let hour: u32 = c[1].parse().unwrap_or(0);
        return format!("{hour:02}:{}", &c[2]);
    }
    text.to_string()
}

pub fn normalize_date(raw: &str) -> String {
    let text = raw.trim();
    static ISO: OnceLock<Regex> = OnceLock::new();
    let iso = ISO.get_or_init(|| Regex::new(r"^(\d{4})-(\d{2})-(\d{2})$").unwrap());
    if let Some(c) = iso.captures(text) {
        return format!("{}-{}-{}", &c[1], &c[2], &c[3]);
    }
    static DMY: OnceLock<Regex> = OnceLock::new();
    let dmy = DMY.get_or_init(|| Regex::new(r"^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$").unwrap());
    if let Some(c) = dmy.captures(text) {
        let day: u32 = c[1].parse().unwrap_or(0);
        let month: u32 = c[2].parse().unwrap_or(0);
        let year = &c[3];
        return format!("{year}-{month:02}-{day:02}");
    }
    text.to_string()
}

pub fn fuzzy_label_match(a: &str, b: &str) -> bool {
    let left = norm_key(a);
    let right = norm_key(b);
    if left.is_empty() || right.is_empty() {
        return false;
    }
    if left == right {
        return true;
    }
    let left_tokens: Vec<&str> = left
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| !t.is_empty())
        .collect();
    let right_tokens: Vec<&str> = right
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| !t.is_empty())
        .collect();
    if !left_tokens.is_empty()
        && !right_tokens.is_empty()
        && (left_tokens.iter().all(|t| right_tokens.contains(t))
            || right_tokens.iter().all(|t| left_tokens.contains(t)))
    {
        return true;
    }
    let (shorter, longer) = if left.len() <= right.len() {
        (left.as_str(), right.as_str())
    } else {
        (right.as_str(), left.as_str())
    };
    shorter.len() >= 4 && longer.contains(shorter)
}

fn norm_key(s: &str) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_and_times() {
        assert_eq!(normalize_number("19 years"), "19");
        assert_eq!(normalize_time("6:30PM"), "18:30");
        assert_eq!(normalize_date("15/12/2026"), "2026-12-15");
    }

    #[test]
    fn language_does_not_match_age() {
        assert!(!fuzzy_label_match("Language", "Age"));
        assert!(fuzzy_label_match("Full name", "name"));
    }

    #[test]
    fn checkbox_yes() {
        assert_eq!(normalize_checkbox("yes"), "true");
    }
}
