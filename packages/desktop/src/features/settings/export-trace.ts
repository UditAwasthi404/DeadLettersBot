import type {
  DlbTraceDecisionRoute,
  DlbTraceGrounding,
  DlbTraceGroundingBreakdown,
  DlbTraceManifest,
  DlbTraceRunTiming,
  DlbTraceStep,
  DlbTraceTimings,
} from "../../../../shared/src/types/dlbtrace.ts";
import {
  type RunStageLatencySummary,
  type RunStepTiming,
  type RunTimingSource,
  type RunTimingVersion,
  sanitizeRunStepTiming,
  summarizeRunLatency,
  timingHasSecret,
  timingId,
} from "../../../../shared/src/types/protocol.ts";
import { type ClientRunRecord, latestFinishedRun, measuredTimings } from "../../run-timing.ts";
import type { ExecutionMode } from "../host/execution-mode.ts";
import type { GroundingTelemetry, RouteTelemetry, StepWaterfall } from "./ProTelemetryPanel.tsx";

export type TraceExportInput = {
  waterfall: StepWaterfall | null;
  route: RouteTelemetry | null;
  grounding: GroundingTelemetry | null;
  executionMode: ExecutionMode;
  /** Accepted for compatibility. Rule contents are never exported. */
  policyRules: unknown;
  /** Defaults to the latest finished run. */
  run?: ClientRunRecord | null;
  /** Export only the first N steps and mark the bundle partial. */
  maxSteps?: number;
};

export type DesktopTrace = {
  manifest: DlbTraceManifest;
  steps: DlbTraceStep[];
  bytes: Uint8Array;
};

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc ^= data[i] ?? 0;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function u16(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff, (value >>> 8) & 0xff);
}

function u32(value: number): Uint8Array {
  return Uint8Array.of(
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff,
  );
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function storeZip(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const crc = crc32(file.data);
    const local = concat([
      u32(0x04034b50),
      u16(20),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(crc),
      u32(file.data.length),
      u32(file.data.length),
      u16(name.length),
      u16(0),
      name,
      file.data,
    ]);
    const central = concat([
      u32(0x02014b50),
      u16(20),
      u16(20),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(crc),
      u32(file.data.length),
      u32(file.data.length),
      u16(name.length),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(0),
      u32(offset),
      name,
    ]);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const centralDir = concat(centrals);
  const end = concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(files.length),
    u16(files.length),
    u32(centralDir.length),
    u32(offset),
    u16(0),
  ]);
  return concat([...locals, centralDir, end]);
}

const GROUNDINGS: readonly DlbTraceGrounding[] = ["native", "cdp", "uia", "ocr", "vision", "cache", "human"];

function groundingOf(value: unknown): DlbTraceGrounding | null {
  return GROUNDINGS.find((item) => item === value) ?? null;
}

function ms(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined;
}

function iso(at: number): string {
  const date = new Date(at);
  return (Number.isFinite(date.getTime()) ? date : new Date()).toISOString();
}

function runIdOf(value: unknown): string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value) && !timingHasSecret(value)
    ? value
    : "desktop-export";
}

function legacyTimings(row: Partial<DlbTraceTimings>, fallback = 0): DlbTraceTimings {
  return {
    capture_ms: ms(row.capture_ms) ?? 0,
    uia_ms: ms(row.uia_ms) ?? 0,
    ttft_ms: ms(row.ttft_ms) ?? 0,
    exec_ms: ms(row.exec_ms) ?? fallback,
  };
}

function blankStep(index: number): DlbTraceStep {
  return {
    index,
    prompt: "",
    args: {},
    diff: { added: [], removed: [], renamed: [] },
    decisionRoute: null,
    groundingTier: null,
    grounding: null,
    cacheHit: false,
    policy: null,
    timings: legacyTimings({}),
    action: {},
    outcome: { ok: true, status: "recorded" },
  };
}

/** Route of the model call that actually produced the step. */
function measuredRoute(row: RunStepTiming): DlbTraceDecisionRoute | null {
  const calls = row.models ?? [];
  const call = [...calls].reverse().find((item) => item.outcome === "ok") ?? calls.at(-1);
  if (!call) return null;
  const provider = call.providerId ?? null;
  const id = call.sessionId;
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
}

function panelRoute(route: RouteTelemetry | null): DlbTraceDecisionRoute | null {
  if (!route) return null;
  const provider = timingId(route.selectedProviderId) ?? null;
  const skipped = Array.isArray(route.skipped) ? route.skipped : [];
  return {
    selectedProviderId: provider,
    answeredBy: provider,
    estimatedTokens: 0,
    rankedProviderIds: provider ? [provider] : [],
    skipped: skipped.slice(0, 32).flatMap((item) => {
      const providerId = timingId(item);
      return providerId ? [{ providerId, code: "skipped", detail: "" }] : [];
    }),
  };
}

function traceStep(row: RunStepTiming, index: number): DlbTraceStep {
  const v2 = row.timingVersion === 2;
  const outcome = row.outcome;
  return {
    ...blankStep(index),
    decisionRoute: v2 ? measuredRoute(row) : null,
    groundingTier: row.grounding_tier ?? null,
    grounding: row.grounding ?? null,
    cacheHit: row.cache_hit === true,
    timings: legacyTimings(row, row.durationMs),
    action: { tool: row.tool, ...(row.action ? { action: row.action } : {}) },
    outcome: v2
      ? {
          ok: outcome === undefined || outcome === "ok" || outcome === "skipped",
          status: outcome ?? "recorded",
          ...(row.reason ? { detail: row.reason } : {}),
        }
      : { ok: true, status: "recorded" },
    timingVersion: v2 ? 2 : 1,
    timingSource: row.timingSource ?? (v2 ? "measured" : "legacy"),
    measurement: row,
  };
}

function runRows(run: ClientRunRecord) {
  const measured = measuredTimings(run);
  const raw: readonly unknown[] = Array.isArray(run.steps) ? run.steps : [];
  if (measured) {
    const source = measured.timingSource ?? "measured";
    const rows = (measured.steps as RunStepTiming[]).map((row, i): RunStepTiming => {
      const v2 = row.timingVersion === 2;
      const claimed = row.timingSource;
      return {
        ...row,
        timingVersion: v2 ? 2 : 1,
        timingSource:
          source !== "measured"
            ? source
            : claimed === "synthetic"
              ? "synthetic"
              : v2
                ? (claimed ?? "measured")
                : "legacy",
        seq: row.seq ?? i + 1,
      };
    });
    return { version: 2 as RunTimingVersion, source, rows, measured, invalid: raw.length - rows.length };
  }
  const source: RunTimingSource = run.source === "server" ? "legacy" : "synthetic";
  const rows = raw.flatMap((item, i): RunStepTiming[] => {
    const clean = item && typeof item === "object" ? (item as Partial<RunStepTiming>) : null;
    if (!clean) return [];
    const row = sanitizeRunStepTiming({
      tool: clean.tool,
      durationMs: clean.durationMs,
      browserEnsureMs: clean.browserEnsureMs,
      capture_ms: clean.capture_ms,
      uia_ms: clean.uia_ms,
      ttft_ms: clean.ttft_ms,
      exec_ms: clean.exec_ms,
      grounding_tier: clean.grounding_tier,
      cache_hit: clean.cache_hit,
      grounding: clean.grounding,
    });
    return row ? [{ ...row, timingVersion: 1, timingSource: source, seq: i + 1 }] : [];
  });
  return { version: 1 as RunTimingVersion, source, rows, measured: null, invalid: raw.length - rows.length };
}

function summarize(rows: readonly RunStepTiming[], timing: DlbTraceRunTiming, recorded?: RunStageLatencySummary) {
  if (timing.version !== 2) return summarizeRunLatency(rows);
  if (timing.source !== "measured") {
    return summarizeRunLatency(
      rows.map((row) => ({ ...row, timingVersion: 2 as const, timingSource: timing.source })),
      [],
    );
  }
  if (timing.turn?.droppedSpans && recorded) return recorded;
  return summarizeRunLatency(rows, timing.turn?.spans ?? (rows.length ? undefined : []));
}

/** Build a content-free `.dlbtrace.zip` for one run. */
export function buildDesktopTrace(input: TraceExportInput): DesktopTrace {
  const run = input.run ?? latestFinishedRun();
  let runId = "desktop-export";
  let startedAt = new Date().toISOString();
  let endedAt = startedAt;
  let timing: DlbTraceRunTiming;
  let steps: DlbTraceStep[];
  let stages: RunStageLatencySummary;
  let providerChain: string[];
  let failed = false;

  if (run) {
    const { version, source, rows: all, measured, invalid } = runRows(run);
    const limit = ms(input.maxSteps);
    const rows = limit === undefined ? all : all.slice(0, limit);
    const droppedSteps = all.length - rows.length + invalid + (measured?.droppedSteps ?? 0);
    const partial = run.status === "running" || measured?.partial === true || droppedSteps > 0;
    const turn = measured?.turn;
    const totalMs = turn?.wallMs ?? ms(run.totalMs);
    const modelCallCount = ms(run.modelCallCount);
    runId = runIdOf(run.runId);
    timing = {
      version,
      source,
      ...(measured?.startedAt ? { startedAt: measured.startedAt } : {}),
      ...(totalMs !== undefined ? { totalMs } : {}),
      timeToFirstTokenMs: ms(run.timeToFirstTokenMs) ?? null,
      ...(modelCallCount !== undefined ? { modelCallCount } : {}),
      browserColdStartMs: ms(run.browserColdStartMs) ?? null,
      ...(turn ? { turn } : {}),
      ...(partial ? { partial: true } : {}),
      ...(droppedSteps ? { droppedSteps } : {}),
    };
    startedAt = iso(measured?.startedAt ? Date.parse(measured.startedAt) : run.sentAt);
    endedAt = iso(Date.parse(startedAt) + (totalMs ?? 0));
    steps = rows.map((row, i) => traceStep(row, i + 1));
    stages = summarize(rows, timing, measured?.stages);
    const used = [
      ...(turn?.spans ?? []).map((span) => span.model?.providerId),
      ...rows.flatMap((row) => (row.models ?? []).map((call) => call.providerId)),
    ].filter((id): id is string => Boolean(id));
    const panel = version === 2 ? undefined : timingId(input.route?.selectedProviderId);
    providerChain = [...new Set(panel ? [panel] : used)];
    failed =
      run.status === "error" ||
      run.status === "cancelled" ||
      (turn?.outcome !== undefined && turn.outcome !== "ok" && turn.outcome !== "skipped");
  } else {
    // A lone waterfall is an aggregate of unknown origin.
    const route = panelRoute(input.route);
    const timings = legacyTimings(input.waterfall ?? {});
    timing = { version: 1, source: "synthetic" };
    steps = [
      {
        ...blankStep(1),
        decisionRoute: route,
        grounding: groundingOf(input.grounding?.tier ?? input.waterfall?.grounding),
        timings,
        outcome: { ok: true, status: "exported" },
        timingVersion: 1,
        timingSource: "synthetic",
      },
    ];
    stages = summarizeRunLatency([{ tool: "tool", durationMs: timings.exec_ms, browserEnsureMs: null, ...timings }]);
    providerChain = route?.selectedProviderId ? [route.selectedProviderId] : [];
  }

  const groundingTierBreakdown: DlbTraceGroundingBreakdown = {
    native: 0,
    cdp: 0,
    uia: 0,
    ocr: 0,
    vision: 0,
    cache: 0,
    human: 0,
    unknown: 0,
  };
  for (const step of steps) groundingTierBreakdown[step.grounding ?? "unknown"] += 1;

  const manifest: DlbTraceManifest = {
    schemaVersion: 1,
    runId,
    appVersion: "2027",
    repoVersion: "2027",
    taskPrompt: "",
    executionMode: input.executionMode === "sandbox" ? "sandbox" : "protected_pc",
    startedAt,
    endedAt,
    providerChain,
    summary: {
      totalSteps: steps.length,
      outcome: !failed && steps.every((step) => step.outcome.ok) ? "pass" : "fail",
      stages,
      cacheHitRate: steps.length ? steps.filter((step) => step.cacheHit).length / steps.length : 0,
      groundingTierBreakdown,
      totalTokens: 0,
      costEstimate: 0,
    },
    timing,
  };
  if (timingHasSecret(manifest) || timingHasSecret(steps)) {
    throw new Error("Refusing to export a trace that contains a secret");
  }
  const encoder = new TextEncoder();
  const bytes = storeZip([
    { name: "manifest.json", data: encoder.encode(`${JSON.stringify(manifest, null, 2)}\n`) },
    { name: "steps.jsonl", data: encoder.encode(`${steps.map((step) => JSON.stringify(step)).join("\n")}\n`) },
  ]);
  return { manifest, steps, bytes };
}

export function exportDesktopTrace(input: TraceExportInput): void {
  const { bytes } = buildDesktopTrace(input);
  const blob = new Blob([bytes as BlobPart], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "deadlettersbot.dlbtrace.zip";
  link.click();
  URL.revokeObjectURL(url);
}
