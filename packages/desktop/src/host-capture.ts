/**
 * Pure helpers for host capture reuse and redaction.
 * Nothing here touches Electron, so capture policy can be tested on plain bitmaps.
 */
import { createHash } from "node:crypto";

/** Bump when the redaction policy changes so older encoded frames are not reused. */
export const HOST_CAPTURE_MASK_VERSION = 2;

/** The sampled change detector can miss a caret, a digit or a tiny toggle. */
export function capturePixelDigest(pixels: Uint8Array): string {
  return createHash("sha256").update(pixels).digest("hex");
}

/**
 * Let optional icons run alongside the required UIA/OCR pass. A cold model or a
 * slow CPU must not queue work behind an old frame. A result belongs only to
 * its original caller, even if the worker finishes after the budget expires.
 */
export function createCaptureIconReader<T>() {
  let busy = false;
  return (detect: () => Promise<T[]>) => {
    if (busy) return async () => [] as T[];
    busy = true;
    const pending = Promise.resolve()
      .then(detect)
      .catch((): T[] => [])
      .finally(() => {
        busy = false;
      });
    return async (extraMs: number): Promise<T[]> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          pending,
          new Promise<T[]>((resolve) => {
            timer = setTimeout(() => resolve([]), extraMs);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    };
  };
}

export interface CaptureRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CaptureSemantics<M = unknown, E = unknown> {
  marks: readonly M[];
  screenText?: string;
  rawElements?: readonly E[];
  frontWindow?: string;
}

export interface CaptureIdentity {
  pixelHash: string;
  /** Which surface was captured, such as the host PC or a specific window surface. */
  surface: string;
  frontWindow: string;
  width: number;
  height: number;
  display: string | number;
  maskVersion: number | string;
  /** Optional digest of the rects that were masked. A change blocks image reuse. */
  maskDigest?: string;
  /** Increment whenever perception is recomputed. */
  perceptionGeneration?: number;
  accessibilityDigest?: string;
  /** Opaque window, document and geometry key. */
  target?: string;
}

export interface CachedCapture<S extends CaptureSemantics = CaptureSemantics>
  extends CaptureIdentity {
  semantics?: S;
}

export interface EncodedFrameReuseInput<S extends CaptureSemantics = CaptureSemantics> {
  previous: CachedCapture<S> | null | undefined;
  current: CaptureIdentity;
  /** Freshly computed perception for the current frame. */
  refreshed?: S;
}

export interface EncodedFrameReuse<S extends CaptureSemantics = CaptureSemantics> {
  /** Whether the cached encoded JPEG and thumbnail bytes may be reused. */
  reuseImage: boolean;
  /** Whether the cached marks, screenText, rawElements and frontWindow may be reused. */
  reuseSemantics: boolean;
  /** Cached semantics when reusable, otherwise the refreshed perception if one was given. */
  semantics: S | undefined;
}

function present(value: unknown): boolean {
  if (typeof value === "string") return value.length > 0;
  if (typeof value === "number") return Number.isFinite(value);
  return false;
}

function sameKnown(a: unknown, b: unknown): boolean {
  return present(a) && a === b;
}

function sameFrontWindow(a: unknown, b: unknown): boolean {
  return typeof a === "string" && typeof b === "string" && a === b;
}

function sameGeometry(a: CaptureIdentity, b: CaptureIdentity): boolean {
  return (
    Number.isFinite(a.width) &&
    a.width > 0 &&
    a.width === b.width &&
    Number.isFinite(a.height) &&
    a.height > 0 &&
    a.height === b.height &&
    sameKnown(a.display, b.display)
  );
}

function sameFrame(a: CaptureIdentity, b: CaptureIdentity): boolean {
  return (
    sameKnown(a.pixelHash, b.pixelHash) &&
    sameKnown(a.surface, b.surface) &&
    sameFrontWindow(a.frontWindow, b.frontWindow) &&
    a.target === b.target &&
    sameGeometry(a, b) &&
    sameKnown(a.maskVersion, b.maskVersion) &&
    a.maskDigest === b.maskDigest
  );
}

function sameSemantics(a: CaptureSemantics, b: CaptureSemantics): boolean {
  if (a === b) return true;
  if ((a.screenText ?? "") !== (b.screenText ?? "")) return false;
  if ((a.frontWindow ?? "") !== (b.frontWindow ?? "")) return false;
  try {
    return (
      JSON.stringify(a.marks ?? []) === JSON.stringify(b.marks ?? []) &&
      JSON.stringify(a.rawElements ?? null) === JSON.stringify(b.rawElements ?? null)
    );
  } catch {
    return false;
  }
}

/**
 * Decide separately whether encoded image bytes and semantic capture fields can be reused.
 * Image reuse needs the full frame identity. Semantic reuse also needs the same
 * perception generation and accessibility digest.
 */
export function encodedFrameReusable<S extends CaptureSemantics = CaptureSemantics>(
  input: EncodedFrameReuseInput<S>,
): EncodedFrameReuse<S> {
  const { previous, current, refreshed } = input;
  if (!previous || !current) {
    return { reuseImage: false, reuseSemantics: false, semantics: refreshed };
  }
  const reuseImage = sameFrame(previous, current);
  const cached = previous.semantics;
  const reuseSemantics =
    reuseImage &&
    cached !== undefined &&
    sameKnown(previous.perceptionGeneration, current.perceptionGeneration) &&
    sameKnown(previous.accessibilityDigest, current.accessibilityDigest) &&
    (cached.frontWindow === undefined || cached.frontWindow === current.frontWindow) &&
    (refreshed === undefined || sameSemantics(cached, refreshed));
  return {
    reuseImage,
    reuseSemantics,
    semantics: reuseSemantics ? cached : refreshed,
  };
}

export interface CaptureElement {
  name?: string;
  role?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  enabled?: boolean;
  value?: string;
  toggleState?: string;
  isPassword?: boolean;
  selected?: boolean;
  expanded?: boolean;
}

const PASSWORD_LABEL = /pass\s*(word|code|phrase)|\bpwd\b|\bpasswd\b/i;
const PASSWORD_ROLE = /password|secure\s*text/i;
const INPUT_ROLE = /^(edit|textbox|text\s*field|combobox|spinbutton|document|input)$/i;

/** True for UIA password fields and for input controls labeled as passwords. */
export function isPasswordLikeElement(element: CaptureElement): boolean {
  if (element.isPassword === true) return true;
  const role = (element.role ?? "").trim();
  if (PASSWORD_ROLE.test(role)) return true;
  return INPUT_ROLE.test(role) && PASSWORD_LABEL.test(element.name ?? "");
}

/** Digest of accessibility state, including bounds. Password values are never included. */
export function captureAccessibilityDigest(
  elements: readonly CaptureElement[] | null | undefined,
): string {
  if (!elements) return "none";
  let hash = 2166136261;
  const mix = (text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    hash ^= 0xff;
    hash = Math.imul(hash, 16777619);
  };
  mix(String(elements.length));
  for (const item of elements) {
    const secret = isPasswordLikeElement(item);
    mix(
      JSON.stringify([
        item.role ?? "",
        item.name ?? "",
        item.x ?? null,
        item.y ?? null,
        item.w ?? null,
        item.h ?? null,
        item.enabled !== false,
        item.toggleState ?? "",
        secret ? "pw" : (item.value ?? ""),
        ...(item.selected !== undefined || item.expanded !== undefined
          ? [item.selected ?? null, item.expanded ?? null]
          : []),
      ]),
    );
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export interface CaptureDisplay {
  physicalX: number;
  physicalY: number;
  dipWidth: number;
  dipHeight: number;
  scaleFactor?: number;
}

export interface PasswordRects {
  rects: CaptureRect[];
  /** True when a password-like element could not be placed on the bitmap. */
  uncertain: boolean;
  reason?: string;
}

/** A line may contain a password even when only its trailing word overlaps. */
export function unmaskedVisualBoxes<T extends { left: number; top: number; w: number; h: number }>(
  boxes: T[],
  masks: PasswordRects,
): T[] {
  if (masks.uncertain) return [];
  if (!masks.rects.length) return boxes;
  return boxes.filter(
    (box) =>
      !masks.rects.some(
        (rect) =>
          box.left < Math.ceil(rect.x + rect.w) &&
          box.top < Math.ceil(rect.y + rect.h) &&
          box.left + box.w > Math.floor(rect.x) &&
          box.top + box.h > Math.floor(rect.y),
      ),
  );
}

function usableRect(rect: Partial<CaptureRect> | null | undefined): rect is CaptureRect {
  if (!rect) return false;
  const { x, y, w, h } = rect;
  return (
    typeof x === "number" &&
    typeof y === "number" &&
    typeof w === "number" &&
    typeof h === "number" &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(w) &&
    Number.isFinite(h) &&
    w > 0 &&
    h > 0
  );
}

function visibleOn(rect: CaptureRect, width: number, height: number): boolean {
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(width, Math.ceil(rect.x + rect.w));
  const y1 = Math.min(height, Math.ceil(rect.y + rect.h));
  return x1 > x0 && y1 > y0;
}

/**
 * Map password-like elements from physical desktop pixels into a capture bitmap
 * of `width` by `height`. Pass the whole result to `applyCaptureRedaction`.
 */
export function passwordRectsFromElements(
  elements: readonly CaptureElement[] | null | undefined,
  display: CaptureDisplay,
  width: number,
  height: number,
): PasswordRects {
  if (elements == null) {
    return { rects: [], uncertain: true, reason: "mask enumeration failed" };
  }
  const secrets = elements.filter((item) => item && isPasswordLikeElement(item));
  if (!secrets.length) return { rects: [], uncertain: false };

  const scale = display?.scaleFactor || 1;
  const physicalW = Math.round((display?.dipWidth ?? 0) * scale);
  const physicalH = Math.round((display?.dipHeight ?? 0) * scale);
  if (
    !display ||
    !Number.isFinite(display.physicalX) ||
    !Number.isFinite(display.physicalY) ||
    !(physicalW > 0) ||
    !(physicalH > 0) ||
    !Number.isFinite(physicalW) ||
    !Number.isFinite(physicalH) ||
    !(width > 0) ||
    !(height > 0) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  ) {
    return { rects: [], uncertain: true, reason: "invalid capture geometry" };
  }
  const sx = width / physicalW;
  const sy = height / physicalH;
  const rects: CaptureRect[] = [];
  let uncertain = false;
  for (const item of secrets) {
    if (!usableRect(item)) {
      uncertain = true;
      continue;
    }
    const rect = {
      x: (item.x - display.physicalX) * sx,
      y: (item.y - display.physicalY) * sy,
      w: item.w * sx,
      h: item.h * sy,
    };
    if (!usableRect(rect)) {
      uncertain = true;
      continue;
    }
    if (visibleOn(rect, width, height)) rects.push(rect);
  }
  return uncertain
    ? { rects, uncertain, reason: "password field has no usable bounds" }
    : { rects, uncertain };
}

/** Stable key for the rects applied to a frame, for `CaptureIdentity.maskDigest`. */
export function captureMaskDigest(rects: readonly CaptureRect[]): string {
  return rects
    .map((r) => {
      const x = Math.floor(r.x);
      const y = Math.floor(r.y);
      return `${x},${y},${Math.ceil(r.x + r.w) - x},${Math.ceil(r.y + r.h) - y}`;
    })
    .sort()
    .join(";");
}

export type CaptureMaskFn = (
  pixels: Uint8Array,
  width: number,
  height: number,
  rects: ReadonlyArray<CaptureRect>,
) => unknown;

export type CaptureRedactionInput = PasswordRects | readonly CaptureRect[];

export type CaptureRedaction<B extends Uint8Array = Uint8Array> =
  | { ok: true; bitmap: B; masked: number; maskVersion: number }
  | { ok: false; reason: string };

/**
 * Mask password rects in place on a BGRA bitmap before any encoding.
 * Returns `{ ok: false }` when masking cannot be trusted; the caller should omit the output.
 */
export function applyCaptureRedaction<B extends Uint8Array>(
  bitmap: B,
  width: number,
  height: number,
  rects: CaptureRedactionInput | null | undefined,
  maskFn: CaptureMaskFn | null | undefined,
): CaptureRedaction<B> {
  if (typeof maskFn !== "function") return { ok: false, reason: "mask function is missing" };
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    !bitmap ||
    bitmap.length < width * height * 4
  ) {
    return { ok: false, reason: "invalid bitmap" };
  }
  if (!rects) return { ok: false, reason: "password rects are unknown" };

  let list: readonly CaptureRect[];
  if (Array.isArray(rects)) {
    list = rects as readonly CaptureRect[];
  } else {
    const found = rects as PasswordRects;
    if (found.uncertain !== false) {
      return { ok: false, reason: found.reason ?? "password masking is uncertain" };
    }
    if (!Array.isArray(found.rects)) return { ok: false, reason: "password rects are unknown" };
    list = found.rects;
  }
  if (!list.every((rect) => usableRect(rect))) {
    return { ok: false, reason: "password field has no usable bounds" };
  }

  const visible = list.filter((rect) => visibleOn(rect, width, height));
  if (!visible.length) {
    return { ok: true, bitmap, masked: 0, maskVersion: HOST_CAPTURE_MASK_VERSION };
  }
  let painted: unknown;
  try {
    painted = maskFn(bitmap, width, height, visible);
  } catch {
    return { ok: false, reason: "mask function failed" };
  }
  if (painted === false || (typeof painted === "number" && painted !== visible.length)) {
    return { ok: false, reason: "not every password field was masked" };
  }
  return { ok: true, bitmap, masked: visible.length, maskVersion: HOST_CAPTURE_MASK_VERSION };
}

/** Whether a reported mask enumeration status leaves privacy uncertain. */
export function captureMaskUncertain(status: string | undefined): boolean {
  return status !== undefined && status !== "complete" && status !== "empty";
}

/**
 * The one capture source for this display. Position in the list proves nothing,
 * so an unmatched or ambiguous display has no source.
 */
export function pickCaptureSource<T extends { display_id?: string }>(
  sources: readonly T[],
  displayId: string,
  displayCount: number,
): T | null {
  const matches = displayId ? sources.filter((item) => item.display_id === displayId) : [];
  if (matches.length === 1) return matches[0] ?? null;
  if (matches.length > 1) return null;
  const only = sources[0];
  if (displayCount === 1 && sources.length === 1 && only && !only.display_id) return only;
  return null;
}

/** After repeated native grab failures, wait, then allow a single recovery probe. */
export function createGrabCooldown(
  options: { threshold?: number; baseMs?: number; maxMs?: number; now?: () => number } = {},
) {
  const threshold = options.threshold ?? 3;
  const baseMs = options.baseMs ?? 5_000;
  const maxMs = options.maxMs ?? 60_000;
  const now = options.now ?? (() => performance.now());
  let failures = 0;
  let cooldown = baseMs;
  let until = 0;
  let probing = false;
  return {
    healthy: () => failures < threshold,
    allow(): boolean {
      if (failures < threshold) return true;
      if (probing || now() < until) return false;
      probing = true;
      return true;
    },
    succeed(): void {
      failures = 0;
      cooldown = baseMs;
      until = 0;
      probing = false;
    },
    fail(): void {
      failures += 1;
      if (failures < threshold) return;
      if (probing) cooldown = Math.min(maxMs, cooldown * 2);
      probing = false;
      until = now() + cooldown;
    },
  };
}

export type CapturePixels = "present" | "omitted" | "withheld";

export interface RedactedCaptureInput<B extends Uint8Array, T, J> {
  bitmap: B;
  width: number;
  height: number;
  rects: CaptureRedactionInput | null | undefined;
  maskFn: CaptureMaskFn | null | undefined;
  encodeThumbnail: (bitmap: B, width: number, height: number) => T;
  /** Runs after the thumbnail, so it may paint marks onto the redacted bitmap. */
  encodeScreenshot?: (bitmap: B, width: number, height: number) => J;
  /** Deliberately skip encoding. Redaction is still checked first. */
  omit?: boolean;
  /** False when nothing will show the preview. */
  thumbnailConsumer?: boolean;
}

type Withheld = { ok: false; reason: string; pixels: "withheld" };

export type RedactedCapture<T, J> =
  | {
      ok: true;
      pixels: "present";
      thumbnail: T;
      screenshot?: J;
      masked: number;
      maskVersion: number;
    }
  | Withheld;

export type OptionalRedactedCapture<T, J> =
  | {
      ok: true;
      pixels: "present" | "omitted";
      thumbnail?: T;
      screenshot?: J;
      masked: number;
      maskVersion: number;
    }
  | Withheld;

/** Redact first, then encode. Encoders are never called when redaction fails. */
export function encodeRedactedCapture<B extends Uint8Array, T, J = undefined>(
  input: RedactedCaptureInput<B, T, J> & { omit?: false; thumbnailConsumer?: true },
): RedactedCapture<T, J>;
export function encodeRedactedCapture<B extends Uint8Array, T, J = undefined>(
  input: RedactedCaptureInput<B, T, J>,
): OptionalRedactedCapture<T, J>;
export function encodeRedactedCapture<B extends Uint8Array, T, J = undefined>(
  input: RedactedCaptureInput<B, T, J>,
): OptionalRedactedCapture<T, J> {
  const redacted = applyCaptureRedaction(
    input.bitmap,
    input.width,
    input.height,
    input.rects,
    input.maskFn,
  );
  if (!redacted.ok) return { ok: false, reason: redacted.reason, pixels: "withheld" };
  const base = { ok: true as const, masked: redacted.masked, maskVersion: redacted.maskVersion };
  if (input.omit) return { ...base, pixels: "omitted" };
  const thumbnail =
    input.thumbnailConsumer === false
      ? {}
      : { thumbnail: input.encodeThumbnail(redacted.bitmap, input.width, input.height) };
  if (!input.encodeScreenshot) return { ...base, ...thumbnail, pixels: "present" };
  return {
    ...base,
    ...thumbnail,
    pixels: "present",
    screenshot: input.encodeScreenshot(redacted.bitmap, input.width, input.height),
  };
}
