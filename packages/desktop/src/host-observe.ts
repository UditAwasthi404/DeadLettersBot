/**
 * Orchestrates host observations: identity binding, semantic reads, merged
 * reading, revalidation and scoped capture. Nothing here touches Electron.
 */
import { createHash } from "node:crypto";
import {
  type CapturePixels,
  HOST_CAPTURE_MASK_VERSION,
  type PasswordRects,
  applyCaptureRedaction,
  captureAccessibilityDigest,
  captureMaskDigest,
  captureMaskUncertain,
  capturePixelDigest,
  encodeRedactedCapture,
  isPasswordLikeElement,
  passwordRectsFromElements,
  unmaskedVisualBoxes,
} from "./host-capture";
import {
  type HostDisplay,
  type HostDocumentCell,
  type HostElement,
  type HostEvidenceNeed,
  type HostFrame,
  type HostFrontIdentity,
  type HostMechanismName,
  type HostObservedView,
  type HostPointWindow,
  type HostRect,
  type HostScrollPane,
  type HostSourceState,
  type HostSources,
  type HostStageName,
  type HostStep,
  type HostTelemetry,
  displayFor,
  isHostDisconnectError,
  maskHostPasswordRects,
} from "./host-computer";
import type { HostDriver, HostOcrLine, PerceptionStatus } from "./host-driver";
import {
  type GeoSize,
  type HostTransform,
  createHostTransform,
  hostDisplayGeometry,
  hostFrameSize,
  hostGeometryCacheKey,
  hostTransformForDisplay,
  hostTransformValid,
  sameHostDisplay,
} from "./host-geometry";
import {
  type HostMark,
  type HostMarkBox,
  SCREEN_TEXT_LIMIT,
  type ScreenArea,
  type ScreenTextContinuation,
  type ScreenTextPage,
  cleanMarkLabel,
  mergeMarks,
  paintMarks,
  readScreenBlocks,
  readScreenText,
  readScreenTextPage,
  screenFingerprint,
  withoutOverlayText,
} from "./host-marks";
import {
  type HostObservationControl,
  type HostObservationCoverage,
  type HostObservationReadBlock,
  type HostObservationRecord,
  buildHostObservation,
  foregroundChanged,
  hostInputMismatch,
  hostObservationId,
} from "./host-observation";
import {
  type HostReadBlock,
  type HostReading,
  type HostReadingInput,
  type HostTextCell,
  type HostTextSource,
  continueHostReading,
  hostReadingNeedsOcr,
  mergeHostReading,
  reconcileHostReading,
} from "./host-reading";
import {
  type HostRegionCandidate,
  type HostRegionHint,
  decideHostRegion,
  hostRegionEscalation,
  parseHostRegionControlId,
} from "./host-region-policy";

type Env = Record<string, string | undefined>;

// ---------- envelope ----------

const PURPOSES = ["title", "visible_text", "named_control", "pane", "effect_check", "visual"] as const;
const KINDS = ["controls", "text", "pixels", "draft", "table"] as const;
const STAGES: readonly HostStageName[] = [
  "grab", "transfer", "uia", "ocr", "icon_wait", "mask", "encode",
  "preflight", "input", "settle", "post_read", "enrich",
];
const MECHANISMS: readonly HostMechanismName[] = [
  "none", "native", "cdp", "uia", "pointer", "keyboard", "wheel", "ocr", "cache", "shell",
];
const OUTCOMES = ["issued", "unsupported", "blocked", "unknown"] as const;
const CACHES = ["none", "perception", "visual", "elements", "encoded"] as const;
const STATUSES: readonly HostSourceState[] = [
  "complete", "empty", "truncated", "timeout", "unavailable", "failed", "skipped",
];
const CODE = /^[a-z0-9_.:-]{1,64}$/;

function row(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
function oneOf<T extends string>(list: readonly T[], value: unknown): T | undefined {
  return typeof value === "string" && (list as readonly string[]).includes(value) ? (value as T) : undefined;
}
function amount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}
function code(value: unknown): string | undefined {
  return typeof value === "string" && CODE.test(value) ? value : undefined;
}
function token(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= 200 ? value : undefined;
}

/** Mirrors parseHostEvidenceRequest. Only the request frame is trusted, never `args`. */
export function hostEvidenceFromRequest(request: { evidence?: unknown; args?: unknown }): HostEvidenceNeed | null {
  const raw = row(request.evidence);
  const purpose = oneOf(PURPOSES, raw?.purpose);
  if (!raw || !purpose || typeof raw.attachment !== "boolean" || !Array.isArray(raw.required)) return null;
  const required: HostEvidenceNeed["required"] = [];
  for (const item of raw.required) {
    const kind = oneOf(KINDS, item);
    if (!kind) return null;
    if (!required.includes(kind)) required.push(kind);
  }
  const remainingMs = amount(raw.remainingMs);
  const region = row(raw.region);
  const regionKind = oneOf(["control", "pane"] as const, region?.kind);
  const regionId = token(region?.id);
  const revalidate = token(raw.revalidate);
  return {
    purpose,
    required,
    attachment: raw.attachment,
    ...(remainingMs !== undefined ? { remainingMs } : {}),
    ...(regionKind && regionId ? { region: { kind: regionKind, id: regionId } } : {}),
    ...(revalidate ? { revalidate } : {}),
  };
}

/** A mark names a region only in the observation it came from. */
export function bindHostRegion(
  evidence: HostEvidenceNeed | null,
  input: { action?: string; requested?: string; current?: string },
): HostEvidenceNeed | null {
  if (!evidence?.region) return evidence;
  if (input.action === "screenshot" && input.requested && input.requested === input.current) return evidence;
  const { region: _region, ...rest } = evidence;
  return rest;
}

const deferEnabled = (env: Env) => env.AGENTOS_HOST_DEFER_ENCODE === "1";
const regionEnabled = (env: Env) => env.AGENTOS_HOST_REGION_CAPTURE === "1";

export function hostCapabilitiesFor(env: Env): string[] {
  return [
    "evidence_v1", "telemetry_v1", "revalidate",
    ...(deferEnabled(env) ? ["semantic_read"] : []),
    ...(regionEnabled(env) ? ["region_capture"] : []),
  ];
}

export function hostEnrichmentNeeds(
  evidence: HostEvidenceNeed | null | undefined,
  input: { action: string; front: string; chromium: boolean },
): { draft: boolean; table: boolean } {
  // Consumers treat any draft text as the Notepad draft, so other windows never supply it.
  const editor = /notepad/i.test(input.front);
  const page = (input.action === "screenshot" || input.action === "elements") && input.chromium;
  if (evidence) {
    return {
      draft: editor && evidence.required.includes("draft"),
      table: page && evidence.required.includes("table"),
    };
  }
  return { draft: editor, table: page && /invoice/i.test(input.front) };
}

/** Continuation of paged screen text on a screenshot request. */
export function hostTextContinuationOf(args: Record<string, unknown>): string | null {
  if (String(args.action ?? "").trim().toLowerCase() !== "screenshot") return null;
  const given = typeof args.continuation === "string" ? args.continuation.trim() : "";
  if (given) return given.slice(0, 120);
  const target = typeof args.target === "string" ? args.target.trim() : "";
  return /^(?:hr1\.[\w.]{1,80}|text[:-]\d{1,6}(?::\d{1,8})?)$/.test(target) ? target : null;
}

// ---------- telemetry ----------

const round = (ms: number) => Math.round(ms * 10) / 10;

export interface HostTelemetryMeter {
  now(): number;
  add(stage: HostStageName, ms: number): void;
  cache(layer: NonNullable<HostTelemetry["cache"]>): void;
  bytes(count: number): void;
  reason(value: string): void;
  mechanism(value: HostMechanismName): void;
  finish(exec?: HostTelemetry | null): HostTelemetry;
  refuse(value: string): HostTelemetry;
}

export function createHostTelemetry(now: () => number = () => performance.now()): HostTelemetryMeter {
  const started = now();
  const stages: HostTelemetry["stages"] = {};
  let cache: HostTelemetry["cache"];
  let bytes: number | undefined;
  let reason: string | undefined;
  let mechanism: HostMechanismName | undefined;

  const build = (exec: HostTelemetry | null | undefined, forced?: string): HostTelemetry => {
    const other = row(exec);
    const merged: HostTelemetry["stages"] = {};
    const theirs = row(other?.stages) ?? {};
    for (const stage of STAGES) {
      const ms = stages[stage] ?? amount(theirs[stage]);
      if (ms !== undefined) merged[stage] = round(ms);
    }
    const attempts: NonNullable<HostTelemetry["attempts"]> = [];
    if (Array.isArray(other?.attempts)) {
      for (const item of other.attempts.slice(0, 12)) {
        const attempt = row(item);
        const used = oneOf(MECHANISMS, attempt?.mechanism);
        const outcome = oneOf(OUTCOMES, attempt?.outcome);
        if (used && outcome) attempts.push({ mechanism: used, outcome });
      }
    }
    const theirMechanism = oneOf(MECHANISMS, other?.mechanism);
    const used = theirMechanism && theirMechanism !== "none" ? theirMechanism : (mechanism ?? theirMechanism);
    const layer = cache ?? oneOf(CACHES, other?.cache);
    const sent = bytes ?? amount(other?.bytes);
    const why = forced ?? code(other?.reason) ?? reason;
    return {
      version: 2,
      totalMs: round(Math.max(0, now() - started)),
      stages: merged,
      ...(used ? { mechanism: used } : {}),
      ...(attempts.length ? { attempts } : {}),
      ...(layer ? { cache: layer } : {}),
      ...(sent !== undefined ? { bytes: sent } : {}),
      ...(why ? { reason: why } : {}),
    };
  };

  return {
    now,
    add(stage, ms) {
      if (oneOf(STAGES, stage) && amount(ms) !== undefined) stages[stage] = (stages[stage] ?? 0) + ms;
    },
    cache(layer) {
      // Keep the most valuable layer when several were hit.
      const next = oneOf(CACHES, layer);
      if (!next) return;
      if (!cache || next === "perception" || cache === "none" || (cache === "elements" && next !== "none")) {
        cache = next;
      }
    },
    bytes(count) {
      if (amount(count) !== undefined) bytes = (bytes ?? 0) + count;
    },
    reason(value) {
      reason = code(value) ?? reason;
    },
    mechanism(value) {
      mechanism = oneOf(MECHANISMS, value) ?? mechanism;
    },
    finish: (exec) => build(exec),
    refuse(value) {
      const out = build(null, code(value) ?? "refused");
      return { ...out, mechanism: out.mechanism ?? "none" };
    },
  };
}

// ---------- contracts ----------

type Perception = Awaited<ReturnType<HostDriver["perceive"]>>;

export type HostObserveDriver = Pick<
  HostDriver,
  | "frontIdentity" | "frontWindow" | "elements" | "perceive" | "ocr" | "ocrRegion"
  | "visibleText" | "scrollPanes" | "readPane" | "windowsAt" | "setReadBudget" | "elementsTruncated"
>;

export interface HostObserveBrowser {
  identity?(front: string): Promise<{ document: string } | null>;
  bindDocument?(document: string | null): void;
  inspectSensitive?(front: string): Promise<{ sensitive: boolean }>;
  readVisible?(front: string, windowBounds?: HostRect): Promise<{
    document: string;
    cells: Array<{ text: string; role?: string; x: number; y: number; w: number; h: number }>;
    viewport: HostRect;
    uncovered: HostRect[];
    complete: boolean;
    /** Protected fields in desktop physical pixels. */
    masked?: HostRect[];
  } | null>;
}

type DomRead = NonNullable<Awaited<ReturnType<NonNullable<HostObserveBrowser["readVisible"]>>>>;

/** One DOM read of the foreground page, shared by masking and reading. */
interface PageRead {
  dom: DomRead | null;
  bounds?: HostRect;
  /** Null when a protected field cannot be placed. */
  secrets: HostElement[] | null;
}

export interface HostReadingApi {
  merge(input: HostReadingInput): HostReading;
  needsOcr(input: HostReadingInput): boolean;
  reconcile(
    input: HostReadingInput,
    reread: (area: ScreenArea) => Promise<readonly HostTextCell[] | null>,
    max?: number,
  ): Promise<HostReading>;
  next(blocks: readonly HostReadBlock[], token: string, limit?: number): (ScreenTextPage & { token?: string }) | null;
}

export interface HostGrab {
  pixels: Buffer;
  width: number;
  height: number;
  ocrPath: string;
  /** True when the driver still holds this frame for region OCR. */
  native: boolean;
  title?: string;
  transferMs?: number;
  release?(): void;
}

export interface HostObserveContext {
  runId: string;
  revision?: number;
  epoch: number;
}

export interface HostObservedShot {
  jpeg: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
  marks: HostMark[];
  hash: string;
  generation: number;
  observationId: string;
  observation: HostObservationRecord;
  pixels: CapturePixels;
  rawElements?: HostElement[];
  screenText?: string;
  frontWindow?: string;
  identity?: HostFrontIdentity;
  sources?: HostSources;
  cropped?: boolean;
  textCoverage?: "visible" | "partially_read";
}

export interface HostObserveDeps {
  driver: HostObserveDriver;
  env: Env;
  machineId: string;
  context(): HostObserveContext;
  displays(): readonly HostDisplay[];
  nextGeneration(): number;
  now?(): number;
  reading?: HostReadingApi;
  grab(rect: HostRect, display: HostDisplay): Promise<HostGrab>;
  codec: {
    resize(pixels: Buffer, from: GeoSize, to: GeoSize): Buffer;
    encode(pixels: Buffer, width: number, height: number, detailed?: boolean): Buffer;
    thumbnail(pixels: Buffer, width: number, height: number): Buffer;
  };
  /** Starts optional icon detection. Boxes are in grabbed pixels. */
  icons?(grab: HostGrab): (extraMs: number) => Promise<ScreenArea[]>;
  /** Our own overlay in full-frame pixels. */
  overlays?(display: HostDisplay, width: number, height: number, withGhost?: boolean): ScreenArea[];
  /** Whether anything shows the preview thumbnail. */
  preview?(): boolean;
  /** Replaces the built-in full capture. It must report through `hooks`. */
  fullCapture?(display: HostDisplay): Promise<HostObservedShot>;
}

export interface HostObserveRequest {
  evidence: HostEvidenceNeed | null;
  telemetry: HostTelemetryMeter;
  browser?: HostObserveBrowser | null;
  forceFull?: boolean;
}

/** What a full capture learned before it read the screen. */
export interface HostCaptureStart {
  display: HostDisplay;
  context: HostObserveContext;
  generation: number;
  target: Target | null;
  /** Cache key covering token, document and geometry. */
  key: string;
  thumbnail: boolean;
}

/** Perception of a full capture, in full-frame pixels. */
export interface HostCapturePerception {
  marks: HostMark[];
  rawElements?: HostElement[];
  maskElements?: HostElement[] | null;
  maskStatus?: string;
  screenText?: string;
  frontWindow?: string;
  identity?: HostFrontIdentity;
  sources?: HostSources;
  /** OCR lines before masking. */
  ocrLines?: Array<ScreenArea & { name: string; clipped?: boolean }>;
  visualBoxes?: HostMarkBox[];
  reading?: HostCaptureReading;
  /** Freshness digest of the native listing, before page masks were applied. */
  access?: string;
}

export interface HostCaptureReading {
  blocks: HostReadBlock[];
  text: string;
  coverage: "visible" | "partially_read";
  detail?: string;
  continuation?: string;
  next?: ScreenTextContinuation;
  conflicts: number;
  sources: HostSources;
  proof?: TextProof;
}

export type HostObservationFields = Partial<
  Pick<
    Parameters<typeof buildHostObservation>[0],
    "windowToken" | "app" | "documentToken" | "documentKind" | "focusedControl" | "blocks" | "coverage"
  >
>;

interface Target {
  identity: HostFrontIdentity;
  native: HostFrontIdentity;
  cdp: string | null;
  kind: "tab" | "document";
}

interface TextProof {
  source: "dom" | "uia" | "pane";
  pane?: string;
  bounds?: HostRect;
  digest: string;
  /** Protected page fields seen when this was read. */
  secrets?: string;
}

export interface HostBoundObservation {
  observationId: string;
  observation: HostObservationRecord;
  context: HostObserveContext;
  display: HostDisplay;
  frame: HostFrame;
  target: Target | null;
  marks: HostMark[];
  elements: HostElement[];
  pixels: CapturePixels;
  sources: HostSources;
  cropped: boolean;
  at: number;
  /** Null when no native check can prove freshness. */
  access: string | null;
  pixelProof?: { rect: HostRect; digest: string };
  textProof?: TextProof;
  reading?: HostCaptureReading;
  /** Where the page now being served starts. */
  page?: { token: string; at?: ScreenTextContinuation };
}

export type HostTextContinuation =
  | { ok: true; text: string; continuation: string | null; observation: HostObservationRecord }
  | { ok: false; error: string };

// ---------- helpers ----------

const CHROMIUM = /\b(chrome|chromium|edge|brave|msedge)\b/i;
const TEXT_ROLES = /^(text|statictext|heading|header|headeritem)$/i;
const ITEM_ROLES = /^(listitem|dataitem|treeitem)$/i;
const MARKER_ROOM = 48;

const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);
const area = (r: HostRect): ScreenArea => ({ left: r.x, top: r.y, w: r.w, h: r.h });
const rect = (a: ScreenArea): HostRect => ({ x: a.left, y: a.top, w: a.w, h: a.h });
const validRect = (r: HostRect | null | undefined): r is HostRect =>
  !!r && [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w > 0 && r.h > 0;
const touches = (a: HostRect, b: HostRect) =>
  a.x < b.x + b.w && a.y < b.y + b.h && a.x + a.w > b.x && a.y + a.h > b.y;
const inside = (a: HostRect, b: HostRect, slack = 0) =>
  a.x >= b.x - slack && a.y >= b.y - slack && a.x + a.w <= b.x + b.w + slack && a.y + a.h <= b.y + b.h + slack;
const centeredIn = (a: HostRect, b: HostRect) => {
  const x = a.x + a.w / 2;
  const y = a.y + a.h / 2;
  return x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h;
};
const usable = (s?: string) => s === "complete" || s === "truncated";
const broken = (s?: string) => s === "failed" || s === "timeout" || s === "unavailable";
const status = (s: unknown, fallback: HostSourceState): HostSourceState => oneOf(STATUSES, s) ?? fallback;
const loose = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

function isChromium(id: HostFrontIdentity): boolean {
  return CHROMIUM.test(`${id.title} ${id.app ?? ""}`);
}

function bounded(value: string): string {
  return value.length <= 200 ? value : `id-${sha(value)}`;
}

function sameTarget(a: Target | null, b: Target | null, document = true): boolean {
  if (!a || !b) return false;
  if (a.identity.token !== b.identity.token) return false;
  return !document || (a.identity.document ?? "") === (b.identity.document ?? "");
}

function sameContext(a: HostObserveContext, b: HostObserveContext): boolean {
  return a.runId === b.runId && a.revision === b.revision && a.epoch === b.epoch;
}

function frameOf(display: HostDisplay, size: GeoSize): HostFrame {
  return {
    displayId: display.id,
    displayIndex: display.index,
    imageWidth: size.width,
    imageHeight: size.height,
    dipX: display.dipX,
    dipY: display.dipY,
    dipWidth: display.dipWidth,
    dipHeight: display.dipHeight,
    scaleFactor: display.scaleFactor,
    physicalX: display.physicalX,
    physicalY: display.physicalY,
  };
}

function displayRect(display: HostDisplay): HostRect {
  const g = hostDisplayGeometry(display);
  return { x: g.origin.x, y: g.origin.y, w: g.display.width, h: g.display.height };
}

/** Masks of a perception, or null when privacy cannot be established. */
export function hostPerceptionMasks(p: Perception | null | undefined): HostElement[] | null {
  if (!p || captureMaskUncertain(p.maskStatus) || broken(p.uiaStatus)) return null;
  return p.maskElements ?? p.elements;
}

export function hostPerceptionSources(p: Perception | null | undefined, ocr: boolean): HostSources {
  if (!p) return { uia: "failed", ocr: ocr ? "failed" : "skipped", mask: "failed" };
  return {
    uia: p.truncated ? "truncated" : status(p.uiaStatus, p.elements.length ? "complete" : "empty"),
    ocr: ocr ? status(p.ocrStatus, p.lines?.length ? "complete" : "empty") : "skipped",
    mask: status(p.maskStatus, "complete"),
  };
}

/** Records the helper's own intervals, or the measured wait when it gave none. */
export function recordHostPerception(meter: HostTelemetryMeter, p: Perception | null, spent: number, ocr: boolean) {
  const uia = amount(p?.timings?.uiaMs);
  const read = amount(p?.timings?.ocrMs);
  meter.add("uia", uia ?? spent);
  if (ocr && read !== undefined) meter.add("ocr", read);
  else if (ocr && uia === undefined) meter.add("ocr", spent);
}

function accessDigest(elements: readonly HostElement[], masks: readonly HostElement[]): string {
  return sha([
    captureAccessibilityDigest(elements),
    elements.filter((e) => e.focused).map((e) => [e.name, e.role]),
    masks.filter(isPasswordLikeElement).map((m) => [m.x, m.y, m.w, m.h]),
  ]);
}

/** The page reader stops listing protected fields at this many. */
const PAGE_MASK_LIMIT = 100;

function pageSecrets(dom: DomRead | null): HostElement[] | null {
  const list = dom?.masked ?? [];
  if (!Array.isArray(list) || list.length >= PAGE_MASK_LIMIT || !list.every(validRect)) return null;
  return list.map((r) => ({
    name: "", role: "Edit", scope: "window" as const, enabled: true, isPassword: true,
    x: r.x, y: r.y, w: r.w, h: r.h,
  }));
}

const secretsDigest = (secrets: readonly HostRect[]) => sha(secrets.map((s) => [s.x, s.y, s.w, s.h]));

/** Controls over a protected page field may carry its value in their name or value. */
function withoutPageSecrets(elements: readonly HostElement[], secrets: readonly HostRect[]): HostElement[] {
  if (!secrets.length) return [...elements];
  return elements.filter((e) => e.scope !== "window" || !validRect(e) || !secrets.some((s) =>
    centeredIn(e, s) || (centeredIn(s, e) && e.w * e.h <= s.w * s.h * 4)));
}

function cellsDigest(cells: readonly HostDocumentCell[], extra?: unknown): string {
  return sha([cells.map((c) => [c.isPassword ? "" : c.text, c.role ?? "", c.x, c.y, c.w, c.h]), extra ?? null]);
}

function marker(at: ScreenTextContinuation): string {
  return `\n[more screen text; continuation ${at.offset ? `${at.block}:${at.offset}` : at.block}]`;
}

/** Position encoded by the reading module's own token. */
function positionOf(value: string): ScreenTextContinuation | undefined {
  const m = /^hr1\.[0-9a-f]+\.([0-9a-z]+)\.([0-9a-z]+)\./.exec(value);
  if (!m) return undefined;
  const block = Number.parseInt(m[1] ?? "", 36);
  const offset = Number.parseInt(m[2] ?? "", 36);
  return { block, ...(offset ? { offset } : {}) };
}

function withMarker(text: string, at: ScreenTextContinuation | undefined): string {
  return at ? text + marker(at) : text;
}

export function hostObservedView(shot: HostObservedShot): HostObservedView {
  return {
    ...(shot.identity ? { identity: shot.identity } : {}),
    front: shot.frontWindow ?? shot.identity?.title ?? "",
    screenText: shot.pixels === "withheld" ? "" : (shot.screenText ?? ""),
    ...(shot.cropped ? { cropped: true } : {}),
    pixels: shot.pixels,
  };
}

/** Adds wire identity, sources and pixel evidence to an outgoing result. */
export function hostObservationPayload<T extends Record<string, unknown>>(
  payload: T,
  current: Pick<HostBoundObservation, "target" | "context" | "sources"> | null,
  shot: Pick<HostObservedShot, "pixels" | "sources" | "textCoverage"> | null | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...payload };
  const id = current?.target?.identity;
  if (current && id?.token && Number.isSafeInteger(current.context.epoch) && current.context.epoch >= 0) {
    out.identity = {
      window: id.token,
      ...(id.document ? { document: id.document } : {}),
      epoch: current.context.epoch,
    };
  } else delete out.identity;
  const sources = (row(out.sources) as HostSources | null) ?? shot?.sources ?? current?.sources;
  if (sources && Object.keys(sources).length) out.sources = { ...sources };
  else delete out.sources;
  const image = row(out.image);
  if (image && !image.data) delete out.image;
  if (shot?.pixels === "omitted") {
    delete out.image;
    out.pixelEvidence = "omitted";
    out.imageOmitted = true;
  }
  if (shot?.pixels !== "withheld" && shot?.textCoverage && out.textCoverage === undefined) {
    out.textCoverage = shot.textCoverage;
  }
  const more = typeof out.screenText === "string"
    ? /\n\[more screen text; continuation ([\d:]+)\]$/.exec(out.screenText)?.[1]
    : undefined;
  if (more && shot?.pixels !== "withheld" && typeof out.summary === "string") {
    out.summary = `${out.summary} More screen text remains; read it with {action:"screenshot", continuation:"${more}"}.`.trim();
  }
  return out;
}

// ---------- observer ----------

export function createHostObserver(deps: HostObserveDeps) {
  const { driver, env, codec } = deps;
  const now = deps.now ?? (() => performance.now());
  const reading: HostReadingApi = deps.reading ?? {
    merge: mergeHostReading,
    needsOcr: hostReadingNeedsOcr,
    reconcile: reconcileHostReading,
    next: continueHostReading,
  };
  const idle: HostObserveRequest = { evidence: null, telemetry: createHostTelemetry(now) };
  let request: HostObserveRequest = idle;
  let budgeted = false;
  let current: HostBoundObservation | null = null;
  let bound: HostBoundObservation | null = null;
  let boundIssued = false;
  let generation = 0;
  let regionCache: { key: string; jpeg: Buffer; thumb: Buffer } | null = null;
  /** Window whose browser document was last confirmed. */
  let pagedWindow = "";
  /** The latest full capture was discarded because its target moved. */
  let drifted = false;

  const meter = () => request.telemetry;

  async function timed<T>(stage: HostStageName, run: () => Promise<T>): Promise<T> {
    const at = meter().now();
    try {
      return await run();
    } finally {
      meter().add(stage, meter().now() - at);
    }
  }

  async function soft<T>(run: () => Promise<T> | undefined, fallback: T): Promise<T> {
    try {
      const pending = run();
      return pending ? await pending : fallback;
    } catch (error) {
      if (isHostDisconnectError(error)) throw error;
      return fallback;
    }
  }

  async function perceive(path?: string): Promise<Perception | null> {
    const at = meter().now();
    const p = await soft<Perception | null>(() => driver.perceive(path), null);
    recordHostPerception(meter(), p, meter().now() - at, Boolean(path));
    return p;
  }

  // ----- identity -----

  async function combine(native: HostFrontIdentity | null | undefined): Promise<Target | null> {
    if (!native?.token) return null;
    const chromium = isChromium(native);
    let cdp: string | null = null;
    const browser = request.browser;
    if (chromium && native.title && browser?.identity && env.AGENTOS_HOST_BROWSER_CDP !== "0") {
      const look = () => (browser.identity?.(native.title) ?? Promise.resolve(null)).catch(() => null);
      let found = await look();
      // One missed lookup on a page seen before would read as a document change.
      if (!found?.document && pagedWindow === native.token) found = await look();
      cdp = found?.document || null;
      if (cdp) pagedWindow = native.token;
      else if (pagedWindow === native.token) pagedWindow = "";
    }
    const document = cdp ? bounded(native.document ? `${native.document}+${cdp}` : cdp) : native.document ? bounded(native.document) : "";
    const { document: _native, ...rest } = native;
    return {
      identity: { ...rest, token: bounded(native.token), ...(document ? { document } : {}) },
      native,
      cdp,
      kind: cdp || chromium || native.document?.startsWith("tab-") ? "tab" : "document",
    };
  }

  async function readTarget(): Promise<Target | null> {
    if (!driver.frontIdentity) return null;
    return combine(await soft<HostFrontIdentity | null>(() => driver.frontIdentity?.(), null));
  }

  function cacheKey(display: HostDisplay, target: Target | null, region?: HostRect): string {
    if (!target && !region) return "";
    const g = hostDisplayGeometry(display);
    return hostGeometryCacheKey({
      region: region ?? null,
      scale: g.scale,
      origin: g.origin,
      token: target?.identity.token ?? "",
      document: target?.identity.document ?? "",
      maskVersion: HOST_CAPTURE_MASK_VERSION,
    });
  }

  const liveDisplay = (display: HostDisplay) =>
    sameHostDisplay(display, deps.displays().find((d) => d.id === display.id));

  // ----- geometry and text -----

  function transformOf(display: HostDisplay, frame: GeoSize, grabbed?: GeoSize): HostTransform | null {
    const g = hostDisplayGeometry(display);
    if (!grabbed || (grabbed.width === g.display.width && grabbed.height === g.display.height)) {
      return hostTransformForDisplay(display, { frame });
    }
    return createHostTransform({ ...g, display: grabbed, frame });
  }

  function controlBoxes(elements: readonly HostElement[], t: HostTransform): HostMarkBox[] {
    return elements.map((e) => ({
      name: e.name,
      source: "uia" as const,
      role: e.role,
      scope: e.scope,
      ...area(t.physicalToFrameExact(e)),
    }));
  }

  function focusOf(elements: readonly HostElement[], marks: readonly HostMark[], t: HostTransform): HostObservationControl | null {
    const e = elements.find((item) => item.focused);
    if (!e || !e.role) return null;
    const box = t.physicalToFrameExact(e);
    const mark = marks.find((m) => m.source === "uia" && m.role === e.role &&
      Math.abs(m.left - box.x) < 1.5 && Math.abs(m.top - box.y) < 1.5);
    const shown = t.physicalToFrame(e);
    return {
      id: mark ? `mark-${mark.id}` : "focused",
      role: e.role,
      name: cleanMarkLabel(e.name ?? "").slice(0, 120),
      ...(shown ? { bounds: { x: shown.x, y: shown.y, width: shown.w, height: shown.h } } : {}),
    };
  }

  function nativeCells(
    cells: readonly HostDocumentCell[],
    source: HostTextSource,
    t: HostTransform,
    scope?: HostRect,
  ): HostTextCell[] {
    const out: HostTextCell[] = [];
    for (const c of cells) {
      if (!validRect(c)) continue;
      if (scope && !centeredIn(c, scope)) continue;
      const box = t.physicalToFrame(c);
      if (!box) continue;
      const clipped = (c as { clipped?: boolean }).clipped === true;
      out.push({
        text: c.text,
        source,
        ...(c.role ? { role: c.role } : {}),
        ...area(box),
        ...(clipped ? { clipped } : {}),
        ...(c.isPassword ? { secret: true } : {}),
      });
    }
    return out;
  }

  function ocrCells(
    lines: ReadonlyArray<ScreenArea & { name: string; clipped?: boolean }>,
    elements: readonly HostMarkBox[],
    overlays: readonly ScreenArea[],
  ): HostTextCell[] {
    const bar = elements.filter((e) => e.scope === "taskbar");
    let floor = bar.length ? Math.min(...bar.map((b) => b.top)) : Number.POSITIVE_INFINITY;
    if (bar.length && Math.max(...bar.map((b) => b.top + b.h)) - floor > 120) floor = Number.POSITIVE_INFINITY;
    return lines
      .filter((l) => l.top < floor - 2 && !overlays.some((o) => centeredIn(rect(l), rect(o))))
      .map((l) => ({
        text: l.name,
        source: "ocr" as const,
        left: l.left,
        top: l.top,
        w: l.w,
        h: l.h,
        ...(l.clipped ? { clipped: true } : {}),
      }));
  }

  /** Text already present in the control listing. Costs no extra walk. */
  function cheapCells(elements: readonly HostElement[], t: HostTransform, ocr: readonly HostTextCell[]): HostTextCell[] {
    const picked: HostDocumentCell[] = [];
    for (const e of elements) {
      if (e.scope !== "window" || !e.name || isPasswordLikeElement(e) || !validRect(e)) continue;
      const cell = { text: e.name, role: e.role, x: e.x, y: e.y, w: e.w, h: e.h };
      if (TEXT_ROLES.test(e.role)) {
        picked.push(cell);
        continue;
      }
      // Item names are often summaries. Use one only when the pixels show that same text.
      if (!ITEM_ROLES.test(e.role) || e.name.length >= 120) continue;
      const box = t.physicalToFrame(e);
      if (!box || box.h > 80) continue;
      const under = ocr.filter((o) => centeredIn(rect(o), box));
      if (under.length === 1 && loose(under[0]?.text ?? "") === loose(e.name)) picked.push(cell);
    }
    return nativeCells(picked, "uia", t);
  }

  async function windowBounds(target: Target, elements: readonly HostElement[], display: HostDisplay) {
    if (!driver.windowsAt) return undefined;
    const view = displayRect(display);
    const anchor = elements.find((e) => e.scope === "window" && validRect(e) && centeredIn(e, view)) ?? view;
    const hits = await soft(() => driver.windowsAt?.([{ x: anchor.x + anchor.w / 2, y: anchor.y + anchor.h / 2 }]), []);
    const hit = hits[0];
    return hit?.bounds && hit.token === target.native.token && validRect(hit.bounds) ? hit.bounds : undefined;
  }

  async function readDom(target: Target, bounds?: HostRect) {
    const browser = request.browser;
    if (!target.cdp || !browser?.readVisible) return null;
    const dom = await timed("uia", () =>
      (browser.readVisible?.(target.identity.title, bounds) ?? Promise.resolve(null)).catch(() => null));
    return dom && dom.document === target.cdp && validRect(dom.viewport) ? dom : null;
  }

  async function readPage(target: Target | null, elements: readonly HostElement[], display: HostDisplay): Promise<PageRead | null> {
    if (!target?.cdp || !request.browser?.readVisible) return null;
    const bounds = await windowBounds(target, elements, display);
    const dom = await readDom(target, bounds);
    return { dom, ...(bounds ? { bounds } : {}), secrets: pageSecrets(dom) };
  }

  async function readUiaText(): Promise<{ cells: HostDocumentCell[]; status: PerceptionStatus }> {
    if (!driver.visibleText) return { cells: [], status: "unavailable" };
    return timed("uia", () =>
      soft<{ cells: HostDocumentCell[]; status: PerceptionStatus }>(() => driver.visibleText?.(), {
        cells: [],
        status: "failed",
      }));
  }

  async function readPaneText(id: string): Promise<{ cells: HostDocumentCell[]; status: PerceptionStatus }> {
    if (!driver.readPane) return { cells: [], status: "unavailable" };
    const cells = await timed("uia", () => soft<HostDocumentCell[] | null>(() => driver.readPane?.(id), null));
    if (!cells) return { cells: [], status: "failed" };
    const safe = cells.filter((c) => !isPasswordLikeElement({ name: c.text, role: c.role ?? "", isPassword: c.isPassword === true }));
    return { cells: safe, status: cells.length >= 800 ? "truncated" : safe.length ? "complete" : "empty" };
  }

  async function findPane(id: string): Promise<HostScrollPane | null> {
    const panes = await timed("uia", () => soft<HostScrollPane[]>(() => driver.scrollPanes?.(), []));
    const hits = panes.filter((p) => p.id === id);
    const pane = hits.length === 1 ? hits[0] : undefined;
    return pane && !pane.inferred && validRect(pane) ? pane : null;
  }

  interface NativeText {
    input: HostReadingInput;
    sources: HostSources;
    proof?: TextProof;
  }

  async function nativeText(
    target: Target | null,
    display: HostDisplay,
    t: HostTransform,
    elements: readonly HostElement[],
    masks: ScreenArea[],
    pane?: HostScrollPane,
    page?: PageRead | null,
  ): Promise<NativeText> {
    const found = await nativeTextOf(target, display, t, elements, masks, pane, page);
    if (page?.dom && found.proof) found.proof.secrets = secretsDigest(page.secrets ?? []);
    if (page?.dom && found.proof && page.bounds) found.proof.bounds = page.bounds;
    return found;
  }

  async function nativeTextOf(
    target: Target | null,
    display: HostDisplay,
    t: HostTransform,
    elements: readonly HostElement[],
    masks: ScreenArea[],
    pane?: HostScrollPane,
    page?: PageRead | null,
  ): Promise<NativeText> {
    if (pane) {
      const read = await readPaneText(pane.id);
      const scope = t.physicalToFrame(pane);
      return {
        input: {
          uia: { cells: nativeCells(read.cells, "uia", t, pane), status: read.status },
          masks,
          ...(scope ? { area: area(scope) } : {}),
        },
        sources: {},
        proof: { source: "pane", pane: pane.id, digest: cellsDigest(read.cells) },
      };
    }
    const sources: HostSources = {};
    if (target?.cdp && request.browser?.readVisible) {
      const { dom, bounds } = page ?? (await readPage(target, elements, display)) ?? { dom: null };
      if (dom) {
        const state: HostSourceState = !dom.complete ? "truncated" : dom.cells.length ? "complete" : "empty";
        const viewport = t.physicalToFrame(dom.viewport);
        sources.dom = state;
        if (viewport && dom.cells.length) {
          return {
            input: {
              dom: {
                cells: nativeCells(dom.cells, "dom", t),
                status: state,
                viewport: area(viewport),
                uncovered: dom.uncovered.flatMap((u) => {
                  const box = validRect(u) ? t.physicalToFrame(u) : null;
                  return box ? [area(box)] : [];
                }),
              },
              masks,
            },
            sources,
            proof: { source: "dom", ...(bounds ? { bounds } : {}), digest: cellsDigest(dom.cells, [dom.viewport, dom.uncovered]) },
          };
        }
      } else sources.dom = "unavailable";
    }
    const read = await readUiaText();
    return {
      input: { uia: { cells: nativeCells(read.cells, "uia", t), status: read.status }, masks },
      sources,
      proof: { source: "uia", digest: cellsDigest(read.cells) },
    };
  }

  async function proofHolds(proof: TextProof, target: Target): Promise<boolean> {
    const dom = proof.source === "dom" || proof.secrets ? await readDom(target, proof.bounds) : null;
    if (proof.secrets) {
      const secrets = dom ? pageSecrets(dom) : null;
      if (!secrets || secretsDigest(secrets) !== proof.secrets) return false;
    }
    if (proof.source === "dom") {
      return !!dom && cellsDigest(dom.cells, [dom.viewport, dom.uncovered]) === proof.digest;
    }
    if (proof.source === "pane") {
      if (!proof.pane || !(await findPane(proof.pane))) return false;
      return cellsDigest((await readPaneText(proof.pane)).cells) === proof.digest;
    }
    const read = await readUiaText();
    return !broken(read.status) && cellsDigest(read.cells) === proof.digest;
  }

  async function settleReading(
    input: HostReadingInput,
    extra: { sources: HostSources; proof?: TextProof },
    reread?: (area: ScreenArea) => Promise<HostTextCell[] | null>,
  ): Promise<HostCaptureReading> {
    const seen = new Map<string, Promise<HostTextCell[] | null>>();
    const once = reread && ((where: ScreenArea) => {
      const key = JSON.stringify(where);
      const hit = seen.get(key) ?? reread(where);
      seen.set(key, hit);
      return hit;
    });
    const run = (limit: number) =>
      once ? reading.reconcile({ ...input, limit }, once, 2) : Promise.resolve(reading.merge({ ...input, limit }));
    let result = await run(SCREEN_TEXT_LIMIT);
    if (result.continuation) result = await run(SCREEN_TEXT_LIMIT - MARKER_ROOM);
    let next: ScreenTextContinuation | undefined;
    if (result.continuation) {
      next = positionOf(result.continuation);
      if (!next) {
        let chars = 0;
        let block = 0;
        while (block < result.blocks.length && chars + (result.blocks[block]?.text.length ?? 0) <= result.text.length) {
          chars += (result.blocks[block]?.text.length ?? 0) + 1;
          block += 1;
        }
        next = { block };
      }
    }
    return {
      blocks: result.blocks,
      text: withMarker(result.text, next),
      coverage: result.coverage,
      ...(result.detail ? { detail: result.detail } : {}),
      ...(result.continuation ? { continuation: result.continuation } : {}),
      ...(next ? { next } : {}),
      conflicts: result.conflicts.length,
      sources: extra.sources,
      ...(extra.proof ? { proof: extra.proof } : {}),
    };
  }

  function rereader(t: HostTransform, masks: PasswordRects, overlays: readonly ScreenArea[]) {
    if (!driver.ocrRegion) return undefined;
    return async (where: ScreenArea): Promise<HostTextCell[] | null> => {
      const box = t.frameToGrab({ x: where.left - 4, y: where.top - 4, w: where.w + 8, h: where.h + 8 });
      if (!box) return null;
      const out = await timed("ocr", () =>
        soft<{ lines: HostOcrLine[]; status: PerceptionStatus }>(() => driver.ocrRegion?.(box), {
          lines: [],
          status: "failed",
        }));
      if (!usable(out.status) && out.status !== "empty") return null;
      const lines = unmaskedVisualBoxes(mapLines(out.lines, t), masks);
      return ocrCells(lines, [], overlays);
    };
  }

  function mapLines(lines: readonly HostOcrLine[], t: HostTransform, exact = true) {
    return lines.flatMap((line) => {
      if (!validRect(line)) return [];
      const box = exact ? t.grabToFrameExact(line) : t.grabToFrame(line);
      return box ? [{ name: line.text, ...area(box), ...(line.clipped ? { clipped: true } : {}) }] : [];
    });
  }

  const wantsText = (e: HostEvidenceNeed | null) =>
    !!e && (e.purpose === "visible_text" || e.required.includes("text") ||
      (e.purpose === "pane" && !e.required.includes("controls")));

  // ----- shared full-capture hooks -----

  async function start(display: HostDisplay): Promise<HostCaptureStart> {
    const context = { ...deps.context() };
    drifted = false;
    const target = await readTarget();
    const deferred = deferEnabled(env) && !!request.evidence;
    return {
      display,
      context,
      generation,
      target,
      key: cacheKey(display, target),
      thumbnail: !deferred || deps.preview?.() === true,
    };
  }

  /** Merge native and OCR text into a fresh full-frame perception. */
  async function read<P extends HostCapturePerception>(
    begun: HostCaptureStart,
    perception: P,
    size: GeoSize,
    grabbed: GeoSize,
    native: boolean,
    overlays: readonly ScreenArea[] = [],
  ): Promise<P> {
    if (!perception.ocrLines || !perception.rawElements) return perception;
    const maskList = perception.maskElements === undefined ? perception.rawElements : perception.maskElements;
    let masks = passwordRectsFromElements(maskList, begun.display, size.width, size.height);
    if (masks.uncertain || captureMaskUncertain(perception.maskStatus)) return perception;
    const t = transformOf(begun.display, size, grabbed);
    const page = await readPage(begun.target, perception.rawElements, begun.display);
    const unsafe = { ...perception, marks: [], maskElements: null, visualBoxes: undefined, screenText: undefined };
    if (page && !page.secrets) return unsafe;
    const secrets = page?.secrets ?? [];
    if (secrets.length) {
      if (!t || !maskList) return unsafe;
      const all = [...maskList, ...secrets];
      const access = accessDigest(perception.rawElements, maskList);
      masks = passwordRectsFromElements(all, begun.display, size.width, size.height);
      if (masks.uncertain) return unsafe;
      const rawElements = withoutPageSecrets(perception.rawElements, secrets);
      const controls = controlBoxes(rawElements, t);
      const icons: HostMarkBox[] = perception.marks.filter((m) => m.source === "icon").map((m) => ({ name: m.name, source: m.source, ...area(rect(m)) }));
      const lines: HostMarkBox[] = perception.ocrLines.map((l) => ({ name: l.name, source: "ocr" as const, ...area(rect(l)) }));
      const visible = [...controls, ...unmaskedVisualBoxes([...lines, ...icons], masks)];
      perception = {
        ...perception,
        rawElements,
        maskElements: all,
        marks: mergeMarks(visible, undefined, size),
        screenText: readScreenText(visible) || undefined,
        visualBoxes: undefined,
        access,
      };
    }
    if (!t || !perception.ocrLines || !perception.rawElements) return perception;
    try {
      const controls = controlBoxes(perception.rawElements, t);
      const ocr = ocrCells(unmaskedVisualBoxes(perception.ocrLines, masks), controls, overlays);
      const ocrStatus = perception.sources?.ocr ?? (ocr.length ? "complete" : "empty");
      const maskAreas = masks.rects.map(area);
      let found: NativeText = { input: { masks: maskAreas }, sources: {} };
      if (wantsText(request.evidence)) {
        found = await nativeText(begun.target, begun.display, t, perception.rawElements, maskAreas, undefined, page);
      }
      const hasNative = [found.input.dom, found.input.uia].some((s) => s && usable(s.status) && s.cells.length);
      if (!hasNative) {
        const cheap = cheapCells(perception.rawElements, t, ocr);
        if (cheap.length) found = { ...found, input: { uia: { cells: cheap, status: "complete" }, masks: maskAreas } };
      }
      const sources = { ...perception.sources, ...found.sources };
      const merged = [found.input.dom, found.input.uia].some((s) => s && usable(s.status) && s.cells.length);
      if (!merged) {
        const legacy = legacyReading(perception, controls, ocr, ocrStatus);
        return { ...perception, sources, ...(legacy ? { reading: legacy } : {}) };
      }
      const result = await settleReading(
        { ...found.input, ocr: { cells: ocr, status: ocrStatus } },
        found,
        native ? rereader(t, masks, overlays) : undefined,
      );
      if (!result.blocks.length || !result.text) return { ...perception, sources };
      return { ...perception, sources, screenText: result.text, reading: result };
    } catch (error) {
      if (isHostDisconnectError(error)) throw error;
      return perception;
    }
  }

  /** OCR-only text keeps its legacy form, but long pages can still continue. */
  function legacyReading(
    perception: HostCapturePerception,
    controls: HostMarkBox[],
    ocr: HostTextCell[],
    ocrStatus: HostSourceState,
  ): HostCaptureReading | undefined {
    const text = perception.screenText ?? "";
    const clipped = ocr.some((c) => c.clipped) || ocrStatus === "truncated";
    const m = /\n\[more screen text; continuation (\d+)(?::(\d+))?\]$/.exec(text);
    if (!m && !clipped) return undefined;
    const base = { text, coverage: "partially_read" as const, conflicts: 0, sources: {} };
    if (!m) return { ...base, blocks: [], detail: "clipped" };
    const boxes: HostMarkBox[] = [
      ...controls,
      ...ocr.map((c) => ({ name: c.text, source: "ocr" as const, ...area(rect(c)) })),
    ];
    const blocks: HostReadBlock[] = readScreenBlocks(boxes).map((b) => ({
      id: `b${b.readingOrder}`,
      text: b.text,
      source: "ocr",
      bounds: b.bounds,
      readingOrder: b.readingOrder,
      row: b.row ?? b.readingOrder,
      column: b.column ?? 0,
    }));
    const next = { block: Number(m[1]), ...(m[2] ? { offset: Number(m[2]) } : {}) };
    return { ...base, blocks, detail: "paged", continuation: legacyToken(next), next };
  }

  const legacyToken = (at: ScreenTextContinuation) => `text:${at.block}${at.offset ? `:${at.offset}` : ""}`;

  /** False when the window or document changed while the screen was read. */
  async function confirm(begun: HostCaptureStart, perception: HostCapturePerception): Promise<boolean> {
    if (!driver.frontIdentity) return true;
    if (begun.generation !== generation || !sameContext(begun.context, deps.context())) return false;
    const after = await readTarget();
    // Without a starting identity the title comparison of the caller still applies.
    if (!begun.target) return true;
    const seen = perception.identity;
    const moved = seen?.token &&
      (seen.token !== begun.target.native.token ||
        (!!seen.document && !!begun.target.native.document && seen.document !== begun.target.native.document));
    if (moved || !sameTarget(begun.target, after)) {
      drifted = true;
      meter().reason("identity_changed");
      return false;
    }
    return true;
  }

  function fields(
    target: Target | null,
    display: HostDisplay,
    size: GeoSize,
    elements: readonly HostElement[] | undefined,
    marks: readonly HostMark[],
    result: HostCaptureReading | undefined,
  ): HostObservationFields {
    const t = transformOf(display, size);
    const focus = t && elements ? focusOf(elements, marks, t) : null;
    const id = target?.identity;
    const structured = result?.blocks.some((b) => b.source !== "ocr") || (result?.continuation && !result.continuation.startsWith("text:"));
    return {
      ...(id ? { windowToken: id.token } : {}),
      ...(id?.app ? { app: id.app } : {}),
      ...(id?.document ? { documentToken: id.document } : {}),
      ...(target ? { documentKind: target.kind } : {}),
      ...(focus ? { focusedControl: focus } : {}),
      ...(structured && result ? { blocks: result.blocks as HostObservationReadBlock[] } : {}),
      ...(result
        ? {
            coverage: {
              status: result.coverage,
              ...(result.detail ? { detail: result.detail } : {}),
              ...(result.continuation ? { continuation: result.continuation } : {}),
            } satisfies HostObservationCoverage,
          }
        : {}),
    };
  }

  function remember(
    shot: HostObservedShot,
    display: HostDisplay,
    context: HostObserveContext,
    target: Target | null,
    extra: { masks?: readonly HostElement[] | null; access?: string; pixelProof?: HostBoundObservation["pixelProof"]; reading?: HostCaptureReading },
  ): HostObservedShot {
    const elements = shot.rawElements ?? [];
    const result = extra.reading;
    current = {
      observationId: shot.observationId,
      observation: shot.observation,
      context,
      display: { ...display },
      frame: frameOf(display, shot),
      target,
      marks: shot.marks,
      elements,
      pixels: shot.pixels,
      sources: shot.sources ?? {},
      cropped: shot.cropped === true,
      at: now(),
      access: shot.pixels !== "withheld" && extra.masks ? (extra.access ?? accessDigest(elements, extra.masks)) : null,
      ...(extra.pixelProof ? { pixelProof: extra.pixelProof } : {}),
      ...(result?.proof ? { textProof: result.proof } : {}),
      ...(result?.continuation ? { reading: result, page: { token: result.continuation, ...(result.next ? { at: result.next } : {}) } } : {}),
    };
    return shot;
  }

  /** Adopt a full capture. `hash` is the fingerprint of the unmasked frame. */
  function adopt(
    begun: HostCaptureStart,
    perception: HostCapturePerception,
    shot: Omit<HostObservedShot, "pixels">,
  ): HostObservedShot {
    const withheld = shot.observation.sensitivity.level === "withheld" || !shot.jpeg.length;
    const target = withheld ? null : begun.target;
    const result = withheld ? undefined : perception.reading;
    const sources = perception.sources;
    const full: HostObservedShot = {
      ...shot,
      pixels: withheld ? "withheld" : "present",
      ...(target ? { identity: target.identity } : {}),
      ...(sources && Object.keys(sources).length ? { sources } : {}),
      ...(result ? { textCoverage: result.coverage } : {}),
    };
    if (shot.jpeg.length) meter().bytes(shot.jpeg.length);
    if (withheld) meter().reason("withheld");
    else meter().mechanism(sources?.dom === "complete" ? "cdp" : shot.rawElements?.length ? "uia" : "ocr");
    const masks = perception.maskElements === undefined ? perception.rawElements : perception.maskElements;
    return remember(full, begun.display, begun.context, target, {
      masks: masks ?? null,
      ...(perception.access ? { access: perception.access } : {}),
      pixelProof: { rect: displayRect(begun.display), digest: shot.hash },
      ...(result ? { reading: result } : {}),
    });
  }

  const hooks = {
    meter,
    start,
    read,
    confirm,
    fields: (begun: HostCaptureStart, perception: HostCapturePerception, size: GeoSize, marks: readonly HostMark[]) =>
      fields(begun.target, begun.display, size, perception.rawElements, marks, perception.reading),
    adopt,
    /** Whether a cached perception was read for the same kind of request. */
    readMode: () => (wantsText(request.evidence) ? "text" : ""),
    recordPerception: (p: Perception | null, spent: number, ocr: boolean) => recordHostPerception(meter(), p, spent, ocr),
  };

  // ----- building shots -----

  function observationOf(
    display: HostDisplay,
    context: HostObserveContext,
    size: GeoSize,
    input: {
      front: string;
      marks: HostMark[];
      text?: string;
      masked: boolean;
      withheld: boolean;
      extra: HostObservationFields;
    },
  ) {
    const gen = deps.nextGeneration();
    const observationId = hostObservationId({
      runId: context.runId,
      captureGeneration: gen,
      displayId: display.id,
      frontWindow: input.front,
    });
    const observation = buildHostObservation({
      observationId,
      runId: context.runId,
      machineId: deps.machineId,
      displayId: display.id,
      scaleFactor: display.scaleFactor || 1,
      frontWindow: input.front,
      ...input.extra,
      captureId: String(gen),
      capturedAt: Date.now(),
      width: size.width,
      height: size.height,
      bounds: { x: display.dipX, y: display.dipY, width: display.dipWidth, height: display.dipHeight },
      scaleX: size.width / Math.max(1, display.dipWidth),
      scaleY: size.height / Math.max(1, display.dipHeight),
      ...(!input.withheld && input.text ? { screenText: input.text } : {}),
      marks: input.withheld ? [] : input.marks,
      maskVersion: HOST_CAPTURE_MASK_VERSION,
      masked: input.masked,
      withheld: input.withheld,
    });
    return { generation: gen, observationId, observation };
  }

  async function grab(where: HostRect, display: HostDisplay): Promise<HostGrab> {
    const at = meter().now();
    const got = await deps.grab(where, display);
    const spent = meter().now() - at;
    const transfer = got.transferMs ?? 0;
    meter().add("grab", Math.max(0, spent - transfer));
    if (got.transferMs !== undefined) meter().add("transfer", transfer);
    return got;
  }

  function resized(got: HostGrab, to: GeoSize): Buffer {
    if (got.width === to.width && got.height === to.height) return got.pixels;
    return codec.resize(got.pixels, { width: got.width, height: got.height }, to);
  }

  const overlaysOf = (display: HostDisplay, size: GeoSize, ghost = true) =>
    deps.overlays?.(display, size.width, size.height, ghost) ?? [];

  function fingerprint(bitmap: Buffer, size: GeoSize, display: HostDisplay, exact?: string): string {
    const covered = overlaysOf(display, size);
    return covered.length
      ? screenFingerprint(bitmap, size.width, size.height, covered)
      : (exact ?? capturePixelDigest(bitmap)).slice(0, 16);
  }

  function encode(bitmap: Buffer, size: GeoSize, masks: PasswordRects, marks: HostMark[], thumbnail: boolean) {
    const at = meter().now();
    const redacted = applyCaptureRedaction(bitmap, size.width, size.height, masks, maskHostPasswordRects);
    meter().add("mask", meter().now() - at);
    if (!redacted.ok) return null;
    const began = meter().now();
    const out = encodeRedactedCapture({
      bitmap,
      width: size.width,
      height: size.height,
      rects: [],
      maskFn: maskHostPasswordRects,
      thumbnailConsumer: thumbnail,
      encodeThumbnail: (px, w, h) => codec.thumbnail(px, w, h),
      encodeScreenshot: (px, w, h) => {
        if (marks.length) paintMarks(px, w, h, marks);
        return codec.encode(px, w, h, marks.length > 0 || masks.rects.length > 0);
      },
    });
    meter().add("encode", meter().now() - began);
    return out.ok && out.screenshot ? { jpeg: out.screenshot, thumb: out.thumbnail ?? Buffer.alloc(0) } : null;
  }

  async function fullCapture(display: HostDisplay): Promise<HostObservedShot> {
    if (deps.fullCapture) return deps.fullCapture(display);
    const begun = await start(display);
    const got = await grab(displayRect(display), display);
    try {
      const grabbed = { width: got.width, height: got.height };
      const size = hostFrameSize(display);
      const t = transformOf(display, size, grabbed);
      if (!t) throw new Error("invalid display geometry");
      const bitmap = Buffer.from(resized(got, size));
      const hash = fingerprint(bitmap, size, display, capturePixelDigest(got.pixels));
      const chip = overlaysOf(display, size, false);
      const icons = deps.icons?.(got);
      const p = await perceive(got.ocrPath);
      const elements = p?.elements ?? (await timed("uia", () => soft<HostElement[] | null>(() => driver.elements(), null))) ?? [];
      const maskList = hostPerceptionMasks(p);
      let masks = passwordRectsFromElements(maskList, display, size.width, size.height);
      const controls = controlBoxes(elements, t);
      const lines = mapLines(p?.lines ?? [], t);
      let found: ScreenArea[] = [];
      if (icons) {
        const rich = lines.length >= 3 || controls.some((c) => c.scope === "window");
        found = await timed("icon_wait", () => icons(rich ? 70 : 500));
      }
      const visuals: HostMarkBox[] = withoutOverlayText(
        [
          ...lines.map((l) => ({ name: l.name, source: "ocr" as const, ...area(rect(l)) })),
          ...found.map((i) => ({ name: "icon", source: "icon" as const, ...area(t.grabToFrameExact(rect(i))) })),
        ],
        chip,
      );
      const visible = [...controls, ...unmaskedVisualBoxes(visuals, masks)];
      const text = readScreenText(visible);
      const front = p?.front || elements.find((e) => e.scope === "window")?.windowTitle || "";
      let perception: HostCapturePerception = {
        marks: mergeMarks(visible, undefined, size),
        rawElements: elements,
        maskElements: maskList,
        ...(p?.maskStatus ? { maskStatus: p.maskStatus } : {}),
        ...(text ? { screenText: text } : {}),
        ...(front ? { frontWindow: front } : {}),
        ...(p?.identity ? { identity: p.identity } : {}),
        sources: hostPerceptionSources(p, true),
        ocrLines: lines,
      };
      perception = await read(begun, perception, size, grabbed, got.native, chip);
      if (perception.maskElements !== maskList) {
        masks = passwordRectsFromElements(perception.maskElements, display, size.width, size.height);
      }
      const before = begun.target?.identity.title || got.title || "";
      let held = await confirm(begun, perception);
      if (!driver.frontIdentity && before) {
        held = !foregroundChanged(before, await soft(() => driver.frontWindow(), ""));
      }
      if (!held) perception = { marks: [], maskElements: null, ...(perception.sources ? { sources: perception.sources } : {}) };
      const uncertain = !held || masks.uncertain;
      const marks = uncertain ? [] : perception.marks;
      const encoded = uncertain ? null : encode(bitmap, size, masks, marks, begun.thumbnail);
      const withheld = !encoded;
      const frontWindow = perception.frontWindow ?? "";
      const shownText = withheld ? "" : (perception.screenText ?? "");
      const made = observationOf(display, begun.context, size, {
        front: frontWindow,
        marks,
        text: shownText,
        masked: !uncertain && masks.rects.length > 0,
        withheld,
        extra: withheld ? {} : hooks.fields(begun, perception, size, marks),
      });
      return adopt(begun, perception, {
        jpeg: encoded?.jpeg ?? Buffer.alloc(0),
        thumb: encoded?.thumb ?? Buffer.alloc(0),
        width: size.width,
        height: size.height,
        marks: withheld ? [] : marks,
        hash,
        ...made,
        ...(!withheld && perception.rawElements ? { rawElements: perception.rawElements } : {}),
        ...(shownText ? { screenText: shownText } : {}),
        ...(frontWindow ? { frontWindow } : {}),
      });
    } finally {
      got.release?.();
    }
  }

  // ----- semantic reads -----

  type Attempt = { shot: HostObservedShot } | { fallback: string };

  async function sensitive(target: Target): Promise<boolean> {
    const browser = request.browser;
    if (!browser?.inspectSensitive || !isChromium(target.native)) return false;
    const out = await browser.inspectSensitive(target.identity.title).catch(() => ({ sensitive: true }));
    return out.sensitive !== false;
  }

  async function stillHeld(target: Target, display: HostDisplay, context: HostObserveContext, gen: number, seen?: HostFrontIdentity) {
    if (seen?.token && seen.token !== target.native.token) return false;
    const after = await readTarget();
    return sameTarget(target, after) && after?.identity.title === target.identity.title &&
      gen === generation && sameContext(context, deps.context()) && liveDisplay(display);
  }

  async function semantic(display: HostDisplay, evidence: HostEvidenceNeed): Promise<Attempt> {
    const context = { ...deps.context() };
    const gen = generation;
    const size = hostFrameSize(display);
    const t = transformOf(display, size);
    if (!t) return { fallback: "geometry_invalid" };
    const target = await readTarget();
    if (!target || !target.identity.title.trim()) return { fallback: "identity_missing" };
    if (await sensitive(target)) return { fallback: "sensitive_page" };

    const p = await perceive();
    const maskList = hostPerceptionMasks(p);
    // Privacy must be positively established before anything is read without pixels.
    if (!p || !maskList || p.maskStatus === undefined) return { fallback: "privacy_uncertain" };
    if (p.identity?.token && p.identity.token !== target.native.token) return { fallback: "identity_changed" };
    const maskAt = meter().now();
    let masks = passwordRectsFromElements(maskList, display, size.width, size.height);
    meter().add("mask", meter().now() - maskAt);
    if (masks.uncertain) return { fallback: "privacy_uncertain" };

    const needsControls = evidence.purpose === "named_control" || evidence.purpose === "effect_check" ||
      evidence.required.includes("controls");
    const needsText = wantsText(evidence);
    const page = needsControls || needsText || evidence.region ? await readPage(target, p.elements, display) : null;
    if (page && !page.secrets) return { fallback: "privacy_uncertain" };
    const secrets = page?.secrets ?? [];
    if (secrets.length) {
      masks = passwordRectsFromElements([...maskList, ...secrets], display, size.width, size.height);
      if (masks.uncertain) return { fallback: "privacy_uncertain" };
    }
    const shown = secrets.length ? withoutPageSecrets(p.elements, secrets) : p.elements;

    const sources = hostPerceptionSources(p, false);
    const controls = controlBoxes(shown, t);
    if (needsControls) {
      if (sources.uia !== "complete") return { fallback: `uia_${sources.uia ?? "failed"}` };
      if (!p.elements.some((e) => e.scope === "window" && validRect(e) && t.physicalToFrame(e))) {
        return { fallback: "uia_empty" };
      }
    }

    let result: HostCaptureReading | undefined;
    let visuals: HostMarkBox[] = [];
    let pixelProof: HostBoundObservation["pixelProof"];
    let pane: HostScrollPane | undefined;
    if (evidence.purpose === "pane" && evidence.region) {
      if (evidence.region.kind !== "pane") return { fallback: "region_missing" };
      pane = (await findPane(evidence.region.id)) ?? undefined;
      if (!pane || !t.physicalToFrame(pane)) return { fallback: "region_missing" };
    } else if (evidence.region) return { fallback: "region_unsupported" };

    if (needsText || pane) {
      const found = await nativeText(target, display, t, p.elements, masks.rects.map(area), pane, page);
      Object.assign(sources, found.sources);
      if (found.input.uia && !needsControls) sources.uia = found.input.uia.status;
      else if (found.input.uia && found.input.uia.status !== "complete" && found.input.uia.status !== "empty") {
        sources.uia = found.input.uia.status;
      }
      if (reading.needsOcr(found.input)) {
        const where = displayRect(display);
        const got = await grab(where, display);
        try {
          const grabbed = { width: got.width, height: got.height };
          const g = transformOf(display, size, grabbed);
          if (!g) return { fallback: "geometry_invalid" };
          pixelProof = { rect: where, digest: fingerprint(resized(got, size), size, display, capturePixelDigest(got.pixels)) };
          const chip = overlaysOf(display, size, false);
          let lines: HostOcrLine[];
          let ocrStatus: HostSourceState;
          const scope = pane ? g.frameToGrab(g.physicalToFrameExact(pane)) : null;
          if (scope && got.native && driver.ocrRegion) {
            const out = await timed("ocr", () =>
              soft<{ lines: HostOcrLine[]; status: PerceptionStatus }>(() => driver.ocrRegion?.(scope), { lines: [], status: "failed" }));
            lines = out.lines;
            ocrStatus = status(out.status, "failed");
          } else {
            const read = await timed("ocr", () => soft<HostOcrLine[] | null>(() => driver.ocr(got.ocrPath), null));
            lines = read ?? [];
            ocrStatus = !read ? "failed" : read.length ? "complete" : "empty";
          }
          sources.ocr = ocrStatus;
          const mapped = unmaskedVisualBoxes(mapLines(lines, g), masks);
          let ocr = ocrCells(mapped, controls, chip);
          if (found.input.area) {
            const within = rect(found.input.area);
            ocr = ocr.filter((c) => centeredIn(rect(c), within));
          }
          visuals = ocr.map((c) => ({ name: c.text, source: "ocr" as const, ...area(rect(c)) }));
          result = await settleReading(
            { ...found.input, ocr: { cells: ocr, status: ocrStatus } },
            found,
            got.native ? rereader(g, masks, chip) : undefined,
          );
        } finally {
          got.release?.();
        }
      } else {
        result = await settleReading(found.input, found);
      }
      if (!result.blocks.length || !result.text) return { fallback: "text_missing" };
    }

    if (!(await stillHeld(target, display, context, gen, p.identity))) return { fallback: "identity_changed" };

    const titleOnly = !needsControls && !result;
    const scope = pane ? t.physicalToFrame(pane) : null;
    const boxes = [...controls.filter((c) => !scope || centeredIn(rect(c), scope)), ...visuals];
    const marks = titleOnly ? [] : mergeMarks(boxes, undefined, size);
    const front = target.identity.title;
    const made = observationOf(display, context, size, {
      front,
      marks,
      ...(result ? { text: result.text } : {}),
      masked: masks.rects.length > 0,
      withheld: false,
      extra: fields(target, display, size, shown, marks, result),
    });
    meter().mechanism(pixelProof ? "ocr" : result?.proof?.source === "dom" ? "cdp" : titleOnly ? "native" : "uia");
    const shot: HostObservedShot = {
      jpeg: Buffer.alloc(0),
      thumb: Buffer.alloc(0),
      width: size.width,
      height: size.height,
      marks,
      hash: "",
      ...made,
      pixels: "omitted",
      ...(titleOnly ? {} : { rawElements: shown }),
      ...(result ? { screenText: result.text, textCoverage: result.coverage } : {}),
      frontWindow: front,
      identity: target.identity,
      sources,
    };
    remember(shot, display, context, target, {
      masks: maskList,
      access: accessDigest(p.elements, maskList),
      ...(pixelProof ? { pixelProof } : {}),
      ...(result ? { reading: result } : {}),
    });
    if (titleOnly && current) {
      current.elements = p.elements;
      current.access = accessDigest(p.elements, maskList);
    }
    return { shot };
  }

  // ----- scoped capture -----

  function elementOfMark(mark: HostMark, elements: readonly HostElement[], t: HostTransform): HostElement | null {
    if (mark.source !== "uia") return null;
    const hits = elements.filter((e) => {
      if (e.role !== mark.role || cleanMarkLabel(e.name).slice(0, 80) !== mark.name) return false;
      const box = t.physicalToFrameExact(e);
      return Math.abs(box.x - mark.left) <= 2 && Math.abs(box.y - mark.top) <= 2 &&
        Math.abs(box.w - mark.w) <= 2 && Math.abs(box.h - mark.h) <= 2;
    });
    return hits.length === 1 ? (hits[0] ?? null) : null;
  }

  async function scoped(display: HostDisplay, hint: HostRegionHint, omit: boolean): Promise<Attempt> {
    const prior = current;
    const context = { ...deps.context() };
    const gen = generation;
    if (!prior?.target || prior.pixels === "withheld" || !sameContext(prior.context, context) ||
        !sameHostDisplay(prior.display, display)) {
      return { fallback: "region_stale" };
    }
    const size = hostFrameSize(display);
    const full = transformOf(display, size);
    if (!full) return { fallback: "geometry_invalid" };
    const target = await readTarget();
    if (!target || !sameTarget(prior.target, target)) return { fallback: "identity_changed" };

    let candidate: HostRegionCandidate | null = null;
    let pane: HostScrollPane | null = null;
    let control: HostElement | null = null;
    const ageMs = now() - prior.at;
    if (hint.kind === "pane") {
      pane = await findPane(hint.id);
      if (pane) candidate = { ...hint, rect: { x: pane.x, y: pane.y, w: pane.w, h: pane.h }, trusted: true, ageMs };
    } else {
      const id = parseHostRegionControlId(hint.id);
      const mark = id === null ? undefined : prior.marks.find((m) => m.id === id);
      control = mark ? elementOfMark(mark, prior.elements, full) : null;
      if (control && control.scope === "window" && !isPasswordLikeElement(control)) {
        candidate = { ...hint, rect: { x: control.x, y: control.y, w: control.w, h: control.h }, trusted: true, ageMs };
      }
    }
    const viewport = displayRect(display);
    const decision = decideHostRegion({ enabled: true, viewport, hint, candidate });
    if (decision.mode !== "region") return { fallback: decision.reason };
    const crop = decision.rect;

    if (driver.windowsAt) {
      const points = [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]]
        .map(([fx = 0, fy = 0]) => ({ x: crop.x + crop.w * fx, y: crop.y + crop.h * fy }));
      const hits = await soft<Array<HostPointWindow | null> | null>(() => driver.windowsAt?.(points), null);
      if (!hits || hits.some((h) => !h || h.self || h.disabled || (h.token !== target.native.token && h.sameOwner !== true))) {
        return { fallback: "region_occluded" };
      }
    }

    const probe = hostTransformForDisplay(display, { region: crop, frame: size });
    if (!probe) return { fallback: "region_invalid" };
    const placed = probe.cropInFrame();
    const x0 = Math.round(placed.x);
    const y0 = Math.round(placed.y);
    const out = {
      width: Math.max(1, Math.min(size.width, Math.round(placed.x + placed.w)) - x0),
      height: Math.max(1, Math.min(size.height, Math.round(placed.y + placed.h)) - y0),
    };
    const t = hostTransformForDisplay(display, { region: crop, frame: size, output: out });
    if (!t) return { fallback: "region_invalid" };

    let got: HostGrab;
    try {
      got = await grab(t.grabRect, display);
    } catch (error) {
      if (isHostDisconnectError(error)) throw error;
      return { fallback: "region_failed" };
    }
    try {
      if (!got.native || got.width !== crop.w || got.height !== crop.h) return { fallback: "region_failed" };
      const p = await perceive(got.ocrPath);
      const maskList = hostPerceptionMasks(p);
      if (!p || !maskList) return { fallback: "privacy_uncertain" };
      if (p.identity?.token && p.identity.token !== target.native.token) return { fallback: "identity_changed" };
      const sources = hostPerceptionSources(p, true);
      if (broken(sources.ocr) || sources.ocr === "truncated") return { fallback: "region_failed" };

      if (control) {
        const was = control;
        // Moved or resized bounds mean the layout or zoom changed.
        const same = p.elements.filter((e) => e.name === was.name && e.role === was.role &&
          Math.abs(e.x - was.x) <= 2 && Math.abs(e.y - was.y) <= 2 &&
          Math.abs(e.w - was.w) <= 2 && Math.abs(e.h - was.h) <= 2);
        if (same.length !== 1) return { fallback: "region_moved" };
      }

      const page = await readPage(target, p.elements, display);
      if (page && !page.secrets) return { fallback: "privacy_uncertain" };
      const hidden = page?.secrets ?? [];
      const allMasks = hidden.length ? [...maskList, ...hidden] : maskList;
      const shown = hidden.length ? withoutPageSecrets(p.elements, hidden) : p.elements;
      const masks = passwordRectsFromElements(allMasks, display, size.width, size.height);
      const secrets = allMasks.filter(isPasswordLikeElement);
      const cropMasks = masks.uncertain ? null : t.masksToCrop(secrets);
      if (!cropMasks) return { fallback: "privacy_uncertain" };

      const chip = overlaysOf(display, size, false);
      const elements = shown.filter((e) => validRect(e) && centeredIn(e, crop));
      const controls: HostMarkBox[] = elements.flatMap((e) => {
        const box = t.physicalToFrame(e);
        return box ? [{ name: e.name, source: "uia" as const, role: e.role, scope: e.scope, ...area(box) }] : [];
      });
      const lines = unmaskedVisualBoxes(mapLines(p.lines ?? [], t, false), masks);
      const ocr = ocrCells(lines, controls, chip);
      const visibleLines = (p.lines ?? []).filter((l) => {
        const box = validRect(l) ? t.grabToFrame(l) : null;
        return !box || !chip.some((o) => centeredIn(box, rect(o)));
      });

      let found: NativeText;
      const maskAreas = masks.rects.map(area);
      let nativeRects: Array<HostRect & { clipped?: boolean }> = [];
      if (pane) {
        found = await nativeText(target, display, t, p.elements, maskAreas, pane, page);
      } else if (wantsText(request.evidence)) {
        found = await nativeText(target, display, t, p.elements, maskAreas, undefined, page);
        const keep = (cells: readonly HostTextCell[]) => cells.filter((c) => {
          if (!touches(rect(c), placed)) return false;
          if (!inside(rect(c), placed, 2)) nativeRects.push({ ...rect(c), clipped: true });
          return centeredIn(rect(c), placed);
        });
        found = {
          ...found,
          input: {
            ...found.input,
            ...(found.input.dom ? { dom: { ...found.input.dom, cells: keep(found.input.dom.cells) } } : {}),
            ...(found.input.uia ? { uia: { ...found.input.uia, cells: keep(found.input.uia.cells) } } : {}),
          },
        };
      } else {
        const cheap = cheapCells(elements, t, ocr);
        found = { input: { masks: maskAreas, ...(cheap.length ? { uia: { cells: cheap, status: "complete" as const } } : {}) }, sources: {} };
      }
      nativeRects = [
        ...nativeRects,
        ...[...(found.input.dom?.cells ?? []), ...(found.input.uia?.cells ?? [])]
          .filter((c) => c.clipped)
          .map((c) => ({ ...rect(c), clipped: true })),
      ];
      const early = hostRegionEscalation({
        crop: { x: t.crop.x, y: t.crop.y, w: t.crop.w, h: t.crop.h },
        viewport: { x: 0, y: 0, w: viewport.w, h: viewport.h },
        lines: visibleLines.map((l) => ({ ...l, x: l.x + t.crop.x, y: l.y + t.crop.y })),
        controls: controls.length + (found.input.uia?.cells.length ?? 0) + (found.input.dom?.cells.length ?? 0),
      });
      if (early) return { fallback: early };
      if (nativeRects.length) return { fallback: "region_clipped" };

      const result = await settleReading(
        { ...found.input, ocr: { cells: ocr, status: sources.ocr ?? "complete" }, area: area(placed) },
        found,
        rereader(t, masks, chip),
      );
      if (result.conflicts) return { fallback: "region_conflict" };
      Object.assign(sources, found.sources);

      const visuals: HostMarkBox[] = ocr.map((c) => ({ name: c.text, source: "ocr" as const, ...area(rect(c)) }));
      const marks = mergeMarks([...controls, ...visuals], undefined, size);

      const maskAt = meter().now();
      const digest = capturePixelDigest(got.pixels);
      const piece = Buffer.from(resized(got, out));
      const redacted = applyCaptureRedaction(piece, out.width, out.height, cropMasks, maskHostPasswordRects);
      meter().add("mask", meter().now() - maskAt);
      if (!redacted.ok) return { fallback: "privacy_uncertain" };

      const live = deps.displays().find((d) => d.id === display.id);
      if (!live || !hostTransformValid(t, hostDisplayGeometry(live))) return { fallback: "geometry_changed" };
      if (!(await stillHeld(target, display, context, gen, p.identity))) return { fallback: "identity_changed" };

      let jpeg: Buffer = Buffer.alloc(0);
      let thumb: Buffer = Buffer.alloc(0);
      if (!omit) {
        const thumbnail = !(deferEnabled(env) && request.evidence) || deps.preview?.() === true;
        const key = JSON.stringify([cacheKey(display, target, crop), digest, captureMaskDigest(cropMasks), marks, thumbnail]);
        if (regionCache?.key === key) {
          ({ jpeg, thumb } = regionCache);
          meter().cache("encoded");
        } else {
          // The masked crop sits at its place in an otherwise blank full frame.
          const canvas = Buffer.alloc(size.width * size.height * 4, 0);
          for (let i = 3; i < canvas.length; i += 4) canvas[i] = 255;
          for (let y = 0; y < out.height; y += 1) {
            piece.copy(canvas, ((y0 + y) * size.width + x0) * 4, y * out.width * 4, (y + 1) * out.width * 4);
          }
          const encoded = encode(canvas, size, { rects: [], uncertain: false }, marks, thumbnail);
          if (!encoded) return { fallback: "privacy_uncertain" };
          ({ jpeg, thumb } = encoded);
          regionCache = { key, jpeg, thumb };
        }
        meter().bytes(jpeg.length);
      }

      const scopedReading: HostCaptureReading = {
        ...result,
        coverage: "partially_read",
        detail: ["region", result.detail].filter(Boolean).join(","),
      };
      const front = target.identity.title;
      const extra = fields(target, display, size, elements, marks, scopedReading);
      const made = observationOf(display, context, size, {
        front,
        marks,
        text: result.text,
        masked: cropMasks.length > 0,
        withheld: false,
        extra: { ...extra, ...(result.blocks.length ? { blocks: result.blocks } : {}) },
      });
      meter().mechanism("ocr");
      meter().reason("region");
      const shot: HostObservedShot = {
        jpeg,
        thumb,
        width: size.width,
        height: size.height,
        marks,
        hash: omit ? "" : digest.slice(0, 16),
        ...made,
        pixels: omit ? "omitted" : "present",
        rawElements: shown,
        ...(result.text ? { screenText: result.text } : {}),
        frontWindow: front,
        identity: target.identity,
        sources,
        cropped: true,
        textCoverage: "partially_read",
      };
      remember(shot, display, context, target, {
        masks: maskList,
        access: accessDigest(p.elements, maskList),
        pixelProof: { rect: t.grabRect, digest: digest.slice(0, 16) },
        reading: scopedReading,
      });
      return { shot };
    } finally {
      got.release?.();
    }
  }

  /** A target that moved mid-capture, or a late document token, gets one fresh capture. */
  async function settledCapture(display: HostDisplay): Promise<HostObservedShot> {
    const context = { ...deps.context() };
    const gen = generation;
    drifted = false;
    const shot = await fullCapture(display);
    if (!drifted || shot.pixels !== "withheld" || gen !== generation || !sameContext(context, deps.context())) return shot;
    return fullCapture(display);
  }

  async function observe(display: HostDisplay): Promise<HostObservedShot> {
    const evidence = request.evidence;
    if (!evidence || request.forceFull || evidence.revalidate) return settledCapture(display);
    const omit = deferEnabled(env) && evidence.attachment === false &&
      !evidence.required.includes("pixels") && evidence.purpose !== "visual";
    let attempt: Attempt | null = null;
    if (omit) {
      attempt = await semantic(display, evidence);
      if ("fallback" in attempt && attempt.fallback === "text_missing" && evidence.region && regionEnabled(env)) {
        attempt = await scoped(display, evidence.region, true);
      }
    } else if (evidence.region && regionEnabled(env)) {
      attempt = await scoped(display, evidence.region, false);
    }
    if (!attempt) return settledCapture(display);
    if ("shot" in attempt) return attempt.shot;
    const shot = await settledCapture(display);
    if (shot.pixels !== "withheld") meter().reason(attempt.fallback);
    return shot;
  }

  // ----- binding -----

  const PROBE: HostStep[] = [{ action: "key" } as HostStep];

  function mismatch(was: HostBoundObservation, target: Target | null, document = true): string | null {
    const context = deps.context();
    return hostInputMismatch({
      steps: PROBE,
      runId: context.runId,
      observationId: was.observationId,
      taskRevision: context.revision,
      observedRevision: was.context.revision,
      observation: was.observation,
      frame: was.frame,
      displays: deps.displays(),
      epoch: context.epoch,
      observedEpoch: was.context.epoch,
      ...(was.target
        ? {
            windowToken: target?.identity.token ?? "",
            frontWindow: target?.identity.title ?? "",
            ...(document
              ? { documentToken: target?.identity.document ?? "", observedDocumentToken: was.target.identity.document ?? "" }
              : {}),
          }
        : {}),
    });
  }

  function bindTarget(): void {
    bound = current;
    boundIssued = false;
    if (bound?.target?.cdp) request.browser?.bindDocument?.(bound.target.cdp);
  }

  /** After our own input the document may legitimately change. */
  function noteInput(): void {
    if (!boundIssued && bound?.target?.cdp) request.browser?.bindDocument?.(null);
    boundIssued = true;
  }

  async function checkTarget(): Promise<string | null> {
    const was = bound;
    if (!was || !current) return "No usable observation for this run.";
    const early = mismatch(was, was.target);
    if (early) return early;
    if (!was.target) return null;
    const target = await readTarget();
    if (!current || bound !== was) return "No usable observation for this run.";
    return mismatch(was, target, !boundIssued);
  }

  function invalidate(): void {
    generation += 1;
    current = null;
    regionCache = null;
  }

  async function revalidate(id: string, displayIndex?: number): Promise<{ fresh: boolean; reason: string }> {
    const stale = (reason: string) => {
      meter().reason(reason);
      return { fresh: false, reason };
    };
    const was = current;
    const gen = generation;
    if (!was || was.observationId !== id) return stale("revalidate_unknown");
    if (!was.target || was.pixels === "withheld" || was.access === null) return stale("revalidate_unprovable");
    const context = deps.context();
    if (!sameContext(was.context, context)) return stale("revalidate_context");
    const display = displayIndex === undefined
      ? deps.displays().find((d) => d.id === was.display.id)
      : displayFor(deps.displays(), displayIndex);
    if (!sameHostDisplay(was.display, display)) return stale("revalidate_display");
    const evidence = request.evidence;
    if (was.pixels === "omitted" && evidence && (evidence.attachment || evidence.required.includes("pixels"))) {
      return stale("revalidate_pixels");
    }
    if (!sameTarget(was.target, await readTarget())) return stale("revalidate_identity");
    const p = await perceive();
    const masks = hostPerceptionMasks(p);
    if (!p || !masks) return stale("revalidate_privacy");
    if (accessDigest(p.elements, masks) !== was.access) return stale("revalidate_changed");
    if (was.textProof && !(await proofHolds(was.textProof, was.target))) return stale("revalidate_changed");
    if (was.pixelProof) {
      let got: HostGrab;
      try {
        got = await grab(was.pixelProof.rect, was.display);
      } catch (error) {
        if (isHostDisconnectError(error)) throw error;
        return stale("revalidate_unprovable");
      }
      try {
        const size = { width: was.frame.imageWidth, height: was.frame.imageHeight };
        const exact = capturePixelDigest(got.pixels);
        const digest = was.cropped ? exact.slice(0, 16) : fingerprint(resized(got, size), size, was.display, exact);
        if (digest !== was.pixelProof.digest) return stale("revalidate_changed");
      } finally {
        got.release?.();
      }
    }
    if (!(await stillHeld(was.target, was.display, context, gen, p.identity)) || current !== was) {
      return stale("revalidate_identity");
    }
    meter().mechanism("cache");
    return { fresh: true, reason: "revalidated" };
  }

  async function continueText(given: string): Promise<HostTextContinuation> {
    const gone = { ok: false as const, error: "That text continuation is no longer valid. Take a fresh screenshot." };
    const was = current;
    const result = was?.reading;
    const page = was?.page;
    if (!was || !result || !page) return gone;
    const numeric = /^(?:text[:-])?(\d{1,6})(?::(\d{1,8}))?$/.exec(given);
    const matches = given === page.token ||
      (!!numeric && !!page.at && Number(numeric[1]) === page.at.block && Number(numeric[2] ?? 0) === (page.at.offset ?? 0));
    if (!matches) return gone;
    if (!sameContext(was.context, deps.context()) || !liveDisplay(was.display)) return gone;
    if (was.target && !sameTarget(was.target, await readTarget())) {
      return { ok: false, error: "That text belongs to a different window or document. Take a fresh screenshot." };
    }
    if (current !== was) return gone;
    let next: (ScreenTextPage & { token?: string }) | null;
    if (page.token.startsWith("text:") && page.at) {
      const blocks = result.blocks.map((b) => ({ ...b, source: "ocr" as const }));
      const out = readScreenTextPage(blocks, SCREEN_TEXT_LIMIT - MARKER_ROOM, page.at, { blocks: true });
      next = out.continuation ? { ...out, token: legacyToken(out.continuation) } : out;
    } else next = reading.next(result.blocks, page.token);
    if (!next) return gone;
    const following = next.token && next.continuation ? { token: next.token, at: next.continuation } : undefined;
    const text = withMarker(next.text, following?.at);
    const { continuation: _old, ...coverage } = was.observation.coverage;
    const observation: HostObservationRecord = {
      ...was.observation,
      coverage: { ...coverage, ...(following ? { continuation: following.token } : {}) },
      redactedBlocks: was.observation.redactedBlocks.map((b) =>
        b.id === "screen-text" ? { ...b, text: text.slice(0, SCREEN_TEXT_LIMIT) } : b),
    };
    was.observation = observation;
    if (following) was.page = following;
    else delete was.page;
    meter().mechanism("cache");
    return { ok: true, text, continuation: following?.token ?? null, observation };
  }

  return {
    hooks,
    begin(next: HostObserveRequest): void {
      request = next;
      bound = null;
      boundIssued = false;
      const left = next.evidence?.remainingMs;
      if (left !== undefined && driver.setReadBudget) {
        driver.setReadBudget(left);
        budgeted = true;
      }
    },
    end(): void {
      if (budgeted) driver.setReadBudget?.(null);
      budgeted = false;
      request = idle;
      bound = null;
      boundIssued = false;
    },
    observe,
    revalidate,
    continueText,
    bindTarget,
    noteInput,
    checkTarget,
    invalidate,
    current: () => current,
    /** Combined identity, in the same form captures report. */
    async identity(): Promise<HostFrontIdentity> {
      const native = driver.frontIdentity ? await driver.frontIdentity() : { title: await driver.frontWindow(), token: "" };
      return (await combine(native))?.identity ?? { title: native.title, token: "" };
    },
  };
}

export type HostObserver = ReturnType<typeof createHostObserver>;
