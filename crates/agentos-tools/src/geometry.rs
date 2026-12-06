//! Screenshot / CSS / screen coordinate helpers — port of pure `computer-use.ts` geometry.

pub const SCREENSHOT_BYTE_BUDGET: usize = 90_000;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ScreenGeometry {
    pub viewport_width: f64,
    pub viewport_height: f64,
    pub image_width: f64,
    pub image_height: f64,
    pub device_scale_factor: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

fn clamp(value: f64, min: f64, max: f64) -> f64 {
    value.max(min).min(max)
}

pub fn image_scale(geo: ScreenGeometry) -> Point {
    if geo.image_width > 0.0
        && geo.image_height > 0.0
        && geo.viewport_width > 0.0
        && geo.viewport_height > 0.0
    {
        return Point {
            x: geo.viewport_width / geo.image_width,
            y: geo.viewport_height / geo.image_height,
        };
    }
    let dpr = if geo.device_scale_factor > 0.0 {
        geo.device_scale_factor
    } else {
        1.0
    };
    Point {
        x: 1.0 / dpr,
        y: 1.0 / dpr,
    }
}

pub fn image_to_css(x: f64, y: f64, geo: ScreenGeometry) -> Point {
    let scale = image_scale(geo);
    Point {
        x: clamp(x * scale.x, 0.0, (geo.viewport_width - 1.0).max(0.0)),
        y: clamp(y * scale.y, 0.0, (geo.viewport_height - 1.0).max(0.0)),
    }
}

pub fn css_to_image(x: f64, y: f64, geo: ScreenGeometry) -> Point {
    if geo.image_width > 0.0
        && geo.image_height > 0.0
        && geo.viewport_width > 0.0
        && geo.viewport_height > 0.0
    {
        return Point {
            x: (x * (geo.image_width / geo.viewport_width)).round(),
            y: (y * (geo.image_height / geo.viewport_height)).round(),
        };
    }
    let dpr = if geo.device_scale_factor > 0.0 {
        geo.device_scale_factor
    } else {
        1.0
    };
    Point {
        x: (x * dpr).round(),
        y: (y * dpr).round(),
    }
}

pub fn css_to_screen(x: f64, y: f64, device_scale_factor: f64, chrome: Point) -> Point {
    let dpr = if device_scale_factor > 0.0 {
        device_scale_factor
    } else {
        1.0
    };
    Point {
        x: (chrome.x + x * dpr).round(),
        y: (chrome.y + y * dpr).round(),
    }
}

pub fn next_jpeg_quality(bytes: usize, quality: u32) -> Option<u32> {
    if bytes <= SCREENSHOT_BYTE_BUDGET || quality <= 24 {
        None
    } else {
        Some(24)
    }
}

pub fn jpeg_size(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 4 || bytes[0] != 0xff || bytes[1] != 0xd8 {
        return None;
    }
    let mut index = 2usize;
    while index + 8 < bytes.len() {
        if bytes[index] != 0xff {
            index += 1;
            continue;
        }
        let marker = bytes[index + 1];
        if marker == 0xd8 {
            index += 2;
            continue;
        }
        if marker == 0xd9 || marker == 0xda {
            return None;
        }
        if marker == 0xc0 || marker == 0xc1 || marker == 0xc2 {
            let height = u32::from(bytes[index + 5]) << 8 | u32::from(bytes[index + 6]);
            let width = u32::from(bytes[index + 7]) << 8 | u32::from(bytes[index + 8]);
            if width < 1 || height < 1 {
                return None;
            }
            return Some((width, height));
        }
        let length = usize::from(bytes[index + 2]) << 8 | usize::from(bytes[index + 3]);
        if length < 2 {
            return None;
        }
        index += 2 + length;
    }
    None
}

pub fn normalize_navigate_url(raw: &str) -> Option<String> {
    let mut value = raw.trim().to_string();
    if value.is_empty() || value.len() > 2000 {
        return None;
    }
    static COMMA_HOST: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let comma_host = COMMA_HOST
        .get_or_init(|| regex::Regex::new(r"(?i)^([a-z0-9-]+),([a-z]{2,})(/.*)?$").unwrap());
    if let Some(c) = comma_host.captures(&value) {
        value = format!(
            "{}.{}{}",
            &c[1],
            &c[2],
            c.get(3).map(|m| m.as_str()).unwrap_or("")
        );
    }
    static HAS_SCHEME: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let has_scheme =
        HAS_SCHEME.get_or_init(|| regex::Regex::new(r"(?i)^[a-z][a-z0-9+.-]*:").unwrap());
    if !has_scheme.is_match(&value) {
        value = format!("https://{value}");
    }
    let parsed = url::Url::parse(&value).ok()?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return None;
    }
    Some(parsed.to_string())
}

pub fn interpret_click_selector(raw: &str) -> (Option<String>, Option<String>) {
    let value = raw.trim();
    if value.is_empty() {
        return (None, None);
    }
    let cssish = value.chars().any(|c| {
        matches!(
            c,
            '#' | '.' | '[' | ']' | '>' | ':' | '+' | '~' | '*' | '='
        )
    });
    if cssish
        || matches!(
            value.to_ascii_lowercase().as_str(),
            "textarea" | "input" | "select"
        )
    {
        return (Some(value.chars().take(500).collect()), None);
    }
    (None, Some(value.chars().take(200).collect()))
}

pub fn looks_like_submit_name(name: &str) -> bool {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| {
        regex::Regex::new(
            r"(?i)\b(submit|send|purchase|buy|pay|confirm order|place order|checkout)\b",
        )
        .unwrap()
    });
    re.is_match(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scales_image_to_css() {
        let geo = ScreenGeometry {
            viewport_width: 1280.0,
            viewport_height: 800.0,
            image_width: 640.0,
            image_height: 400.0,
            device_scale_factor: 2.0,
        };
        let p = image_to_css(10.0, 20.0, geo);
        assert!((p.x - 20.0).abs() < 0.01);
        assert!((p.y - 40.0).abs() < 0.01);
    }

    #[test]
    fn navigate_typo_host() {
        let url = normalize_navigate_url("chatgpt,com").unwrap();
        assert!(url.starts_with("https://chatgpt.com"));
    }

    #[test]
    fn submit_name() {
        assert!(looks_like_submit_name("Submit response"));
        assert!(!looks_like_submit_name("Next"));
    }

    #[test]
    fn jpeg_quality_budget() {
        assert_eq!(next_jpeg_quality(100_000, 50), Some(24));
        assert_eq!(next_jpeg_quality(10_000, 50), None);
    }
}
