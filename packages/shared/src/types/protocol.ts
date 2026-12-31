/** TRD §3.2 + ARCHITECTURE.md §9 WebSocket gateway frames. */

import type { ActionResult, Decision, Observation } from "./decision-api.ts";
import type { TaskDestinationKind } from "./execution.ts";
import {
  HOST_DESKTOP_STAGES,
  type HostCapability,
  type HostDesktopStage,
  type HostDesktopTelemetry,
  type HostEffectEvidence,
  type HostEvidenceRequest,
  type HostSourceStatuses,
  parseHostEffect,
  parseHostSources,
  parseHostTelemetry,
} from "./host-envelope.ts";
import type { Attachment, TokenUsage } from "./turn.ts";

export type ApprovalDecision = "allow_once" | "deny" | "always_allow";

/** Optional Decision API binding on HostComputer frames. Older peers omit these. */
export interface HostComputerDecisionFields {
  protocolVersion?: number;
  observationId?: string;
  taskRevision?: number;
}

/** Client → Server */

export interface SendPromptFrame {
  type: "sendPrompt";
  agentId: string;
  prompt: string;
  attachments: Attachment[];
  nonce: string;
  routingOptions?: {
    machineId?: string;
    priority?: boolean;
    /** "host" is this PC. "vm" is the cloud browser. "chat" sends no computer input. */
    surface?: "host" | "vm" | "chat";
    /** Explicit Decision API destination. Omit for legacy auto-routing. */
    destination?: TaskDestinationKind;
    /** Versioned placement. Older workers must not ignore this field. */
    placement?: {
      version: 1;
      placement: "chat" | "local_vm" | "cloud_vm" | "on_my_pc" | "auto";
      deviceId?: string;
      handoffPolicy?: "manual" | "unattended";
    };
    /** One-turn Preview. Reads are allowed. Input, launch, and commands are refused. */
    preview?: boolean;
  };
}

export interface InterruptFrame {
  type: "interrupt";
  agentId: string;
  runId: string;
}

export interface PauseFrame {
  type: "pause";
  agentId: string;
  runId: string;
}

export interface ResumeFrame {
  type: "resume";
  agentId: string;
  runId: string;
}

export interface ApproveFrame {
  type: "approve";
  agentId: string;
  runId: string;
  actionId: string;
  decision: ApprovalDecision;
}

export interface ReturnToBotFrame {
  type: "returnToBot";
  agentId: string;
  runId: string;
}

export interface LocalExecResultFrame {
  type: "localExecResult";
  runId: string;
  actionId: string;
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface HostComputerResultFrame extends HostComputerDecisionFields {
  type: "hostComputerResult";
  runId: string;
  actionId: string;
  ok: boolean;
  result: unknown;
  observation?: Observation;
  actionResult?: ActionResult;
}

export interface HostControlStateFrame {
  type: "hostControlState";
  enabled: boolean;
  masterBotId: string | null;
  machineId: string;
  mouseSpeed?: "instant" | "fast" | "visible";
  helper?: "off" | "starting" | "running" | "failed" | "unknown";
  helperError?: string;
  updatedAt?: number;
  executionMode?: "sandbox" | "protected_pc";
  /** Decision API version this desktop supports. */
  protocolVersion?: number;
  /** Optional evidence and telemetry features this desktop supports. */
  capabilities?: HostCapability[];
}

export interface HostControlAckFrame {
  type: "hostControlAck";
  ok: boolean;
  detail?: string;
}

export interface HostComputerProgressFrame extends HostComputerDecisionFields {
  type: "hostComputerProgress";
  agentId: string;
  runId: string;
  actionId: string;
  label: string;
  thumbnail?: string;
}

export interface RtcIceCandidateInit {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
}

export interface RtcOfferFrame {
  type: "rtcOffer";
  agentId: string;
  sessionId: string;
  sdp: string;
}

export interface RtcIceFrame {
  type: "rtcIce";
  agentId: string;
  sessionId: string;
  candidate: RtcIceCandidateInit | null;
}

export interface VoiceUtteranceFrame {
  type: "voiceUtterance";
  agentId: string;
  runId?: string;
  utteranceId: string;
  transcript?: string;
  audioBase64?: string;
  mimeType?: string;
  durationMs?: number;
}

export type ClientFrame =
  | SendPromptFrame
  | InterruptFrame
  | PauseFrame
  | ResumeFrame
  | ApproveFrame
  | ReturnToBotFrame
  | LocalExecResultFrame
  | HostComputerResultFrame
  | HostControlStateFrame
  | HostComputerProgressFrame
  | SensitiveGatePausedFrame
  | HumanTakeoverRequiredFrame
  | RtcOfferFrame
  | RtcIceFrame
  | VoiceUtteranceFrame;

/** Server → Client */

export interface AcceptedFrame {
  type: "accepted";
  echoId: string;
  nonce: string;
}

export interface TokenFrame {
  type: "token";
  agentId: string;
  runId: string;
  delta: string;
}

export interface ActivityFrame {
  type: "activity";
  agentId: string;
  runId: string;
  step: number;
  stepBudget: number;
  label: string;
  plan?: string;
  /** Live checklist. Completed rows stay visible as the agent finishes steps. */
  checklist?: Array<{ title: string; state: "pending" | "running" | "completed" | "failed" }>;
  /** Small JPEG, base64, only when it is already under the UI budget. */
  thumbnail?: string;
  /** Milliseconds from the start of this model call to the first streamed token. */
  timeToFirstTokenMs?: number;
  /** Output tokens per second since the first streamed token of this model call. */
  tokensPerSecond?: number;
}

export interface ToolStartFrame {
  type: "toolStart";
  agentId: string;
  runId: string;
  toolName: string;
  params: Record<string, unknown>;
}

export interface ToolEndFrame {
  type: "toolEnd";
  agentId: string;
  runId: string;
  toolName: string;
  result: unknown;
}

export interface ApprovalRequiredFrame {
  type: "approvalRequired";
  agentId: string;
  runId: string;
  actionId: string;
  actionDescription: string;
}

export interface NeedsApprovalFrame {
  type: "needsApproval";
  agentId: string;
  runId: string;
  actionId: string;
  actionDescription: string;
  permissionLevel: number;
}

export interface MessageFrame {
  type: "message";
  agentId: string;
  runId: string;
  content: string;
  endTurn: boolean;
}

/**
 * 1 (or absent): legacy inclusive `exec_ms`, which already contains capture and UIA.
 * 2: `wallMs` is the cost; every other duration is a diagnostic span.
 */
export const RUN_TIMING_VERSION = 2 as const;
export type RunTimingVersion = 1 | 2;

export const RUN_TIMING_SOURCES = ["measured", "legacy", "synthetic"] as const;
export type RunTimingSource = (typeof RUN_TIMING_SOURCES)[number];

export const RUN_TURN_STAGES = [
  "queue",
  "setup",
  "intent",
  "observation",
  "local",
  "fast",
  "planning",
  "approval",
  "human_wait",
  "dispatch",
  "receipt",
  "verify",
  "finish_probe",
  "report",
] as const;
export type RunTurnStage = (typeof RUN_TURN_STAGES)[number];

export const RUN_TIMING_OUTCOMES = [
  "ok",
  "failed",
  "timeout",
  "cancelled",
  "rejected",
  "skipped",
] as const;
export type RunTimingOutcome = (typeof RUN_TIMING_OUTCOMES)[number];

/** One provider tried inside a model call by the fallback chain. */
export interface RunProviderAttempt {
  sessionId: string;
  providerId?: string;
  model?: string;
  outcome: RunTimingOutcome;
  /** Until the first event or the failure. */
  latencyMs: number;
  reason?: string;
}

/** One model call. Identity is the session that actually answered or was last tried. */
export interface RunModelTiming {
  streaming: boolean;
  /** Total elapsed time of the call. */
  inferenceMs: number;
  /** First streamed output. Never present for nonstreaming calls. */
  ttftMs?: number;
  /** First usable response. Never present for nonstreaming calls. */
  firstUsableMs?: number;
  providerId?: string;
  model?: string;
  sessionId?: string;
  attemptedSessionIds?: string[];
  attempts?: RunProviderAttempt[];
  role?: string;
  requestedProviderId?: string;
  requestedModel?: string;
  resolvedProviderId?: string;
  resolvedModel?: string;
  settingsSource?: string;
  fallbackReason?: string;
}

export interface RunStepModel extends RunModelTiming {
  stage: RunTurnStage;
  outcome: RunTimingOutcome;
  reason?: string;
}

/** A diagnostic interval on the host's monotonic clock. Spans may nest or overlap. */
export interface RunTimingSpan {
  seq: number;
  stage: RunTurnStage;
  /** Offset from the start of the turn. */
  startMs: number;
  durationMs: number;
  outcome: RunTimingOutcome;
  parent?: number;
  stepIndex?: number;
  /** `seq` of the step this span belongs to. */
  toolSeq?: number;
  reason?: string;
  roundTripMs?: number;
  desktopMs?: number;
  model?: RunModelTiming;
}

export interface RunTurnTiming {
  /** Elapsed wall time from dequeue to finish. The only latency-gate value. */
  wallMs: number;
  outcome?: RunTimingOutcome;
  reason?: string;
  /** Time spent queued before the turn started. Not part of `wallMs`. */
  queueMs?: number;
  /** Union of recorded spans. */
  coveredMs?: number;
  approvalMs?: number;
  humanWaitMs?: number;
  /** `wallMs` minus approval and human waits. */
  activeMs?: number;
  modelCalls: number;
  /** Union of model-call spans, including failed attempts. */
  inferenceMs?: number;
  /** From turn start to the first usable model response. */
  firstUsableMs?: number;
  sessions?: string[];
  spans: RunTimingSpan[];
  droppedSpans?: number;
}

/** Optional v2 measurements. An absent value is unknown; zero is a real sample. */
export interface RunStepMeasurement {
  timingVersion?: RunTimingVersion;
  timingSource?: RunTimingSource;
  /** 1-based position in the run. */
  seq?: number;
  /** Runner loop index. */
  stepIndex?: number;
  kind?: "tool" | "finish_probe";
  /** Host action name. */
  action?: string;
  outcome?: RunTimingOutcome;
  reason?: string;
  startMs?: number;
  /** Elapsed wall time of the tool body on the host clock. */
  wallMs?: number;
  /** Request round trip measured at the host. */
  roundTripMs?: number;
  /** Elapsed time measured on the desktop's own clock. */
  desktopMs?: number;
  approvalMs?: number;
  turnStages?: Partial<Record<RunTurnStage, number>>;
  modelCalls?: number;
  inferenceMs?: number;
  /** Of the attempt that produced this step. */
  firstUsableMs?: number;
  models?: RunStepModel[];
  desktop?: HostDesktopTelemetry;
  effect?: HostEffectEvidence;
  sources?: HostSourceStatuses;
}

/** One tool invocation inside a turn, with browser boot called out separately. */
export interface RunStepTiming extends RunStepMeasurement {
  tool: string;
  /** Tool body only. Browser connect time is `browserEnsureMs`, not included here. */
  durationMs: number;
  /** ensureBrowser time charged to this step. Null when the browser was already up. */
  browserEnsureMs: number | null;
  capture_ms?: number;
  uia_ms?: number;
  ttft_ms?: number;
  exec_ms?: number;
  grounding_tier?: 1 | 2 | 3 | 4;
  cache_hit?: boolean;
  grounding?: "native" | "cdp" | "uia" | "ocr" | "vision" | "cache" | "human";
}

export interface StageLatencySummary {
  median: number | null;
  p95: number | null;
  count: number;
}

export interface RunStageLatencySummary {
  capture_ms: StageLatencySummary;
  uia_ms: StageLatencySummary;
  ttft_ms: StageLatencySummary;
  exec_ms: StageLatencySummary;
  timingVersion?: 2;
  wall_ms?: StageLatencySummary;
  round_trip_ms?: StageLatencySummary;
  desktop_ms?: StageLatencySummary;
  inference_ms?: StageLatencySummary;
  first_usable_ms?: StageLatencySummary;
  /** Only stages with samples appear. */
  turn?: Partial<Record<RunTurnStage, StageLatencySummary>>;
  desktop?: Partial<Record<HostDesktopStage, StageLatencySummary>>;
  outcomes?: Partial<Record<RunTimingOutcome, number>>;
  excluded?: { legacy: number; synthetic: number };
}

/** Server-side turn clock. Attached to settled and error frames. */
export interface RunTimings {
  totalMs: number;
  timeToFirstTokenMs: number | null;
  modelCallCount: number;
  /** First cold ensureBrowser of the turn, including VM wake. Null if no browser started. */
  browserColdStartMs: number | null;
  /** Cumulative prompt tokens served from provider prefix cache across turn steps. */
  cachedPromptTokens?: number;
  /** Cumulative prompt tokens written into provider prefix cache across turn steps. */
  cacheWritePromptTokens?: number;
  steps: RunStepTiming[];
  stages?: RunStageLatencySummary;
  timingVersion?: RunTimingVersion;
  timingSource?: RunTimingSource;
  runId?: string;
  /** Wall-clock label for display. Never used to compute durations. */
  startedAt?: string;
  turn?: RunTurnTiming;
  partial?: boolean;
  droppedSteps?: number;
}

export interface SettledFrame {
  type: "settled";
  agentId: string;
  runId: string;
  usage: TokenUsage;
  timings?: RunTimings;
}

export interface ErrorFrame {
  type: "error";
  agentId: string;
  runId: string;
  code: string;
  message: string;
  timings?: RunTimings;
}

export interface SecureHandoffFrame {
  type: "secureHandoff";
  agentId: string;
  runId: string;
  reason: string;
}

export interface SensitiveGatePausedFrame {
  type: "sensitive_gate_paused";
  agentId: string;
  runId: string;
  reason: "password" | "2fa" | "payment" | "destructive";
  detail?: string;
}

export interface HumanTakeoverRequiredFrame {
  type: "human_takeover_required";
  agentId: string;
  runId: string;
  reason: "password" | "2fa" | "payment" | "destructive";
  detail?: string;
}

export interface LocalExecRequestFrame {
  type: "localExecRequest";
  agentId: string;
  runId: string;
  actionId: string;
  command: string;
  cwd?: string;
}

export interface HostComputerRequestFrame extends HostComputerDecisionFields {
  type: "hostComputerRequest";
  agentId: string;
  runId: string;
  actionId: string;
  machineId: string;
  args: Record<string, unknown>;
  approved?: boolean;
  approvedCategory?: string;
  /** Runner-derived digest of the action the user approved. */
  approvalDigest?: string;
  decision?: Decision;
  /** Runner-derived evidence needs, kept outside model-controlled `args`. */
  evidence?: HostEvidenceRequest;
  /** Runner-derived: run this command in the background without taking over the screen. */
  background?: { timeoutMs: number; cwd?: string; language?: "python" | "node" };
  /** Runner-derived: always-allow is on, so only ticked categories and narrow guards ask. */
  autoAllow?: boolean;
  /** Runner-derived: the user already approved this exact action. */
  preApproved?: boolean;
  /** Runner-derived one-turn Preview. The desktop refuses mutating actions. */
  preview?: boolean;
}

export interface RtcAnswerFrame {
  type: "rtcAnswer";
  agentId: string;
  sessionId: string;
  ok: boolean;
  sdp?: string;
  fallback?: "rfb";
  reason?: string;
}

export interface VoiceSteerAckFrame {
  type: "voiceSteerAck";
  agentId: string;
  runId?: string;
  utteranceId: string;
  applied: "steered" | "prompted" | "ignored";
  transcript?: string;
}

export type ServerFrame =
  | AcceptedFrame
  | TokenFrame
  | ActivityFrame
  | ToolStartFrame
  | ToolEndFrame
  | ApprovalRequiredFrame
  | NeedsApprovalFrame
  | MessageFrame
  | SettledFrame
  | ErrorFrame
  | SecureHandoffFrame
  | SensitiveGatePausedFrame
  | HumanTakeoverRequiredFrame
  | LocalExecRequestFrame
  | HostComputerRequestFrame
  | HostControlAckFrame
  | RtcAnswerFrame
  | RtcIceFrame
  | VoiceSteerAckFrame;

export type WsFrame = ClientFrame | ServerFrame;

/* ---- Timing validation. Shared by the host and the desktop exporter. ---- */

const TIMING_SECRET_PATTERNS = [
  /\b(?:sk|rk|pk|api|key|token)[-_]?[A-Za-z0-9]{16,}\b/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bAIza[0-9A-Za-z\-_]{20,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\b(?:gsk|xai|ghp|gho|github_pat|nvapi)[-_][A-Za-z0-9_-]{16,}/,
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\bBearer\s+[A-Za-z0-9._\-+/=]{12,}/i,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b/,
  /(?:^|\n)\s*(?:export\s+)?[A-Z][A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|API_KEY|PRIVATE_KEY|ACCESS_KEY)[A-Z0-9_]*\s*=\s*[^\n]+/,
  /\b(?:password|passwd|passcode|pwd|otp|2fa|cvv|cvc|pin)\b\s*[:=]\s*[^\s,;]+/i,
  /-----BEGIN [A-Z ]+-----/,
];
const TIMING_SECRET_KEY = /password|passwd|secret|token|otp|cvv|cvc|authorization/i;

function timingLuhn(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function timingStringHasSecret(text: string, allowUuid = true): boolean {
  // A UUID can contain a digit run that happens to pass the card checksum.
  if (allowUuid && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) return false;
  if (TIMING_SECRET_PATTERNS.some((pattern) => pattern.test(text))) return true;
  for (const match of text.match(/\b(?:\d[ -]*?){13,19}\b/g) ?? []) {
    const digits = match.replace(/\D/g, "");
    if (digits.length >= 13 && digits.length <= 19 && timingLuhn(digits)) return true;
  }
  return false;
}

/** True when any string in `value` looks like a credential. */
export function timingHasSecret(value: unknown): boolean {
  if (typeof value === "string") return timingStringHasSecret(value);
  if (Array.isArray(value)) return value.some(timingHasSecret);
  if (value && typeof value === "object") {
    return Object.entries(value).some(([key, item]) =>
      typeof item === "string" && TIMING_SECRET_KEY.test(key)
        ? item !== "[secret]" && item !== ""
        : timingHasSecret(item),
    );
  }
  return false;
}

type TimingRow = Record<string, unknown>;

function timingRow(value: unknown): TimingRow | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as TimingRow) : null;
}

function timingPick<T extends string>(list: readonly T[], value: unknown): T | undefined {
  return typeof value === "string" && (list as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

function timingMs(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : undefined;
}

function timingInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

const TIMING_HANDLE = /(?:^|[^a-z0-9])(?:0x[0-9a-f]+|hwnd|h?wnd|handle|intptr)(?:$|[^a-z])/i;

/** A short machine code. Free text, handles and credentials are rejected. */
export function timingCode(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^[a-z][a-z0-9_.:-]{0,63}$/.test(value)) return undefined;
  if (TIMING_HANDLE.test(value) || /\d{5,}/.test(value)) return undefined;
  if (/(?:password|passwd|secret|token|api_?key)[:=]/.test(value)) return undefined;
  return timingStringHasSecret(value) ? undefined : value;
}

/** A provider, model or session identifier. */
export function timingId(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:/@#+-]{0,199}$/.test(value)) {
    return undefined;
  }
  if (value.includes("://") || /^\d+$/.test(value) || TIMING_HANDLE.test(value)) return undefined;
  // The trace scanner has no UUID exemption, so match it here.
  return timingStringHasSecret(value, false) ? undefined : value;
}

function timingTool(value: unknown): string {
  return typeof value === "string" &&
    /^[A-Za-z][A-Za-z0-9_.:-]{0,79}$/.test(value) &&
    !timingStringHasSecret(value)
    ? value
    : "tool";
}

function timingCompact<T extends object>(value: { [K in keyof T]: T[K] | undefined }): T {
  const out: TimingRow = {};
  for (const [key, item] of Object.entries(value)) if (item !== undefined) out[key] = item;
  return out as T;
}

function timingList<T>(value: unknown, limit: number, parse: (item: unknown) => T | null | undefined): T[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: T[] = [];
  for (const item of value) {
    if (out.length >= limit) break;
    const parsed = parse(item);
    if (parsed != null) out.push(parsed);
  }
  return out.length ? out : undefined;
}

function timingMap<K extends string, V>(
  keys: readonly K[],
  value: unknown,
  parse: (item: unknown) => V | undefined,
): Partial<Record<K, V>> | undefined {
  const raw = timingRow(value);
  if (!raw) return undefined;
  const out: Partial<Record<K, V>> = {};
  let any = false;
  for (const key of keys) {
    const parsed = parse(raw[key]);
    if (parsed === undefined) continue;
    out[key] = parsed;
    any = true;
  }
  return any ? out : undefined;
}

function parseProviderAttempt(value: unknown): RunProviderAttempt | null {
  const raw = timingRow(value);
  const sessionId = timingId(raw?.sessionId);
  const outcome = timingPick(RUN_TIMING_OUTCOMES, raw?.outcome);
  const latencyMs = timingMs(raw?.latencyMs);
  if (!raw || !sessionId || !outcome || latencyMs === undefined) return null;
  return timingCompact<RunProviderAttempt>({
    sessionId,
    providerId: timingId(raw.providerId),
    model: timingId(raw.model),
    outcome,
    latencyMs,
    reason: timingCode(raw.reason),
  });
}

function parseModelTiming(value: unknown): RunModelTiming | undefined {
  const raw = timingRow(value);
  const inferenceMs = timingMs(raw?.inferenceMs);
  if (!raw || inferenceMs === undefined || typeof raw.streaming !== "boolean") return undefined;
  const streaming = raw.streaming;
  return timingCompact<RunModelTiming>({
    streaming,
    inferenceMs,
    ttftMs: streaming ? timingMs(raw.ttftMs) : undefined,
    firstUsableMs: streaming ? timingMs(raw.firstUsableMs) : undefined,
    providerId: timingId(raw.providerId),
    model: timingId(raw.model),
    sessionId: timingId(raw.sessionId),
    attemptedSessionIds: timingList(raw.attemptedSessionIds, 12, timingId),
    attempts: timingList(raw.attempts, 12, parseProviderAttempt),
    role: timingId(raw.role),
    requestedProviderId: timingId(raw.requestedProviderId),
    requestedModel: timingId(raw.requestedModel),
    resolvedProviderId: timingId(raw.resolvedProviderId),
    resolvedModel: timingId(raw.resolvedModel),
    settingsSource: timingId(raw.settingsSource),
    fallbackReason: timingCode(raw.fallbackReason),
  });
}

function parseStepModel(value: unknown): RunStepModel | null {
  const raw = timingRow(value);
  const stage = timingPick(RUN_TURN_STAGES, raw?.stage);
  const outcome = timingPick(RUN_TIMING_OUTCOMES, raw?.outcome);
  const model = parseModelTiming(raw);
  if (!raw || !stage || !outcome || !model) return null;
  const reason = timingCode(raw.reason);
  return { stage, outcome, ...(reason ? { reason } : {}), ...model };
}

export function parseRunTimingSpan(value: unknown): RunTimingSpan | null {
  const raw = timingRow(value);
  const seq = timingInt(raw?.seq);
  const stage = timingPick(RUN_TURN_STAGES, raw?.stage);
  const startMs = timingMs(raw?.startMs);
  const durationMs = timingMs(raw?.durationMs);
  const outcome = timingPick(RUN_TIMING_OUTCOMES, raw?.outcome);
  if (!raw || seq === undefined || !stage || startMs === undefined) return null;
  if (durationMs === undefined || !outcome) return null;
  return timingCompact<RunTimingSpan>({
    seq,
    stage,
    startMs,
    durationMs,
    outcome,
    parent: timingInt(raw.parent),
    stepIndex: timingInt(raw.stepIndex),
    toolSeq: timingInt(raw.toolSeq),
    reason: timingCode(raw.reason),
    roundTripMs: timingMs(raw.roundTripMs),
    desktopMs: timingMs(raw.desktopMs),
    model: parseModelTiming(raw.model),
  });
}

export const RUN_TIMING_SPAN_LIMIT = 1000;

export function parseRunTurnTiming(value: unknown): RunTurnTiming | null {
  const raw = timingRow(value);
  const wallMs = timingMs(raw?.wallMs);
  const modelCalls = timingInt(raw?.modelCalls);
  if (!raw || wallMs === undefined || modelCalls === undefined) return null;
  const spans = Array.isArray(raw.spans) ? raw.spans : [];
  const kept = timingList(spans, RUN_TIMING_SPAN_LIMIT, parseRunTimingSpan) ?? [];
  const dropped = (timingInt(raw.droppedSpans) ?? 0) + (spans.length - kept.length);
  return timingCompact<RunTurnTiming>({
    wallMs,
    outcome: timingPick(RUN_TIMING_OUTCOMES, raw.outcome),
    reason: timingCode(raw.reason),
    queueMs: timingMs(raw.queueMs),
    coveredMs: timingMs(raw.coveredMs),
    approvalMs: timingMs(raw.approvalMs),
    humanWaitMs: timingMs(raw.humanWaitMs),
    activeMs: timingMs(raw.activeMs),
    modelCalls,
    inferenceMs: timingMs(raw.inferenceMs),
    firstUsableMs: timingMs(raw.firstUsableMs),
    sessions: timingList(raw.sessions, 32, timingId),
    spans: kept,
    droppedSpans: dropped > 0 ? dropped : undefined,
  });
}

/** Desktop telemetry fit for performance logs. */
export function sanitizeDesktopTelemetry(value: unknown): HostDesktopTelemetry | undefined {
  const parsed = parseHostTelemetry(value);
  if (!parsed) return undefined;
  const { reason, ...rest } = parsed;
  const stages: HostDesktopTelemetry["stages"] = {};
  for (const stage of HOST_DESKTOP_STAGES) {
    const ms = timingMs(rest.stages[stage]);
    if (ms !== undefined) stages[stage] = ms;
  }
  const code = timingCode(reason);
  return {
    ...rest,
    totalMs: Math.round(rest.totalMs),
    stages,
    ...(rest.bytes !== undefined ? { bytes: Math.round(rest.bytes) } : {}),
    ...(code ? { reason: code } : {}),
  };
}

export function parseRunStepMeasurement(value: unknown): RunStepMeasurement {
  const raw = timingRow(value);
  if (!raw) return {};
  const effect = parseHostEffect(raw.effect);
  let safeEffect: HostEffectEvidence | undefined;
  if (effect) {
    const { proof, ...rest } = effect;
    const code = timingCode(proof);
    safeEffect = code ? { ...rest, proof: code } : rest;
  }
  const sources = parseHostSources(raw.sources);
  return timingCompact<RunStepMeasurement>({
    timingVersion: raw.timingVersion === 1 || raw.timingVersion === 2 ? raw.timingVersion : undefined,
    timingSource: timingPick(RUN_TIMING_SOURCES, raw.timingSource),
    seq: timingInt(raw.seq),
    stepIndex: timingInt(raw.stepIndex),
    kind: timingPick(["tool", "finish_probe"] as const, raw.kind),
    action: timingCode(raw.action),
    outcome: timingPick(RUN_TIMING_OUTCOMES, raw.outcome),
    reason: timingCode(raw.reason),
    startMs: timingMs(raw.startMs),
    wallMs: timingMs(raw.wallMs),
    roundTripMs: timingMs(raw.roundTripMs),
    desktopMs: timingMs(raw.desktopMs),
    approvalMs: timingMs(raw.approvalMs),
    turnStages: timingMap(RUN_TURN_STAGES, raw.turnStages, timingMs),
    modelCalls: timingInt(raw.modelCalls),
    inferenceMs: timingMs(raw.inferenceMs),
    firstUsableMs: timingMs(raw.firstUsableMs),
    models: timingList(raw.models, 16, parseStepModel),
    desktop: sanitizeDesktopTelemetry(raw.desktop),
    effect: safeEffect,
    sources: sources && Object.keys(sources).length ? sources : undefined,
  });
}

const TIMING_GROUNDINGS = ["native", "cdp", "uia", "ocr", "vision", "cache", "human"] as const;

/** Rebuild a step from known fields only. */
export function sanitizeRunStepTiming(value: unknown): RunStepTiming | null {
  const raw = timingRow(value);
  if (!raw || typeof raw.tool !== "string") return null;
  const measured = parseRunStepMeasurement(raw);
  const durationMs = measured.wallMs ?? timingMs(raw.durationMs);
  if (durationMs === undefined) return null;
  const tier = raw.grounding_tier;
  return timingCompact<RunStepTiming>({
    tool: timingTool(raw.tool),
    durationMs,
    browserEnsureMs: timingMs(raw.browserEnsureMs) ?? null,
    capture_ms: timingMs(raw.capture_ms),
    uia_ms: timingMs(raw.uia_ms),
    ttft_ms: timingMs(raw.ttft_ms),
    exec_ms: timingMs(raw.exec_ms),
    grounding_tier: tier === 1 || tier === 2 || tier === 3 || tier === 4 ? tier : undefined,
    cache_hit: typeof raw.cache_hit === "boolean" ? raw.cache_hit : undefined,
    grounding: timingPick(TIMING_GROUNDINGS, raw.grounding),
    ...measured,
  });
}

/** Only wall-clock v2 samples from a real run may feed release gates. */
export function isReleaseTiming(step: RunStepMeasurement): boolean {
  return step.timingVersion === 2 && (step.timingSource ?? "measured") === "measured";
}

export function releaseTimings(steps: readonly RunStepTiming[]): {
  steps: RunStepTiming[];
  excluded: { legacy: number; synthetic: number };
} {
  const kept: RunStepTiming[] = [];
  const excluded = { legacy: 0, synthetic: 0 };
  for (const step of steps) {
    if (isReleaseTiming(step)) kept.push(step);
    else if (step.timingSource === "synthetic") excluded.synthetic += 1;
    else excluded.legacy += 1;
  }
  return { steps: kept, excluded };
}

function timingPercentile(sorted: readonly number[], p: number): number | null {
  if (!sorted.length) return null;
  if (p === 0.5) {
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) return sorted[mid] ?? null;
    return Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
  }
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] ?? null;
}

export function summarizeLatency(samples: readonly (number | undefined)[]): StageLatencySummary {
  const values = samples
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value))
    .sort((a, b) => a - b);
  return {
    median: timingPercentile(values, 0.5),
    p95: timingPercentile(values, 0.95),
    count: values.length,
  };
}

function summarizeGroups<K extends string>(
  keys: readonly K[],
  read: (key: K) => readonly (number | undefined)[],
): Partial<Record<K, StageLatencySummary>> | undefined {
  const out: Partial<Record<K, StageLatencySummary>> = {};
  let any = false;
  for (const key of keys) {
    const summary = summarizeLatency(read(key));
    if (!summary.count) continue;
    out[key] = summary;
    any = true;
  }
  return any ? out : undefined;
}

/**
 * Median and P95 per stage. Without v2 data this is the legacy four-field summary.
 * With v2 data, legacy and synthetic rows are excluded.
 */
export function summarizeRunLatency(
  steps: readonly RunStepTiming[],
  spans?: readonly RunTimingSpan[],
): RunStageLatencySummary {
  const legacyFields = (rows: readonly RunStepTiming[]): RunStageLatencySummary => ({
    capture_ms: summarizeLatency(rows.map((step) => step.capture_ms)),
    uia_ms: summarizeLatency(rows.map((step) => step.uia_ms)),
    ttft_ms: summarizeLatency(rows.map((step) => step.ttft_ms)),
    exec_ms: summarizeLatency(rows.map((step) => step.exec_ms)),
  });
  if (!spans && !steps.some((step) => step.timingVersion === 2)) return legacyFields(steps);
  const { steps: rows, excluded } = releaseTimings(steps);
  const calls: RunModelTiming[] = spans
    ? spans.flatMap((span) => (span.model ? [span.model] : []))
    : rows.flatMap((step) => step.models ?? []);
  const loose = spans ? [] : rows.filter((step) => !step.models?.length);
  const outcomes: Partial<Record<RunTimingOutcome, number>> = {};
  for (const item of spans ?? rows) {
    if (item.outcome) outcomes[item.outcome] = (outcomes[item.outcome] ?? 0) + 1;
  }
  const base = legacyFields(rows);
  return timingCompact<RunStageLatencySummary>({
    ...base,
    ttft_ms: spans ? summarizeLatency(calls.map((call) => call.ttftMs)) : base.ttft_ms,
    timingVersion: 2,
    wall_ms: summarizeLatency(rows.map((step) => step.wallMs ?? step.durationMs)),
    round_trip_ms: summarizeLatency(rows.map((step) => step.roundTripMs)),
    desktop_ms: summarizeLatency(rows.map((step) => step.desktopMs)),
    inference_ms: summarizeLatency([
      ...calls.map((call) => call.inferenceMs),
      ...loose.map((step) => step.inferenceMs),
    ]),
    first_usable_ms: summarizeLatency([
      ...calls.map((call) => call.firstUsableMs),
      ...loose.map((step) => step.firstUsableMs),
    ]),
    turn: summarizeGroups(RUN_TURN_STAGES, (stage) =>
      spans
        ? spans.filter((span) => span.stage === stage).map((span) => span.durationMs)
        : rows.map((step) => step.turnStages?.[stage]),
    ),
    desktop: summarizeGroups(HOST_DESKTOP_STAGES, (stage) =>
      rows.map((step) => step.desktop?.stages[stage]),
    ),
    outcomes: Object.keys(outcomes).length ? outcomes : undefined,
    excluded: excluded.legacy || excluded.synthetic ? excluded : undefined,
  });
}

function parseLatency(value: unknown): StageLatencySummary | undefined {
  const raw = timingRow(value);
  const count = timingInt(raw?.count);
  if (!raw || count === undefined) return undefined;
  return { median: timingMs(raw.median) ?? null, p95: timingMs(raw.p95) ?? null, count };
}

export function parseRunStageLatency(value: unknown): RunStageLatencySummary | null {
  const raw = timingRow(value);
  if (!raw) return null;
  const capture_ms = parseLatency(raw.capture_ms);
  const uia_ms = parseLatency(raw.uia_ms);
  const ttft_ms = parseLatency(raw.ttft_ms);
  const exec_ms = parseLatency(raw.exec_ms);
  if (!capture_ms || !uia_ms || !ttft_ms || !exec_ms) return null;
  const excluded = timingRow(raw.excluded);
  return timingCompact<RunStageLatencySummary>({
    capture_ms,
    uia_ms,
    ttft_ms,
    exec_ms,
    timingVersion: raw.timingVersion === 2 ? 2 : undefined,
    wall_ms: parseLatency(raw.wall_ms),
    round_trip_ms: parseLatency(raw.round_trip_ms),
    desktop_ms: parseLatency(raw.desktop_ms),
    inference_ms: parseLatency(raw.inference_ms),
    first_usable_ms: parseLatency(raw.first_usable_ms),
    turn: timingMap(RUN_TURN_STAGES, raw.turn, parseLatency),
    desktop: timingMap(HOST_DESKTOP_STAGES, raw.desktop, parseLatency),
    outcomes: timingMap(RUN_TIMING_OUTCOMES, raw.outcomes, timingInt),
    excluded: excluded
      ? { legacy: timingInt(excluded.legacy) ?? 0, synthetic: timingInt(excluded.synthetic) ?? 0 }
      : undefined,
  });
}
