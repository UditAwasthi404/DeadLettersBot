/**
 * Replayable `.dlbtrace.zip` exporter, importer, and offline verifier.
 * Secrets are scrubbed with the PR #23 redaction helpers before the zip is written.
 */

import { readFile, writeFile } from "node:fs/promises";
import type {
  DlbTraceBundle,
  DlbTraceDecisionApiStep,
  DlbTraceDecisionRoute,
  DlbTraceDiffSummary,
  DlbTraceGrounding,
  DlbTraceGroundingBreakdown,
  DlbTraceManifest,
  DlbTraceOutcome,
  DlbTraceRunTiming,
  DlbTraceStep,
  ExecutionMode,
  RunStageLatencySummary,
  RunStepTiming,
  RunTimingSource,
  RunTimingVersion,
  RunTimings,
  RunTurnTiming,
  StageLatencySummary,
} from "@agentos/shared";
import {
  DLBTRACE_SCHEMA_VERSION,
  HOST_DESKTOP_STAGES,
  RUN_TIMING_SOURCES,
  RUN_TIMING_VERSION,
  RUN_TURN_STAGES,
  isReleaseTiming,
  parseRunStageLatency,
  parseRunTurnTiming,
  releaseTimings,
  sanitizeRunStepTiming,
  timingId,
  parseActionResult,
  parseDecision,
  parseDecisionApiTask,
  parseObservation,
  parsePolicyVerdict,
  parseRoute,
} from "@agentos/shared";
import { type SecretRect, maskSensitiveRects, redactSecrets, redactUnknown } from "@agentos/tools";
import { decodePngRgba, encodePngRgba, isPng } from "./png-codec.ts";
import { type InferenceDecisionNote, RunTrace, summarizeStageLatency } from "./run-trace.ts";
import { type ZipEntry, decodeZip, encodeZip } from "./zip-codec.ts";

export interface DlbTraceArtifactInput {
  stepIndex: number;
  png?: Uint8Array;
  rgba?: { width: number; height: number; pixels: Uint8Array };
  passwordRects?: readonly SecretRect[];
  skipScreenshot?: boolean;
}

export interface DlbTraceStepInput {
  index?: number;
  prompt?: string;
  args?: unknown;
  diff?: Partial<DlbTraceDiffSummary>;
  decisionRoute?: DlbTraceDecisionRoute | InferenceDecisionNote | null;
  groundingTier?: 1 | 2 | 3 | 4 | null;
  grounding?: DlbTraceGrounding | null;
  cacheHit?: boolean;
  policy?: DlbTraceStep["policy"];
  timings?: Partial<DlbTraceStep["timings"]>;
  action?: unknown;
  outcome?: Partial<DlbTraceStep["outcome"]>;
  artifact?: string;
  decisionApi?: DlbTraceDecisionApiStep;
  timingVersion?: RunTimingVersion;
  timingSource?: RunTimingSource;
  measurement?: RunStepTiming;
}

export interface DlbTraceExportInput {
  trace: RunTrace;
  taskPrompt?: string;
  executionMode?: ExecutionMode;
  outcome?: DlbTraceOutcome;
  appVersion?: string;
  repoVersion?: string;
  startedAt?: string;
  endedAt?: string;
  providerChain?: string[];
  totalTokens?: number;
  costEstimate?: number;
  steps?: readonly DlbTraceStepInput[];
  artifacts?: readonly DlbTraceArtifactInput[];
  /** Mark the whole export, e.g. "synthetic" for fixtures and replays. */
  timingSource?: RunTimingSource;
  /** The run is unfinished or some steps are missing. */
  partial?: boolean;
  /** Export only the first N steps and mark the bundle partial. */
  maxSteps?: number;
  /** Omit prompts, arguments, diffs and free-text details. */
  performanceOnly?: boolean;
}

export interface DlbTraceReplayResult {
  ok: boolean;
  bundle: DlbTraceBundle;
  errors: string[];
  timeline: string;
}

function emptyBreakdown(): DlbTraceGroundingBreakdown {
  return { native: 0, cdp: 0, uia: 0, ocr: 0, vision: 0, cache: 0, human: 0, unknown: 0 };
}

function padStep(index: number): string {
  return String(index).padStart(4, "0");
}

function artifactName(stepIndex: number): string {
  return `artifacts/step-${padStep(stepIndex)}.png`;
}

function asGrounding(value: unknown): DlbTraceGrounding | null {
  if (
    value === "native" ||
    value === "cdp" ||
    value === "uia" ||
    value === "ocr" ||
    value === "vision" ||
    value === "cache" ||
    value === "human"
  ) {
    return value;
  }
  return null;
}

function roundMs(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

function redactJson(value: unknown): unknown {
  return redactUnknown(value);
}

function asSource(value: unknown): RunTimingSource | undefined {
  return RUN_TIMING_SOURCES.find((source) => source === value);
}

function outcomeOk(step: RunStepTiming): boolean {
  return step.outcome === undefined || step.outcome === "ok" || step.outcome === "skipped";
}

function stepFromTiming(step: RunStepTiming, index: number): DlbTraceStepInput {
  const v2 = step.timingVersion === RUN_TIMING_VERSION;
  return {
    index,
    timingVersion: v2 ? 2 : 1,
    timingSource: step.timingSource ?? (v2 ? "measured" : "legacy"),
    measurement: { ...step, seq: step.seq ?? index },
    action: { tool: step.tool },
    cacheHit: step.cache_hit === true,
    grounding: asGrounding(step.grounding),
    groundingTier: step.grounding_tier ?? null,
    timings: {
      capture_ms: step.capture_ms ?? 0,
      uia_ms: step.uia_ms ?? 0,
      ttft_ms: step.ttft_ms ?? 0,
      exec_ms: step.exec_ms ?? step.durationMs,
    },
    outcome: v2
      ? {
          ok: outcomeOk(step),
          status: step.outcome ?? "recorded",
          ...(step.reason ? { detail: step.reason } : {}),
        }
      : { ok: true, status: "recorded" },
  };
}

function stepTiming(input: {
  timingVersion?: unknown;
  timingSource?: unknown;
  measurement?: unknown;
}): Pick<DlbTraceStep, "timingVersion" | "timingSource" | "measurement"> {
  const parsed = input.measurement ? sanitizeRunStepTiming(input.measurement) : null;
  const version: RunTimingVersion =
    parsed?.timingVersion === 2 && input.timingVersion !== 1 ? 2 : 1;
  const claimed = asSource(input.timingSource) ?? parsed?.timingSource;
  const source: RunTimingSource =
    claimed === "synthetic" ? "synthetic" : version === 2 ? (claimed ?? "measured") : "legacy";
  return {
    timingVersion: version,
    timingSource: source,
    ...(parsed
      ? { measurement: { ...parsed, timingVersion: version, timingSource: source } }
      : {}),
  };
}

function withoutContent(input: DlbTraceStepInput): DlbTraceStepInput {
  const m = input.measurement ? sanitizeRunStepTiming(input.measurement) : null;
  const route = input.decisionRoute;
  return {
    ...input,
    prompt: "",
    args: {},
    diff: {},
    action: m ? { tool: m.tool, ...(m.action ? { action: m.action } : {}) } : {},
    policy: input.policy ? { ...input.policy, reason: "" } : null,
    decisionRoute: route
      ? { ...route, skipped: route.skipped.map((item) => ({ ...item, detail: "" })) }
      : null,
    outcome: {
      ok: input.outcome?.ok !== false,
      status: m?.outcome ?? (input.outcome?.ok === false ? "failed" : "recorded"),
      ...(m?.reason ? { detail: m.reason } : {}),
    },
    decisionApi: undefined,
  };
}

function redactStepArgs(args: unknown, policy: DlbTraceStep["policy"] | undefined): unknown {
  const redacted = redactJson(args ?? {});
  const sensitive =
    policy?.tier === 3 ||
    policy?.decision === "pause" ||
    (redacted &&
      typeof redacted === "object" &&
      ("password" in (redacted as Record<string, unknown>) ||
        /password|otp|2fa|cvv/i.test(String((redacted as { element?: unknown }).element ?? ""))));
  if (sensitive && redacted && typeof redacted === "object" && "text" in (redacted as object)) {
    return { ...(redacted as Record<string, unknown>), text: "[secret]" };
  }
  return redacted;
}

function normalizeStep(input: DlbTraceStepInput, index: number): DlbTraceStep {
  const timing = stepTiming(input);
  const m = timing.timingVersion === 2 ? timing.measurement : undefined;
  const timings = m
    ? {
        capture_ms: m.capture_ms,
        uia_ms: m.uia_ms,
        ttft_ms: m.ttft_ms,
        exec_ms: m.exec_ms ?? m.wallMs ?? m.durationMs,
      }
    : (input.timings ?? {});
  return {
    index,
    prompt: redactSecrets(input.prompt ?? ""),
    args: redactStepArgs(input.args ?? {}, input.policy ?? null),
    diff: {
      added: [...(input.diff?.added ?? [])].map((item) => redactSecrets(item)),
      removed: [...(input.diff?.removed ?? [])].map((item) => redactSecrets(item)),
      renamed: [...(input.diff?.renamed ?? [])].map((item) => redactSecrets(item)),
      changed: [...(input.diff?.changed ?? [])].map((item) => redactSecrets(item)),
    },
    decisionRoute: input.decisionRoute
      ? (redactJson(input.decisionRoute) as DlbTraceDecisionRoute)
      : null,
    groundingTier: input.groundingTier ?? m?.grounding_tier ?? null,
    grounding: input.grounding ?? m?.grounding ?? null,
    cacheHit: (input.cacheHit ?? m?.cache_hit) === true,
    policy: input.policy
      ? {
          tier: input.policy.tier,
          decision: input.policy.decision,
          reason: redactSecrets(input.policy.reason),
        }
      : null,
    timings: {
      capture_ms: roundMs(timings.capture_ms),
      uia_ms: roundMs(timings.uia_ms),
      ttft_ms: roundMs(timings.ttft_ms),
      exec_ms: roundMs(timings.exec_ms),
    },
    action: redactJson(input.action ?? {}),
    outcome: {
      ok: input.outcome?.ok !== false,
      status: redactSecrets(input.outcome?.status ?? "ok"),
      ...(input.outcome?.detail ? { detail: redactSecrets(input.outcome.detail) } : {}),
    },
    ...(input.artifact ? { artifact: input.artifact } : {}),
    ...(input.decisionApi ? { decisionApi: redactDecisionApi(input.decisionApi) } : {}),
    ...timing,
  };
}

function redactDecisionApi(step: DlbTraceDecisionApiStep): DlbTraceDecisionApiStep {
  const observation = step.observation ? parseObservation(redactJson(step.observation)) : null;
  const decision = step.decision ? parseDecision(redactJson(step.decision)) : null;
  const shadow = step.shadowDecision ? parseDecision(redactJson(step.shadowDecision)) : null;
  const policy = step.policyVerdict ? parsePolicyVerdict(redactJson(step.policyVerdict)) : null;
  const result = step.result ? parseActionResult(redactJson(step.result)) : null;
  const route = step.route ? parseRoute(redactJson(step.route)) : null;
  return {
    ...(observation?.ok ? { observation: observation.value } : {}),
    ...(decision?.ok ? { decision: decision.value } : {}),
    ...(shadow?.ok ? { shadowDecision: shadow.value } : {}),
    ...(policy?.ok ? { policyVerdict: policy.value } : {}),
    ...(result?.ok ? { result: result.value } : {}),
    ...(route?.ok ? { route: route.value } : {}),
  };
}

function breakdownFor(steps: readonly DlbTraceStep[]): DlbTraceGroundingBreakdown {
  const out = emptyBreakdown();
  for (const step of steps) {
    const key = step.grounding ?? "unknown";
    out[key] += 1;
  }
  return out;
}

function cacheHitRate(steps: readonly DlbTraceStep[]): number {
  if (!steps.length) return 0;
  return steps.filter((step) => step.cacheHit).length / steps.length;
}

function toTimingRows(steps: readonly DlbTraceStep[]): RunStepTiming[] {
  return steps.map((step) => {
    const timing = stepTiming(step);
    if (timing.measurement) return timing.measurement;
    return {
    tool:
      typeof step.action === "object" && step.action && "tool" in step.action
        ? String((step.action as { tool?: unknown }).tool ?? "HostComputer")
        : "HostComputer",
    // Legacy exec_ms already encloses capture and UIA, so the fields are never summed.
    durationMs: step.timings.exec_ms,
    browserEnsureMs: null,
    capture_ms: step.timings.capture_ms,
    uia_ms: step.timings.uia_ms,
    ttft_ms: step.timings.ttft_ms,
    exec_ms: step.timings.exec_ms,
    ...(step.groundingTier ? { grounding_tier: step.groundingTier } : {}),
    cache_hit: step.cacheHit,
    ...(step.grounding ? { grounding: step.grounding } : {}),
    timingVersion: 1 as const,
    timingSource: timing.timingSource,
    };
  });
}

function runTimingOf(bundle: DlbTraceBundle): DlbTraceRunTiming {
  const raw = bundle.manifest.timing;
  if (!raw || typeof raw !== "object") {
    return {
      version: 1,
      source: bundle.manifest.runId === "desktop-export" ? "synthetic" : "legacy",
    };
  }
  const num = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
  const version: RunTimingVersion = raw.version === 2 ? 2 : 1;
  const claimed = asSource(raw.source);
  const turn = raw.turn ? parseRunTurnTiming(raw.turn) : null;
  const out: DlbTraceRunTiming = {
    version,
    source: claimed === "synthetic" ? "synthetic" : version === 2 ? (claimed ?? "measured") : "legacy",
  };
  const started = typeof raw.startedAt === "string" ? Date.parse(raw.startedAt) : Number.NaN;
  if (Number.isFinite(started)) out.startedAt = new Date(started).toISOString();
  const totalMs = num(raw.totalMs);
  if (totalMs !== undefined) out.totalMs = totalMs;
  if (raw.timeToFirstTokenMs !== undefined) out.timeToFirstTokenMs = num(raw.timeToFirstTokenMs) ?? null;
  const calls = num(raw.modelCallCount);
  if (calls !== undefined) out.modelCallCount = calls;
  if (raw.browserColdStartMs !== undefined) out.browserColdStartMs = num(raw.browserColdStartMs) ?? null;
  const cached = num(raw.cachedPromptTokens);
  if (cached) out.cachedPromptTokens = cached;
  const written = num(raw.cacheWritePromptTokens);
  if (written) out.cacheWritePromptTokens = written;
  if (turn) out.turn = turn;
  if (raw.partial === true) out.partial = true;
  const dropped = num(raw.droppedSteps);
  if (dropped) out.droppedSteps = dropped;
  return out;
}

function runSummary(rows: readonly RunStepTiming[], timing: DlbTraceRunTiming): RunStageLatencySummary {
  if (timing.version === 2 && timing.source !== "measured") {
    return summarizeStageLatency(
      rows.map((row) => ({ ...row, timingVersion: 2 as const, timingSource: timing.source })),
      [],
    );
  }
  return summarizeStageLatency(rows, timing.version === 2 ? timing.turn?.spans : undefined);
}

export interface ReleaseMeasurements {
  runId: string;
  steps: RunStepTiming[];
  turn: RunTurnTiming | null;
  stages: RunStageLatencySummary;
  excluded: { legacy: number; synthetic: number; partial: number };
}

/** Samples fit for release gates. Legacy, synthetic and (by default) partial data is excluded. */
export function releaseMeasurements(
  bundle: DlbTraceBundle,
  options: { allowPartial?: boolean } = {},
): ReleaseMeasurements {
  const timing = runTimingOf(bundle);
  const rows = toTimingRows(bundle.steps);
  const excluded = { legacy: 0, synthetic: 0, partial: 0 };
  const none = (): ReleaseMeasurements => ({
    runId: bundle.manifest.runId,
    steps: [],
    turn: null,
    stages: summarizeStageLatency([], []),
    excluded,
  });
  if (timing.source === "synthetic") {
    excluded.synthetic = rows.length;
    return none();
  }
  const { steps, excluded: skipped } = releaseTimings(rows);
  excluded.legacy = skipped.legacy;
  excluded.synthetic = skipped.synthetic;
  if (timing.version !== 2 || timing.source !== "measured") {
    excluded.legacy += steps.length;
    return none();
  }
  if (timing.partial && !options.allowPartial) {
    excluded.partial = steps.length;
    return none();
  }
  const recorded = timing.turn?.droppedSpans
    ? parseRunStageLatency(bundle.manifest.summary.stages)
    : null;
  return {
    runId: bundle.manifest.runId,
    steps,
    turn: timing.turn ?? null,
    stages: recorded ?? summarizeStageLatency(steps, timing.turn?.spans ?? (steps.length ? undefined : [])),
    excluded,
  };
}

async function redactArtifact(input: DlbTraceArtifactInput): Promise<Uint8Array | null> {
  if (input.skipScreenshot) return null;
  let image: { width: number; height: number; pixels: Uint8Array } | null = input.rgba
    ? {
        width: input.rgba.width,
        height: input.rgba.height,
        pixels: Uint8Array.from(input.rgba.pixels),
      }
    : null;
  if (!image && input.png) {
    if (!isPng(input.png)) throw new Error(`Artifact for step ${input.stepIndex} is not a PNG`);
    const decoded = decodePngRgba(input.png);
    image = {
      width: decoded.width,
      height: decoded.height,
      pixels: Uint8Array.from(decoded.pixels),
    };
  }
  if (!image) return null;
  if (input.passwordRects?.length) {
    maskSensitiveRects(image.pixels, image.width, image.height, input.passwordRects);
  }
  return encodePngRgba(image);
}

function valueHasSecret(value: unknown): boolean {
  if (typeof value === "string") return redactSecrets(value) !== value;
  if (Array.isArray(value)) return value.some((item) => valueHasSecret(item));
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).some(([key, item]) => {
      if (
        typeof item === "string" &&
        /password|passwd|secret|token|otp|cvv|cvc|authorization/i.test(key)
      ) {
        return item !== "[secret]" && item !== "";
      }
      return valueHasSecret(item);
    });
  }
  return false;
}

/** Fail closed if a secret-shaped string survived redaction. */
export function scanTraceForSecrets(bundle: DlbTraceBundle): string[] {
  const findings: string[] = [];
  if (valueHasSecret(bundle.manifest)) findings.push("manifest.json");
  for (const step of bundle.steps) {
    if (valueHasSecret(step)) findings.push(`steps.jsonl#${step.index}`);
  }
  if (bundle.taskRevisions && valueHasSecret(bundle.taskRevisions)) {
    findings.push("task-revisions.json");
  }
  for (const [name, data] of Object.entries(bundle.artifacts)) {
    if (isPng(data)) continue;
    const text = new TextDecoder().decode(data);
    if (redactSecrets(text) !== text) findings.push(name);
  }
  return findings;
}

export function validateTraceBundle(bundle: DlbTraceBundle): string[] {
  const errors: string[] = [];
  if (bundle.manifest.schemaVersion !== DLBTRACE_SCHEMA_VERSION) {
    errors.push(`Unsupported schemaVersion ${String(bundle.manifest.schemaVersion)}`);
  }
  if (!bundle.manifest.runId) errors.push("manifest.runId is required");
  if (bundle.manifest.summary.totalSteps !== bundle.steps.length) {
    errors.push("manifest.summary.totalSteps does not match steps.jsonl");
  }
  bundle.steps.forEach((step, i) => {
    if (step.index !== i + 1 && step.index !== i) {
      errors.push(`step index ${step.index} is out of order`);
    }
    if (step.artifact && !bundle.artifacts[step.artifact]) {
      errors.push(`missing artifact ${step.artifact}`);
    }
  });
  errors.push(...scanTraceForSecrets(bundle).map((item) => `secret survived in ${item}`));
  return errors;
}

const msText = (ms: number | undefined) => (ms === undefined ? "unknown" : `${ms}ms`);
const latencyText = (s: StageLatencySummary) =>
  s.count ? `${s.median} / ${s.p95} (n=${s.count})` : "unknown";

function measuredLines(m: RunStepTiming): string[] {
  const wall = m.wallMs ?? m.durationMs;
  const lines = [
    `      seq ${m.seq ?? "?"}${m.stepIndex !== undefined ? ` step ${m.stepIndex}` : ""}${
      m.kind === "finish_probe" ? " finish probe" : ""
    } ${m.outcome ?? "recorded"}${m.reason ? ` (${m.reason})` : ""}`,
    `      wall ${wall}ms  round trip ${msText(m.roundTripMs)}  desktop ${msText(m.desktopMs)}${
      m.approvalMs !== undefined ? `  approval ${m.approvalMs}ms` : ""
    }`,
  ];
  if (m.modelCalls === 0) lines.push("      no model call");
  for (const call of m.models ?? []) {
    const who = call.sessionId ?? [call.providerId, call.model].filter(Boolean).join(":");
    lines.push(
      `      ${call.stage} ${call.outcome} ${who || "unknown session"} inference ${call.inferenceMs}ms${
        call.streaming
          ? ` ttft ${msText(call.ttftMs)} usable ${msText(call.firstUsableMs)}`
          : " (nonstreaming)"
      }${call.reason ? ` (${call.reason})` : ""}`,
    );
  }
  const d = m.desktop;
  if (d) {
    const facts = [
      `mechanism ${d.mechanism ?? "unknown"}`,
      d.cache ? `cache ${d.cache}` : "",
      d.bytes !== undefined ? `${d.bytes}B` : "",
      d.reason ?? "",
    ].filter(Boolean);
    lines.push(`      ${facts.join("  ")}`);
    if (d.attempts?.length) {
      lines.push(`      attempts ${d.attempts.map((a) => `${a.mechanism}:${a.outcome}`).join(", ")}`);
    }
    const stages = HOST_DESKTOP_STAGES.filter((stage) => d.stages[stage] !== undefined).map(
      (stage) => `${stage} ${d.stages[stage]}ms`,
    );
    if (stages.length) lines.push(`      diagnostic spans: ${stages.join(", ")}`);
  }
  if (m.effect) {
    lines.push(
      `      observed ${m.effect.kind} ${m.effect.status}${m.effect.proof ? ` via ${m.effect.proof}` : ""}`,
    );
  }
  return lines;
}

function measuredSummary(stages: RunStageLatencySummary): string[] {
  const lines = ["", "Latency waterfall (median / P95)"];
  for (const key of ["wall_ms", "round_trip_ms", "desktop_ms", "inference_ms", "ttft_ms", "first_usable_ms"] as const) {
    const s = stages[key];
    if (s) lines.push(`  ${key.padEnd(16)} ${latencyText(s)}`);
  }
  if (stages.turn) {
    lines.push("  turn stages (diagnostic)");
    for (const stage of RUN_TURN_STAGES) {
      const s = stages.turn[stage];
      if (s) lines.push(`    ${stage.padEnd(14)} ${latencyText(s)}`);
    }
  }
  if (stages.desktop) {
    lines.push("  desktop spans (diagnostic)");
    for (const stage of HOST_DESKTOP_STAGES) {
      const s = stages.desktop[stage];
      if (s) lines.push(`    ${stage.padEnd(14)} ${latencyText(s)}`);
    }
  }
  if (stages.outcomes) {
    lines.push(
      `  outcomes ${Object.entries(stages.outcomes).map(([k, n]) => `${k}=${n}`).join(" ")}`,
    );
  }
  if (stages.excluded) {
    lines.push(`  excluded legacy=${stages.excluded.legacy} synthetic=${stages.excluded.synthetic}`);
  }
  return lines;
}

export function formatTraceTimeline(bundle: DlbTraceBundle): string {
  const timing = runTimingOf(bundle);
  const turn = timing.turn;
  const lines = [
    `Trace ${bundle.manifest.runId}  schema v${bundle.manifest.schemaVersion}  ${bundle.manifest.summary.outcome}`,
    `Task: ${bundle.manifest.taskPrompt}`,
    `Mode: ${bundle.manifest.executionMode}  steps: ${bundle.manifest.summary.totalSteps}  cacheHitRate: ${(bundle.manifest.summary.cacheHitRate * 100).toFixed(1)}%`,
    `Timing: timing v${timing.version} ${timing.source}${
      timing.version === 1 ? " (inclusive exec_ms, excluded from release measurements)" : ""
    }${timing.totalMs !== undefined ? `  total ${timing.totalMs}ms` : ""}${
      timing.partial ? `  partial (${timing.droppedSteps ?? "unknown"} steps dropped)` : ""
    }`,
    ...(turn
      ? [
          `Turn: wall ${turn.wallMs}ms  active ${msText(turn.activeMs)}  queue ${msText(turn.queueMs)}  approval ${msText(turn.approvalMs)}  model calls ${turn.modelCalls}${
            turn.droppedSpans ? `  ${turn.droppedSpans} spans dropped` : ""
          }`,
        ]
      : []),
    "",
    "Step timeline",
  ];
  for (const step of bundle.steps) {
    const action =
      typeof step.action === "string" ? step.action : JSON.stringify(step.action ?? {});
    const policy = step.policy ? ` L${step.policy.tier}/${step.policy.decision}` : "";
    const ground = step.grounding ? ` ${step.grounding}` : "";
    const cache = step.cacheHit ? " cache" : "";
    lines.push(
      `  #${step.index} ${step.outcome.ok ? "ok" : "fail"} ${action}${ground}${cache}${policy}`,
    );
    const route = step.decisionRoute;
    if (route?.answeredSessionId || route?.answeredBy) {
      lines.push(
        `      answered ${route.answeredSessionId ?? route.answeredBy}${
          route.selectedSessionId && route.selectedSessionId !== route.answeredSessionId
            ? ` (selected ${route.selectedSessionId})`
            : ""
        }`,
      );
    }
    if (route?.skipped.length) {
      lines.push(
        `      skipped ${route.skipped.map((item) => `${item.providerId}:${item.code}`).join(", ")}`,
      );
    }
    const shadow = step.decisionApi?.shadowDecision;
    if (shadow) {
      lines.push(
        `      shadow ${shadow.operation.action ?? shadow.operation.kind} rev ${shadow.revision} obs ${shadow.observationId} (${shadow.reasonCode})`,
      );
    }
    const dispatched = step.decisionApi?.decision;
    if (shadow && dispatched && shadow.operation.action !== dispatched.operation.action) {
      lines.push(
        `      differed shadow ${shadow.operation.action ?? shadow.operation.kind} vs dispatched ${dispatched.operation.action ?? dispatched.operation.kind}`,
      );
    }
    const result = step.decisionApi?.result;
    if (result) {
      lines.push(
        `      effect ${result.observedEffect.status}${result.afterEvidence ? ` after ${result.afterEvidence}` : ""}`,
      );
    }
    const measured = stepTiming(step);
    if (measured.timingVersion === 2 && measured.measurement) {
      lines.push(...measuredLines(measured.measurement));
      continue;
    }
    const t = step.timings;
    const total = Math.max(t.capture_ms, t.uia_ms, t.ttft_ms, t.exec_ms);
    const bar = (ms: number) =>
      "█".repeat(Math.min(24, Math.round((ms / Math.max(total, 1)) * 24)));
    lines.push(
      `      capture ${String(t.capture_ms).padStart(5)}ms ${bar(t.capture_ms)}`,
      `      uia     ${String(t.uia_ms).padStart(5)}ms ${bar(t.uia_ms)}`,
      `      ttft    ${String(t.ttft_ms).padStart(5)}ms ${bar(t.ttft_ms)}`,
      `      exec    ${String(t.exec_ms).padStart(5)}ms ${bar(t.exec_ms)}`,
    );
  }
  const stages = bundle.manifest.summary.stages;
  if (stages.timingVersion === 2) return `${[...lines, ...measuredSummary(stages)].join("\n")}\n`;
  lines.push(
    "",
    "Latency waterfall (median / P95)",
    `  capture_ms  ${stages.capture_ms.median ?? "-"} / ${stages.capture_ms.p95 ?? "-"}`,
    `  uia_ms      ${stages.uia_ms.median ?? "-"} / ${stages.uia_ms.p95 ?? "-"}`,
    `  ttft_ms     ${stages.ttft_ms.median ?? "-"} / ${stages.ttft_ms.p95 ?? "-"}`,
    `  exec_ms     ${stages.exec_ms.median ?? "-"} / ${stages.exec_ms.p95 ?? "-"}`,
  );
  return `${lines.join("\n")}\n`;
}

/** Match each v2 step to the route decision of the model call that produced it. */
function routeMatcher(decisions: readonly InferenceDecisionNote[]) {
  let cursor = 0;
  return (m: RunStepTiming | undefined): DlbTraceDecisionRoute | null => {
    const calls = m?.models ?? [];
    const call = [...calls].reverse().find((c) => c.outcome === "ok") ?? calls.at(-1);
    if (!call) return null;
    const id = call.sessionId;
    if (id) {
      for (let i = cursor; i < decisions.length; i += 1) {
        const d = decisions[i];
        if (d && (d.answeredSessionId === id || d.attemptedSessionIds?.includes(id))) {
          cursor = i + 1;
          return d;
        }
      }
    }
    const provider = call.providerId ?? null;
    if (!provider && !id) return null;
    const answered = call.outcome === "ok";
    return {
      selectedProviderId: provider,
      answeredBy: answered ? provider : null,
      estimatedTokens: 0,
      rankedProviderIds: provider ? [provider] : [],
      skipped: [],
      ...(id ? { selectedSessionId: id, answeredSessionId: answered ? id : null } : {}),
      ...(call.attemptedSessionIds ? { attemptedSessionIds: [...call.attemptedSessionIds] } : {}),
    };
  };
}

function exportTiming(
  snapshot: RunTimings,
  input: DlbTraceExportInput,
  rows: readonly RunStepTiming[],
  dropped: number,
): DlbTraceRunTiming {
  const v2 = snapshot.timingVersion === 2 || rows.some((row) => row.timingVersion === 2);
  const droppedSteps = dropped + (snapshot.droppedSteps ?? 0);
  const partial = input.partial === true || snapshot.partial === true || droppedSteps > 0;
  const tail = {
    ...(partial ? { partial: true } : {}),
    ...(droppedSteps ? { droppedSteps } : {}),
  };
  if (!v2) {
    return {
      version: 1,
      source: input.timingSource === "synthetic" ? "synthetic" : "legacy",
      ...tail,
    };
  }
  return {
    version: 2,
    source: input.timingSource ?? snapshot.timingSource ?? "measured",
    ...(snapshot.startedAt ? { startedAt: snapshot.startedAt } : {}),
    totalMs: snapshot.turn?.wallMs ?? snapshot.totalMs,
    timeToFirstTokenMs: snapshot.timeToFirstTokenMs,
    modelCallCount: snapshot.modelCallCount,
    browserColdStartMs: snapshot.browserColdStartMs,
    ...(snapshot.cachedPromptTokens ? { cachedPromptTokens: snapshot.cachedPromptTokens } : {}),
    ...(snapshot.cacheWritePromptTokens
      ? { cacheWritePromptTokens: snapshot.cacheWritePromptTokens }
      : {}),
    ...(snapshot.turn ? { turn: snapshot.turn } : {}),
    ...tail,
  };
}

export async function exportDlbTrace(
  input: DlbTraceExportInput,
  outputPath?: string,
): Promise<{ path?: string; bytes: Uint8Array; bundle: DlbTraceBundle }> {
  const snapshot = input.trace.snapshot();
  const decisions = input.trace.recordedInferenceDecisions();
  const decisionApi = input.trace.recordedDecisionApi();
  const taskRevisions = input.trace.recordedTaskRevisions();
  const allSteps =
    input.steps && input.steps.length > 0
      ? input.steps
      : snapshot.steps.map((step, i) => stepFromTiming(step, i + 1));
  const rawSteps =
    input.maxSteps !== undefined ? allSteps.slice(0, Math.max(0, input.maxSteps)) : allSteps;
  const matchRoute = routeMatcher(decisions);
  const apiBySeq = input.trace.decisionApiBySeq();
  const artifacts: Record<string, Uint8Array> = {};
  const steps: DlbTraceStep[] = [];

  for (let i = 0; i < rawSteps.length; i += 1) {
    const raw = rawSteps[i] ?? {};
    const index = raw.index ?? i + 1;
    const artifactInput = input.performanceOnly
      ? undefined
      : input.artifacts?.find((item) => item.stepIndex === index);
    let artifact: string | undefined;
    if (artifactInput) {
      const png = await redactArtifact(artifactInput);
      if (png) {
        artifact = artifactName(index);
        artifacts[artifact] = png;
      }
    }
    const v2 = raw.measurement?.timingVersion === 2;
    const matched = v2 ? matchRoute(raw.measurement) : null;
    const decision = v2
      ? (raw.decisionRoute ?? matched)
      : (raw.decisionRoute ?? decisions[i] ?? decisions[0] ?? null);
    const seq = raw.measurement?.seq;
    const api =
      raw.decisionApi ??
      (v2 ? (seq !== undefined ? apiBySeq.get(seq) : undefined) : decisionApi[i]) ??
      null;
    const merged: DlbTraceStepInput = {
      ...raw,
      decisionRoute: decision,
      artifact,
      ...(api ? { decisionApi: api } : {}),
      ...(input.timingSource && input.timingSource !== "measured"
        ? { timingSource: input.timingSource }
        : {}),
    };
    steps.push(normalizeStep(input.performanceOnly ? withoutContent(merged) : merged, index));
  }

  const outcome: DlbTraceOutcome =
    input.outcome ?? (steps.every((step) => step.outcome.ok) ? "pass" : "fail");
  const rows = toTimingRows(steps);
  const timing = exportTiming(snapshot, input, rows, allSteps.length - rawSteps.length);
  const stages =
    timing.turn?.droppedSpans && snapshot.stages && timing.source === "measured"
      ? snapshot.stages
      : runSummary(rows, timing);
  const startedAt = input.startedAt ?? snapshot.startedAt ?? new Date().toISOString();
  const endedAt =
    input.endedAt ??
    (snapshot.startedAt && timing.totalMs !== undefined
      ? new Date(Date.parse(startedAt) + timing.totalMs).toISOString()
      : new Date().toISOString());
  const usedProviders = [
    ...new Set(
      [
        ...(timing.turn?.spans ?? []).map((span) => span.model?.providerId),
        ...rows.flatMap((row) => (row.models ?? []).map((call) => call.providerId)),
      ].filter((id): id is string => Boolean(timingId(id))),
    ),
  ];
  const manifest: DlbTraceManifest = {
    schemaVersion: DLBTRACE_SCHEMA_VERSION,
    runId: input.trace.runId,
    appVersion: input.appVersion ?? "0.0.1",
    repoVersion: input.repoVersion ?? "0.0.1",
    taskPrompt: input.performanceOnly
      ? ""
      : redactSecrets(input.taskPrompt ?? input.trace.promptPreview),
    executionMode: input.executionMode ?? "protected_pc",
    startedAt,
    endedAt,
    providerChain: [...(input.providerChain ?? usedProviders)],
    summary: {
      totalSteps: steps.length,
      outcome,
      stages,
      cacheHitRate: cacheHitRate(steps),
      groundingTierBreakdown: breakdownFor(steps),
      totalTokens: input.totalTokens ?? 0,
      costEstimate: input.costEstimate ?? 0,
    },
    timing,
  };
  const revisions = input.performanceOnly ? [] : taskRevisions;

  const bundle: DlbTraceBundle = {
    manifest,
    steps,
    artifacts,
    ...(revisions.length ? { taskRevisions: revisions } : {}),
  };
  const errors = validateTraceBundle(bundle);
  if (errors.length) throw new Error(`Refusing to export unsafe trace: ${errors.join("; ")}`);

  const entries: ZipEntry[] = [
    {
      name: "manifest.json",
      data: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`),
    },
    {
      name: "steps.jsonl",
      data: new TextEncoder().encode(`${steps.map((step) => JSON.stringify(step)).join("\n")}\n`),
    },
    ...(revisions.length
      ? [
          {
            name: "task-revisions.json",
            data: new TextEncoder().encode(`${JSON.stringify(revisions, null, 2)}\n`),
          },
        ]
      : []),
    ...Object.entries(artifacts).map(([name, data]) => ({ name, data })),
  ];
  const bytes = encodeZip(entries);
  if (outputPath) await writeFile(outputPath, bytes);
  return { path: outputPath, bytes, bundle };
}

export async function importDlbTrace(bundlePath: string): Promise<DlbTraceBundle> {
  const bytes = await readFile(bundlePath);
  return importDlbTraceBytes(Uint8Array.from(bytes));
}

export function importDlbTraceBytes(bytes: Uint8Array): DlbTraceBundle {
  const entries = decodeZip(bytes);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const manifestEntry = byName.get("manifest.json");
  const stepsEntry = byName.get("steps.jsonl");
  if (!manifestEntry || !stepsEntry) {
    throw new Error("Bundle must contain manifest.json and steps.jsonl");
  }
  const manifest = JSON.parse(new TextDecoder().decode(manifestEntry.data)) as DlbTraceManifest;
  const steps = new TextDecoder()
    .decode(stepsEntry.data)
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as DlbTraceStep);
  const artifacts: Record<string, Uint8Array> = {};
  for (const entry of entries) {
    if (entry.name.startsWith("artifacts/")) artifacts[entry.name] = entry.data;
  }
  const revisionsEntry = byName.get("task-revisions.json");
  const parsedRevisions = revisionsEntry
    ? (JSON.parse(new TextDecoder().decode(revisionsEntry.data)) as unknown)
    : [];
  const taskRevisions = Array.isArray(parsedRevisions)
    ? parsedRevisions.flatMap((item) => {
        const parsed = parseDecisionApiTask(item);
        return parsed.ok ? [parsed.value] : [];
      })
    : [];
  const bundle = {
    manifest,
    steps,
    artifacts,
    ...(taskRevisions?.length ? { taskRevisions } : {}),
  };
  const leaks = scanTraceForSecrets(bundle);
  if (leaks.length) throw new Error(`Secret survived in ${leaks.join(", ")}`);
  return bundle;
}

/** Load a `.dlbtrace.zip`, validate schema + redaction, and print a step timeline. */
export async function replayTrace(
  bundlePath: string,
  options: { print?: boolean } = { print: true },
): Promise<DlbTraceReplayResult> {
  const bundle = await importDlbTrace(bundlePath);
  const errors = validateTraceBundle(bundle);
  const timeline = formatTraceTimeline(bundle);
  if (options.print !== false) process.stdout.write(timeline);
  return { ok: errors.length === 0, bundle, errors, timeline };
}

export function traceFromBundle(bundle: DlbTraceBundle): RunTrace {
  const trace = new RunTrace(bundle.manifest.runId, bundle.manifest.taskPrompt);
  const timing = runTimingOf(bundle);
  const rows = toTimingRows(bundle.steps);
  if (timing.version === 2) {
    const { version: _version, ...rest } = timing;
    trace.restoreTurnTiming({
      ...rest,
      ...(timing.turn?.droppedSpans ? { stages: bundle.manifest.summary.stages } : {}),
    });
    for (const task of bundle.taskRevisions ?? []) trace.noteTaskRevision(task);
    bundle.steps.forEach((step, i) => {
      const row = rows[i];
      if (!row) return;
      if (step.decisionRoute) trace.noteInferenceDecision(step.decisionRoute);
      trace.restoreStep(
        timing.source !== "measured" && isReleaseTiming(row)
          ? { ...row, timingSource: timing.source }
          : row,
      );
      if (step.decisionApi) trace.noteDecisionApi(step.decisionApi, row.seq);
    });
    return trace;
  }
  bundle.steps.forEach((step, i) => {
    if (step.decisionRoute) trace.noteInferenceDecision(step.decisionRoute);
    const row = rows[i];
    if (!row) return;
    trace.restoreStep({
      ...row,
      timingVersion: 1,
      timingSource: timing.source === "synthetic" ? "synthetic" : (row.timingSource ?? "legacy"),
    });
  });
  return trace;
}
