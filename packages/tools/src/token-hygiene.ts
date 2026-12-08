/**
 * E3 — DOM/outline diff-only after first full snapshot.
 * E4 — Stable prompt prefix for provider caching.
 * E5 — Screenshot crop/downscale unless grounding fails.
 */

import { createHash } from "node:crypto";

/** E3: after the first full outline, subsequent observations prefer the diff. */
export function preferDiffOutline(input: {
  explicit: boolean;
  previousOutline: string;
  currentOutline: string;
  diff: string;
}): string {
  if (input.explicit) return input.currentOutline;
  if (!input.previousOutline) return input.currentOutline;
  if (input.diff && input.diff !== "no change") return input.diff;
  return "no change";
}

/** E4: hash of the stable (pinned) system prefix for cache routing / logs. */
export function stablePrefixHash(pinned: string): string {
  return createHash("sha256").update(pinned).digest("hex").slice(0, 16);
}

export interface CropBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * E5: shrink screenshot capture region around marks / focus.
 * Returns null when grounding failed and a full frame is required.
 */
export function screenshotCrop(input: {
  viewport: { width: number; height: number };
  marks?: ReadonlyArray<{ x: number; y: number; width: number; height: number }>;
  focus?: { x: number; y: number };
  groundingFailed?: boolean;
  padding?: number;
}): CropBox | null {
  if (input.groundingFailed) return null;
  const pad = input.padding ?? 80;
  const points: Array<{ x: number; y: number }> = [];
  for (const m of input.marks ?? []) {
    points.push({ x: m.x, y: m.y });
    points.push({ x: m.x + m.width, y: m.y + m.height });
  }
  if (input.focus) points.push(input.focus);
  if (!points.length) {
    // Mild downscale region: center 70% when no focus.
    const w = Math.round(input.viewport.width * 0.7);
    const h = Math.round(input.viewport.height * 0.7);
    return {
      x: Math.round((input.viewport.width - w) / 2),
      y: Math.round((input.viewport.height - h) / 2),
      width: w,
      height: h,
    };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const x = Math.max(0, Math.floor(minX - pad));
  const y = Math.max(0, Math.floor(minY - pad));
  const right = Math.min(input.viewport.width, Math.ceil(maxX + pad));
  const bottom = Math.min(input.viewport.height, Math.ceil(maxY + pad));
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}

/** Target JPEG byte budget after downscale (E5). */
export const SCREENSHOT_HYGIENE_BUDGET = 64_000;
