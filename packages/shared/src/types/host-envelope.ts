/** Optional runner ↔ desktop metadata. Older peers omit all of it and keep full inspection. */

export const HOST_EVIDENCE_PURPOSES = [
  "title",
  "visible_text",
  "named_control",
  "pane",
  "effect_check",
  "visual",
] as const;
export type HostEvidencePurpose = (typeof HOST_EVIDENCE_PURPOSES)[number];

export const HOST_EVIDENCE_KINDS = ["controls", "text", "pixels", "draft", "table"] as const;
export type HostEvidenceKind = (typeof HOST_EVIDENCE_KINDS)[number];

/** Advertised by the desktop on `HostControlStateFrame.capabilities`. */
export const HOST_CAPABILITIES = ["evidence_v1", "semantic_read", "revalidate", "telemetry_v1", "region_capture"] as const;
export type HostCapability = (typeof HOST_CAPABILITIES)[number];

/** Runner-derived metadata on the request frame. Never read from model tool arguments. */
export interface HostEvidenceRequest {
  purpose: HostEvidencePurpose;
  required: HostEvidenceKind[];
  /** False lets the desktop deliberately omit the image. */
  attachment: boolean;
  /** Remaining duration at send time. Durations only, never a wall-clock deadline. */
  remainingMs?: number;
  /** Crop hint. Only a current control or pane ID is accepted. */
  region?: { kind: "control" | "pane"; id: string };
  /** Ask the desktop to revalidate this earlier observation instead of recapturing. */
  revalidate?: string;
}

export const HOST_DESKTOP_STAGES = [
  "grab",
  "transfer",
  "uia",
  "ocr",
  "icon_wait",
  "mask",
  "encode",
  "preflight",
  "input",
  "settle",
  "post_read",
  "enrich",
] as const;
export type HostDesktopStage = (typeof HOST_DESKTOP_STAGES)[number];

export const HOST_MECHANISMS = [
  "none",
  "native",
  "cdp",
  "uia",
  "pointer",
  "keyboard",
  "wheel",
  "ocr",
  "cache",
  "shell",
] as const;
export type HostMechanism = (typeof HOST_MECHANISMS)[number];

export const HOST_ATTEMPT_OUTCOMES = ["issued", "unsupported", "blocked", "unknown"] as const;
export type HostAttemptOutcome = (typeof HOST_ATTEMPT_OUTCOMES)[number];

export const HOST_CACHE_LAYERS = ["none", "perception", "visual", "elements", "encoded"] as const;
export type HostCacheLayer = (typeof HOST_CACHE_LAYERS)[number];

/** `result.telemetry`. Durations are measured on the desktop's monotonic clock. */
export interface HostDesktopTelemetry {
  version: 2;
  /** Elapsed wall time for the whole desktop request. */
  totalMs: number;
  /** Nested or overlapping diagnostic spans. Never sum these. Absent means unknown. */
  stages: Partial<Record<HostDesktopStage, number>>;
  mechanism?: HostMechanism;
  attempts?: { mechanism: HostMechanism; outcome: HostAttemptOutcome }[];
  cache?: HostCacheLayer;
  bytes?: number;
  /** Short machine code such as `target_ambiguous`. */
  reason?: string;
}

export const HOST_EFFECT_KINDS = [
  "scroll",
  "navigation",
  "toggle",
  "edit",
  "submit",
  "launch",
  "focus",
  "drag",
  "open_row",
  "control",
  "read",
] as const;
export type HostEffectKind = (typeof HOST_EFFECT_KINDS)[number];

/** `result.effect`. */
export interface HostEffectEvidence {
  kind: HostEffectKind;
  status: "verified" | "none" | "unexpected" | "unknown";
  /** Machine code naming the proof, such as `pane_offset`. */
  proof?: string;
  /** True only when every required source was complete. */
  complete: boolean;
}

export const HOST_SOURCE_STATUSES = [
  "complete",
  "empty",
  "truncated",
  "timeout",
  "unavailable",
  "failed",
  "skipped",
] as const;
export type HostSourceStatus = (typeof HOST_SOURCE_STATUSES)[number];

/** `result.sources`. */
export interface HostSourceStatuses {
  uia?: HostSourceStatus;
  ocr?: HostSourceStatus;
  dom?: HostSourceStatus;
  mask?: HostSourceStatus;
}

/** `result.identity`. Opaque, desktop-local tokens. */
export interface HostTargetIdentity {
  window: string;
  document?: string;
  epoch: number;
}

/** `result.revalidated`. */
export interface HostRevalidation {
  observationId: string;
  fresh: boolean;
}

const CODE = /^[a-z0-9_.:-]{1,64}$/;

function row(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function oneOf<T extends string>(list: readonly T[], value: unknown): T | undefined {
  return typeof value === "string" && (list as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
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

export function parseHostCapabilities(value: unknown): HostCapability[] {
  if (!Array.isArray(value)) return [];
  return HOST_CAPABILITIES.filter((item) => value.includes(item));
}

export function parseHostEvidenceRequest(value: unknown): HostEvidenceRequest | null {
  const raw = row(value);
  const purpose = oneOf(HOST_EVIDENCE_PURPOSES, raw?.purpose);
  if (!raw || !purpose || typeof raw.attachment !== "boolean" || !Array.isArray(raw.required)) {
    return null;
  }
  const required: HostEvidenceKind[] = [];
  for (const item of raw.required) {
    const kind = oneOf(HOST_EVIDENCE_KINDS, item);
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

export function parseHostTelemetry(value: unknown): HostDesktopTelemetry | null {
  const raw = row(value);
  const totalMs = amount(raw?.totalMs);
  if (!raw || raw.version !== 2 || totalMs === undefined) return null;
  const stages: HostDesktopTelemetry["stages"] = {};
  const rawStages = row(raw.stages) ?? {};
  for (const stage of HOST_DESKTOP_STAGES) {
    const ms = amount(rawStages[stage]);
    if (ms !== undefined) stages[stage] = ms;
  }
  const attempts: NonNullable<HostDesktopTelemetry["attempts"]> = [];
  if (Array.isArray(raw.attempts)) {
    for (const item of raw.attempts.slice(0, 12)) {
      const attempt = row(item);
      const mechanism = oneOf(HOST_MECHANISMS, attempt?.mechanism);
      const outcome = oneOf(HOST_ATTEMPT_OUTCOMES, attempt?.outcome);
      if (mechanism && outcome) attempts.push({ mechanism, outcome });
    }
  }
  const mechanism = oneOf(HOST_MECHANISMS, raw.mechanism);
  const cache = oneOf(HOST_CACHE_LAYERS, raw.cache);
  const bytes = amount(raw.bytes);
  const reason = code(raw.reason);
  return {
    version: 2,
    totalMs,
    stages,
    ...(mechanism ? { mechanism } : {}),
    ...(attempts.length ? { attempts } : {}),
    ...(cache ? { cache } : {}),
    ...(bytes !== undefined ? { bytes } : {}),
    ...(reason ? { reason } : {}),
  };
}

export function parseHostEffect(value: unknown): HostEffectEvidence | null {
  const raw = row(value);
  const kind = oneOf(HOST_EFFECT_KINDS, raw?.kind);
  const status = oneOf(["verified", "none", "unexpected", "unknown"] as const, raw?.status);
  if (!raw || !kind || !status) return null;
  const proof = code(raw.proof);
  return { kind, status, ...(proof ? { proof } : {}), complete: raw.complete === true };
}

export function parseHostSources(value: unknown): HostSourceStatuses | null {
  const raw = row(value);
  if (!raw) return null;
  const out: HostSourceStatuses = {};
  for (const key of ["uia", "ocr", "dom", "mask"] as const) {
    if (raw[key] === undefined) continue;
    out[key] = oneOf(HOST_SOURCE_STATUSES, raw[key]) ?? "failed";
  }
  return out;
}

export function parseHostIdentity(value: unknown): HostTargetIdentity | null {
  const raw = row(value);
  const window = token(raw?.window);
  const epoch = raw?.epoch;
  if (!raw || !window || typeof epoch !== "number" || !Number.isSafeInteger(epoch) || epoch < 0) {
    return null;
  }
  const document = token(raw.document);
  return { window, ...(document ? { document } : {}), epoch };
}

export function parseHostRevalidation(value: unknown): HostRevalidation | null {
  const raw = row(value);
  const observationId = token(raw?.observationId);
  if (!raw || !observationId) return null;
  return { observationId, fresh: raw.fresh === true };
}
