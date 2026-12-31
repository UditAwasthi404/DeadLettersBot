/**
 * Pure policy for scoped screen reads. Shared byte for byte between
 * packages/desktop and packages/tools, so it imports nothing.
 */

export const HOST_REGION_MAX_AGE_MS = 30_000;
/** Above this share of the display a crop saves too little. */
export const HOST_REGION_MAX_SHARE = 0.7;
export const HOST_REGION_CONTROL_PADDING = 48;

export interface HostRegionRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HostRegionHint {
  kind: "control" | "pane";
  id: string;
}

export interface HostRegionCandidate extends HostRegionHint {
  rect: HostRegionRect;
  /** Resolved by the desktop from the current observation. */
  trusted: boolean;
  ageMs: number;
}

export type HostRegionReason =
  | "region"
  | "region_disabled"
  | "grounding_failed"
  | "region_missing"
  | "region_untrusted"
  | "region_stale"
  | "region_invalid"
  | "region_clipped"
  | "region_too_large"
  | "region_conflict"
  | "region_empty"
  | "region_failed";

export type HostRegionDecision =
  | { mode: "region"; rect: HostRegionRect; reason: "region" }
  | { mode: "full"; reason: Exclude<HostRegionReason, "region"> };

function usable(rect: HostRegionRect | null | undefined): rect is HostRegionRect {
  return (
    !!rect &&
    [rect.x, rect.y, rect.w, rect.h].every((n) => typeof n === "number" && Number.isFinite(n)) &&
    rect.w > 0 &&
    rect.h > 0
  );
}

/** A control region is named only by a mark id of the current observation. */
export function parseHostRegionControlId(id: string): number | null {
  const match = /^(?:mark[-:])?([1-9]\d{0,2})$/.exec(typeof id === "string" ? id : "");
  return match ? Number(match[1]) : null;
}

export function decideHostRegion(input: {
  enabled: boolean;
  viewport: HostRegionRect;
  hint?: HostRegionHint | null;
  candidate?: HostRegionCandidate | null;
  /** True only when grounding actually failed. Choosing OCR or vision is not a failure. */
  groundingFailed?: boolean;
  padding?: number;
  maxAgeMs?: number;
}): HostRegionDecision {
  const full = (reason: Exclude<HostRegionReason, "region">): HostRegionDecision => ({
    mode: "full",
    reason,
  });
  if (!input.enabled) return full("region_disabled");
  if (input.groundingFailed) return full("grounding_failed");
  const { hint, candidate, viewport } = input;
  if (!hint || !hint.id || (hint.kind !== "control" && hint.kind !== "pane")) {
    return full("region_missing");
  }
  if (!candidate || candidate.kind !== hint.kind || candidate.id !== hint.id) {
    return full("region_missing");
  }
  if (candidate.trusted !== true) return full("region_untrusted");
  const maxAge = input.maxAgeMs ?? HOST_REGION_MAX_AGE_MS;
  if (!Number.isFinite(candidate.ageMs) || candidate.ageMs < 0 || candidate.ageMs > maxAge) {
    return full("region_stale");
  }
  const rect = candidate.rect;
  if (!usable(rect) || !usable(viewport)) return full("region_invalid");
  const right = viewport.x + viewport.w;
  const bottom = viewport.y + viewport.h;
  if (rect.x < viewport.x || rect.y < viewport.y || rect.x + rect.w > right || rect.y + rect.h > bottom) {
    return full("region_clipped");
  }
  const pad = Math.max(0, input.padding ?? (hint.kind === "control" ? HOST_REGION_CONTROL_PADDING : 0));
  const x0 = Math.max(viewport.x, Math.floor(rect.x - pad));
  const y0 = Math.max(viewport.y, Math.floor(rect.y - pad));
  const x1 = Math.min(right, Math.ceil(rect.x + rect.w + pad));
  const y1 = Math.min(bottom, Math.ceil(rect.y + rect.h + pad));
  const out = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  if (out.w * out.h > viewport.w * viewport.h * HOST_REGION_MAX_SHARE) return full("region_too_large");
  return { mode: "region", rect: out, reason: "region" };
}

/** Why a scoped read must be replaced by one full read. All rects share one space. */
export function hostRegionEscalation(input: {
  crop: HostRegionRect;
  viewport: HostRegionRect;
  lines: ReadonlyArray<HostRegionRect & { clipped?: boolean }>;
  controls?: number;
  conflicts?: number;
  failed?: boolean;
  edge?: number;
}): Exclude<HostRegionReason, "region"> | null {
  if (input.failed) return "region_failed";
  if ((input.conflicts ?? 0) > 0) return "region_conflict";
  const { crop, viewport } = input;
  const edge = input.edge ?? 2;
  const right = crop.x + crop.w;
  const bottom = crop.y + crop.h;
  for (const line of input.lines) {
    if (line.clipped || !usable(line)) return "region_clipped";
    if (
      (crop.x > viewport.x && line.x <= crop.x + edge) ||
      (crop.y > viewport.y && line.y <= crop.y + edge) ||
      (right < viewport.x + viewport.w && line.x + line.w >= right - edge) ||
      (bottom < viewport.y + viewport.h && line.y + line.h >= bottom - edge)
    ) {
      return "region_clipped";
    }
  }
  if (!input.lines.length && !(input.controls ?? 0)) return "region_empty";
  return null;
}
