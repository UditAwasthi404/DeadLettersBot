//! Nimbus Kitty placement. Logical pixels; the host applies DPI once.

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PetPoint {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WorkArea {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

pub const PET_SIZE: f64 = 160.0;

pub fn clamp_pet(position: PetPoint, area: WorkArea) -> PetPoint {
    let max_x = area.x + (area.width - PET_SIZE).max(0.0);
    let max_y = area.y + (area.height - PET_SIZE).max(0.0);
    PetPoint {
        x: position.x.clamp(area.x, max_x),
        y: position.y.clamp(area.y, max_y),
    }
}

pub fn snap_pet(position: PetPoint, area: WorkArea) -> PetPoint {
    let clamped = clamp_pet(position, area);
    let left = (clamped.x - area.x).abs();
    let right = (area.x + area.width - PET_SIZE - clamped.x).abs();
    let x = if left < 48.0 {
        area.x
    } else if right < 48.0 {
        area.x + (area.width - PET_SIZE).max(0.0)
    } else {
        clamped.x
    };
    PetPoint { x, y: clamped.y }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PetNotice {
    pub seq: u64,
    pub action_id: String,
    pub tool_name: String,
}

/// Drop duplicate or stale approval notices after a pet reload.
pub fn accept_notice(last_seq: u64, notice: &PetNotice) -> bool {
    notice.seq > last_seq && !notice.action_id.is_empty() && !notice.tool_name.is_empty()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stays_inside_work_area() {
        let area = WorkArea {
            x: 0.0,
            y: 0.0,
            width: 800.0,
            height: 600.0,
        };
        let p = clamp_pet(PetPoint { x: 900.0, y: -10.0 }, area);
        assert_eq!(p.x, 640.0);
        assert_eq!(p.y, 0.0);
    }

    #[test]
    fn ignores_stale_approval() {
        let notice = PetNotice {
            seq: 3,
            action_id: "a1".into(),
            tool_name: "Computer".into(),
        };
        assert!(!accept_notice(3, &notice));
        assert!(accept_notice(2, &notice));
    }
}
