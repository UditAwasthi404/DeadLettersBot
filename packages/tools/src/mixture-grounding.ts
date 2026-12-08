/**
 * A3 — Mixture-of-grounding router: a11y ref → OCR → vision endpoint → human.
 * Default off; no YOLO weights in-repo.
 * A6 — Local OCR path stub (Windows.Media.Ocr / Tesseract gate).
 */

export type GroundingChannel = "a11y" | "ocr" | "vision" | "human";

export interface GroundingRequest {
  query: string;
  hasA11yRef: boolean;
  a11yPoor: boolean;
  ocrEnabled?: boolean;
  visionEnabled?: boolean;
}

export interface GroundingPlan {
  channel: GroundingChannel;
  reason: string;
  /** Remote/local vision endpoint — never bundled YOLO. */
  visionEndpoint?: string;
}

export function mixtureOfGrounding(req: GroundingRequest): GroundingPlan {
  if (req.hasA11yRef && !req.a11yPoor) {
    return { channel: "a11y", reason: "Healthy a11y ref available (tree-first)." };
  }
  if (req.ocrEnabled) {
    return { channel: "ocr", reason: "a11y poor/missing; local OCR gated on." };
  }
  if (req.visionEnabled || process.env.AGENTOS_VISION_ENDPOINT) {
    return {
      channel: "vision",
      reason: "Optional vision endpoint (Holo/UI-TARS/OmniParser remote).",
      visionEndpoint: process.env.AGENTOS_VISION_ENDPOINT,
    };
  }
  return {
    channel: "human",
    reason: "No a11y/OCR/vision; ask the user (SecureHandoff).",
  };
}

export function ocrEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.AGENTOS_LOCAL_OCR === "1";
}

export function visionEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.AGENTOS_VISION_ENDPOINT?.trim()) || env.AGENTOS_VISION === "1";
}

/** A6 stub: describe how OCR would run; does not shell out unless explicitly enabled later. */
export function localOcrPlan(platform: NodeJS.Platform = process.platform): {
  engine: "windows.media.ocr" | "tesseract" | "none";
  note: string;
} {
  if (!ocrEnabled()) {
    return { engine: "none", note: "Set AGENTOS_LOCAL_OCR=1 to enable local OCR." };
  }
  if (platform === "win32") {
    return {
      engine: "windows.media.ocr",
      note: "Use Windows.Media.Ocr for desktop/PDF shots when gated on.",
    };
  }
  return {
    engine: "tesseract",
    note: "Use Tesseract CLI when installed; not bundled in-repo.",
  };
}
