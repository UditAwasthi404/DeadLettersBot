/**
 * A4 — Non-overlapping mark placement (distance-transform style) + role color coding.
 * Pure geometry helpers; paintMarks consumes the placed boxes.
 */

export interface PlaceableMark {
  ref: string;
  x: number;
  y: number;
  width: number;
  height: number;
  role?: string;
}

export interface PlacedMark extends PlaceableMark {
  /** Badge anchor after collision avoidance (top-left of badge). */
  badgeX: number;
  badgeY: number;
  color: string;
}

/** Role → high-contrast badge fill (readable on screenshots). */
export const ROLE_MARK_COLORS: Record<string, string> = {
  button: "#ff3b30",
  link: "#007aff",
  a: "#007aff",
  textbox: "#34c759",
  searchbox: "#34c759",
  combobox: "#af52de",
  listbox: "#af52de",
  checkbox: "#ff9500",
  radio: "#ff9500",
  switch: "#ff9500",
  menuitem: "#5856d6",
  tab: "#5856d6",
  option: "#af52de",
  slider: "#ff2d55",
  spinbutton: "#ff9500",
  default: "#ff3b30",
};

export function colorForRole(role?: string): string {
  const fallback = "#ff3b30";
  if (!role) return ROLE_MARK_COLORS.default ?? fallback;
  const key = role.trim().toLowerCase();
  return ROLE_MARK_COLORS[key] ?? ROLE_MARK_COLORS.default ?? fallback;
}

const BADGE_W = 28;
const BADGE_H = 22;
const MIN_GAP = 4;

/**
 * Place badges near each control without overlapping.
 * Algorithm: prefer top-left of the box; if that collides with an already-placed
 * badge, walk a coarse distance grid (distance-transform style) around the box
 * and pick the nearest free cell inside the viewport.
 */
export function placeMarksNonOverlapping(
  boxes: readonly PlaceableMark[],
  viewport: { width: number; height: number } = { width: 1280, height: 720 },
  cap = 40,
): PlacedMark[] {
  const placed: PlacedMark[] = [];
  const occupied: Array<{ x: number; y: number; w: number; h: number }> = [];

  for (const box of boxes) {
    if (placed.length >= cap) break;
    if (box.width < 2 || box.height < 2) continue;
    if (box.y + box.height < 0 || box.y > viewport.height) continue;
    if (box.x + box.width < 0 || box.x > viewport.width) continue;

    const preferred = {
      x: clamp(box.x, 0, Math.max(0, viewport.width - BADGE_W)),
      y: clamp(box.y, 0, Math.max(0, viewport.height - BADGE_H)),
    };
    const spot =
      findFreeSpot(preferred, occupied, viewport) ??
      findNearestFreeAround(box, occupied, viewport) ??
      preferred;

    occupied.push({ x: spot.x, y: spot.y, w: BADGE_W, h: BADGE_H });
    placed.push({
      ...box,
      badgeX: spot.x,
      badgeY: spot.y,
      color: colorForRole(box.role),
    });
  }
  return placed;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function overlaps(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  return !(
    a.x + a.w + MIN_GAP <= b.x ||
    b.x + b.w + MIN_GAP <= a.x ||
    a.y + a.h + MIN_GAP <= b.y ||
    b.y + b.h + MIN_GAP <= a.y
  );
}

function findFreeSpot(
  preferred: { x: number; y: number },
  occupied: readonly { x: number; y: number; w: number; h: number }[],
  viewport: { width: number; height: number },
): { x: number; y: number } | null {
  const candidate = {
    x: preferred.x,
    y: preferred.y,
    w: BADGE_W,
    h: BADGE_H,
  };
  if (
    candidate.x < 0 ||
    candidate.y < 0 ||
    candidate.x + BADGE_W > viewport.width ||
    candidate.y + BADGE_H > viewport.height
  ) {
    return null;
  }
  if (occupied.some((o) => overlaps(candidate, o))) return null;
  return preferred;
}

/** Coarse spiral / grid search around the control (distance-transform style). */
function findNearestFreeAround(
  box: PlaceableMark,
  occupied: readonly { x: number; y: number; w: number; h: number }[],
  viewport: { width: number; height: number },
): { x: number; y: number } | null {
  const cx = box.x + box.width / 2;
  const cy = box.y;
  const step = Math.max(8, Math.floor(BADGE_H / 2));
  const maxR = 8;
  let bestX = 0;
  let bestY = 0;
  let bestD = Number.POSITIVE_INFINITY;
  let found = false;

  for (let r = 0; r <= maxR; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = clamp(Math.round(cx + dx * step - BADGE_W / 2), 0, Math.max(0, viewport.width - BADGE_W));
        const y = clamp(Math.round(cy + dy * step), 0, Math.max(0, viewport.height - BADGE_H));
        const candidate = { x, y, w: BADGE_W, h: BADGE_H };
        if (occupied.some((o) => overlaps(candidate, o))) continue;
        const d = dx * dx + dy * dy;
        if (d < bestD) {
          bestD = d;
          bestX = x;
          bestY = y;
          found = true;
        }
      }
    }
    if (found) return { x: bestX, y: bestY };
  }
  return null;
}

/** True when no two badges overlap (for tests). */
export function badgesNonOverlapping(marks: readonly PlacedMark[]): boolean {
  for (let i = 0; i < marks.length; i++) {
    for (let j = i + 1; j < marks.length; j++) {
      const a = marks[i]!;
      const b = marks[j]!;
      if (
        overlaps(
          { x: a.badgeX, y: a.badgeY, w: BADGE_W, h: BADGE_H },
          { x: b.badgeX, y: b.badgeY, w: BADGE_W, h: BADGE_H },
        )
      ) {
        return false;
      }
    }
  }
  return true;
}
