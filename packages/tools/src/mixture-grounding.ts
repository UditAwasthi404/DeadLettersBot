/**
 * A3 — Mixture-of-grounding router: a11y ref → OCR → vision endpoint → human.
 * Hybrid 4-tier ladder: native → CDP → UIA → OCR/vision.
 * A6 — Local OCR path stub (Windows.Media.Ocr / Tesseract gate).
 */

export type GroundingChannel = "a11y" | "ocr" | "vision" | "human";

export interface GroundingRequest {
  query: string;
  hasA11yRef: boolean;
  a11yPoor: boolean;
  ocrEnabled?: boolean;
  visionEnabled?: boolean;
  hasCdpRef?: boolean;
  hasUiaRef?: boolean;
}

export interface GroundingPlan {
  channel: GroundingChannel;
  reason: string;
  /** Remote/local vision endpoint — never bundled YOLO. */
  visionEndpoint?: string;
}

export type HybridGroundingTier = 1 | 2 | 3 | 4;
export type HybridGroundingChannel =
  | "native"
  | "cdp"
  | "uia"
  | "ocr"
  | "vision"
  | "human"
  | "cache";

export interface HybridGroundingRequest {
  action?: string;
  query?: string;
  nativeAvailable?: boolean;
  chromiumWindow?: boolean;
  cdpAvailable?: boolean;
  hasCdpRef?: boolean;
  hasUiaRef?: boolean;
  uiaPoor?: boolean;
  ocrHit?: boolean;
  visionEnabled?: boolean;
  cacheHit?: boolean;
  confidence?: number;
  threshold?: number;
}

export interface HybridGroundingPlan {
  tier: HybridGroundingTier;
  channel: HybridGroundingChannel;
  reason: string;
  skipVision: boolean;
  skipScreenshot: boolean;
  visionEndpoint?: string;
}

const NATIVE_ACTIONS = new Set(["run", "launch", "windows", "focus", "wait"]);
const DEFAULT_CONFIDENCE = 0.7;

export function mixtureOfGrounding(req: GroundingRequest): GroundingPlan {
  const healthyA11y =
    (req.hasA11yRef || req.hasCdpRef === true || req.hasUiaRef === true) && !req.a11yPoor;
  if (healthyA11y) {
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

/**
 * Resolve a host step on the 4-tier ladder and stop at the first confident tier.
 * Vision and full screenshots run only when tiers 1–3 miss or confidence is low.
 */
export function hybridGroundingLadder(req: HybridGroundingRequest): HybridGroundingPlan {
  const threshold = req.threshold ?? DEFAULT_CONFIDENCE;
  const confident = (req.confidence ?? 1) >= threshold;
  if (req.cacheHit && confident) {
    return {
      tier: 1,
      channel: "cache",
      reason: "Verified action cache hit; skip the model and vision.",
      skipVision: true,
      skipScreenshot: true,
    };
  }
  const action = (req.action ?? "").trim().toLowerCase();
  if ((req.nativeAvailable || NATIVE_ACTIONS.has(action)) && confident) {
    return {
      tier: 1,
      channel: "native",
      reason: "Native/PowerShell/FS/App API can finish this step.",
      skipVision: true,
      skipScreenshot: true,
    };
  }
  if (req.chromiumWindow && (req.hasCdpRef || req.cdpAvailable) && confident) {
    return {
      tier: 2,
      channel: "cdp",
      reason: "Chromium DOM/CDP ref is available.",
      skipVision: true,
      skipScreenshot: true,
    };
  }
  if (req.hasUiaRef && !req.uiaPoor && confident) {
    return {
      tier: 3,
      channel: "uia",
      reason: "Windows UIA control ref is available.",
      skipVision: true,
      skipScreenshot: true,
    };
  }
  if (req.ocrHit !== false) {
    return {
      tier: 4,
      channel: "ocr",
      reason: "Tiers 1–3 missed; try Windows.Media.Ocr before vision.",
      skipVision: false,
      skipScreenshot: false,
    };
  }
  if (req.visionEnabled || visionEnabled()) {
    return {
      tier: 4,
      channel: "vision",
      reason: "OCR missed; screenshot-mark / vision grounding.",
      skipVision: false,
      skipScreenshot: false,
      visionEndpoint: process.env.AGENTOS_VISION_ENDPOINT,
    };
  }
  return {
    tier: 4,
    channel: "human",
    reason: "No native, CDP, UIA, OCR, or vision target; ask the user.",
    skipVision: true,
    skipScreenshot: false,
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

/** Hybrid-ladder OCR: Windows helper already runs Media.Ocr independently of the A6 gate. */
export function hybridOcrPlan(platform: NodeJS.Platform = process.platform): {
  engine: "windows.media.ocr" | "tesseract" | "none";
  note: string;
} {
  if (platform === "win32") {
    return {
      engine: "windows.media.ocr",
      note: "Tier 4 uses Windows.Media.Ocr via the host helper before any vision model.",
    };
  }
  return localOcrPlan(platform);
}
