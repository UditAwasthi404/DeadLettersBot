/**
 * Skip full-screen re-encoding when UIA/DOM already resolved the target, or
 * when the active window hash and bounds have not changed. Vision steps may
 * capture an ROI or a delta against the previous frame.
 */

import { type HostRegionCandidate, decideHostRegion } from "./host-region-policy.ts";
import type { CropBox } from "./token-hygiene.ts";

export type HostCaptureMode = "skip" | "delta" | "roi" | "full";

export interface HostWindowBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function hostScreenshotPolicy(input: {
  grounding: "native" | "cdp" | "uia" | "ocr" | "vision" | "cache" | "human";
  explicitScreenshot?: boolean;
  /** Grounding actually failed. Choosing OCR or vision alone does not imply this. */
  groundingFailed?: boolean;
  /** Trusted, fresh pane or control rectangle in viewport coordinates. */
  region?: HostRegionCandidate | null;
  windowHash?: string | null;
  previousWindowHash?: string | null;
  bounds?: HostWindowBounds | null;
  previousBounds?: HostWindowBounds | null;
  viewport?: { width: number; height: number };
  marks?: ReadonlyArray<{ x: number; y: number; width: number; height: number }>;
}): { mode: HostCaptureMode; crop: CropBox | null; reason: string } {
  if (input.explicitScreenshot) {
    return { mode: "full", crop: null, reason: "explicit screenshot" };
  }
  if (input.groundingFailed) {
    return { mode: "full", crop: null, reason: "grounding failed; full frame required" };
  }
  if (
    input.grounding === "native" ||
    input.grounding === "cdp" ||
    input.grounding === "uia" ||
    input.grounding === "cache"
  ) {
    return {
      mode: "skip",
      crop: null,
      reason: "UIA/DOM/native resolved the target; skip full-screen re-encode",
    };
  }
  const sameHash =
    Boolean(input.windowHash) &&
    Boolean(input.previousWindowHash) &&
    input.windowHash === input.previousWindowHash;
  const sameBounds =
    Boolean(input.bounds) &&
    Boolean(input.previousBounds) &&
    input.bounds?.x === input.previousBounds?.x &&
    input.bounds?.y === input.previousBounds?.y &&
    input.bounds?.w === input.previousBounds?.w &&
    input.bounds?.h === input.previousBounds?.h;
  if (sameHash && sameBounds) {
    return { mode: "delta", crop: null, reason: "active window hash and bounds unchanged" };
  }
  if (input.viewport && input.region) {
    const decision = decideHostRegion({
      enabled: true,
      viewport: { x: 0, y: 0, w: input.viewport.width, h: input.viewport.height },
      hint: { kind: input.region.kind, id: input.region.id },
      candidate: input.region,
      groundingFailed: Boolean(input.groundingFailed),
    });
    if (decision.mode === "region") {
      const { x, y, w, h } = decision.rect;
      return {
        mode: "roi",
        crop: { x, y, width: w, height: h },
        reason: `${input.grounding} ROI around a trusted ${input.region.kind}`,
      };
    }
    return { mode: "full", crop: null, reason: `full frame required: ${decision.reason}` };
  }
  return { mode: "full", crop: null, reason: "vision step needs a full frame" };
}
