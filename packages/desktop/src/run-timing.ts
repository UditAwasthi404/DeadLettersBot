/**
 * Client clock for a turn. Server `RunTimings` (packages/shared protocol) wins
 * for model calls, browser boot, and tool durations when the gateway sends them.
 * Ack time stays client-side: click until the first frame.
 */

import {
  type RunStageLatencySummary,
  type RunStepMeasurement,
  type RunStepTiming as SharedStepTiming,
  type RunTimingSource,
  type RunTurnTiming,
  parseRunStageLatency,
  parseRunTurnTiming,
  releaseTimings,
  sanitizeRunStepTiming,
  summarizeRunLatency,
} from "../../shared/src/types/protocol.ts";

export type RunStepTiming = RunStepMeasurement & {
  tool: string;
  durationMs: number;
  browserEnsureMs: number | null;
  capture_ms?: number;
  uia_ms?: number;
  ttft_ms?: number;
  exec_ms?: number;
  grounding_tier?: 1 | 2 | 3 | 4;
  cache_hit?: boolean;
  grounding?: SharedStepTiming["grounding"];
};

/** Present only when the server sent v2 timings. */
type MeasuredRun = {
  timingVersion?: 2;
  timingSource?: RunTimingSource;
  startedAt?: string;
  stages?: RunStageLatencySummary;
  turn?: RunTurnTiming;
  partial?: boolean;
  droppedSteps?: number;
};

export type RunTimings = MeasuredRun & {
  totalMs: number;
  timeToFirstTokenMs: number | null;
  modelCallCount: number;
  browserColdStartMs: number | null;
  steps: RunStepTiming[];
};

export type ClientRunRecord = MeasuredRun & {
  runId: string;
  promptPreview: string;
  sentAt: number;
  ackMs: number | null;
  timeToFirstTokenMs: number | null;
  modelCallCount: number;
  browserColdStartMs: number | null;
  steps: RunStepTiming[];
  totalMs: number | null;
  status: "running" | "settled" | "error" | "cancelled";
  source: "server" | "client";
};

export type PerfFrame = {
  type?: string;
  runId?: string;
  delta?: string;
  toolName?: string;
  code?: string;
  timings?: unknown;
};

export const RUN_HISTORY_KEY = "agentos:runs";

type OpenTool = { tool: string; at: number };

type ActiveRun = {
  runId: string;
  promptPreview: string;
  sentAt: number;
  startedAt: number;
  ackAt: number | null;
  firstTokenAt: number | null;
  modelCallCount: number;
  awaitingModel: boolean;
  open: OpenTool[];
  steps: RunStepTiming[];
  status: ClientRunRecord["status"];
  server: RunTimings | null;
  endedAt: number | null;
};

function isStep(value: unknown): value is RunStepTiming {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.tool === "string" &&
    typeof row.durationMs === "number" &&
    (row.browserEnsureMs === null || typeof row.browserEnsureMs === "number")
  );
}

export function parseRunTimings(value: unknown): RunTimings | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.totalMs !== "number" || typeof row.modelCallCount !== "number") return null;
  if (row.timeToFirstTokenMs !== null && typeof row.timeToFirstTokenMs !== "number") return null;
  if (row.browserColdStartMs !== null && typeof row.browserColdStartMs !== "number") return null;
  if (!Array.isArray(row.steps) || !row.steps.every(isStep)) return null;
  const base = {
    totalMs: row.totalMs,
    timeToFirstTokenMs: row.timeToFirstTokenMs,
    modelCallCount: row.modelCallCount,
    browserColdStartMs: row.browserColdStartMs,
  };
  if (row.timingVersion === 2) return { ...base, ...measuredRun(row, row.steps) };
  return { ...base, steps: row.steps.map((step) => ({ ...step })) };
}

function measuredRun(row: Record<string, unknown>, raw: readonly unknown[]) {
  const steps = raw.flatMap((step) => {
    const clean = sanitizeRunStepTiming(step);
    return clean ? [clean] : [];
  });
  const turn = row.turn ? parseRunTurnTiming(row.turn) : null;
  const recorded = turn?.droppedSpans ? parseRunStageLatency(row.stages) : null;
  const source: RunTimingSource =
    row.timingSource === "synthetic" || row.timingSource === "legacy" ? row.timingSource : "measured";
  const started = typeof row.startedAt === "string" ? Date.parse(row.startedAt) : Number.NaN;
  const dropped =
    typeof row.droppedSteps === "number" && Number.isSafeInteger(row.droppedSteps) && row.droppedSteps > 0
      ? row.droppedSteps
      : 0;
  const out: MeasuredRun & { steps: RunStepTiming[] } = {
    steps,
    timingVersion: 2,
    timingSource: source,
    ...(Number.isFinite(started) ? { startedAt: new Date(started).toISOString() } : {}),
    stages: recorded ?? summarizeRunLatency(steps, turn?.spans ?? (steps.length ? undefined : [])),
    ...(turn ? { turn } : {}),
    ...(row.partial === true ? { partial: true } : {}),
    ...(dropped ? { droppedSteps: dropped } : {}),
  };
  return out;
}

/** Re-validate the v2 part of a stored record. Null for client and legacy runs. */
export function measuredTimings(record: ClientRunRecord): (MeasuredRun & { steps: RunStepTiming[] }) | null {
  if (record.source !== "server" || record.timingVersion !== 2 || !Array.isArray(record.steps)) return null;
  return measuredRun(record as unknown as Record<string, unknown>, record.steps);
}

/** Steps usable for release measurements. Client, legacy and partial runs yield none. */
export function releaseSteps(record: ClientRunRecord): RunStepTiming[] {
  const run = measuredTimings(record);
  if (!run || run.timingSource !== "measured" || run.partial || record.status === "running") return [];
  return releaseTimings(run.steps).steps;
}

let latestRun: ClientRunRecord | null = null;

/** The most recently finished run, from memory or stored history. */
export function latestFinishedRun(): ClientRunRecord | null {
  return latestRun ?? readStoredRuns().at(-1) ?? null;
}

export function forgetLatestRun(): void {
  latestRun = null;
}

export function readStoredRuns(): ClientRunRecord[] {
  try {
    const raw = localStorage.getItem(RUN_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((row): row is ClientRunRecord => {
      if (!row || typeof row !== "object") return false;
      const item = row as ClientRunRecord;
      return typeof item.runId === "string" && typeof item.sentAt === "number";
    });
  } catch {
    return [];
  }
}

export function formatDuration(ms: number | null): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function perfPanelEnabled(): boolean {
  try {
    const stored = localStorage.getItem("agentos:perf");
    if (stored === "0") return false;
    if (stored === "1") return true;
  } catch {
    // ignore
  }
  return import.meta.env.DEV;
}

function toRecord(active: ActiveRun, at: number): ClientRunRecord {
  const server = active.server;
  const ended = active.status !== "running";
  const measured: MeasuredRun = {};
  if (server?.timingVersion === 2) {
    measured.timingVersion = 2;
    if (server.timingSource) measured.timingSource = server.timingSource;
    if (server.startedAt) measured.startedAt = server.startedAt;
    if (server.stages) measured.stages = server.stages;
    if (server.turn) measured.turn = server.turn;
    if (server.partial) measured.partial = true;
    if (server.droppedSteps) measured.droppedSteps = server.droppedSteps;
  }
  return {
    runId: active.runId,
    promptPreview: active.promptPreview,
    sentAt: active.sentAt,
    ackMs: active.ackAt == null ? null : active.ackAt - active.startedAt,
    timeToFirstTokenMs:
      server?.timingVersion === 2
        ? server.timeToFirstTokenMs
        : (server?.timeToFirstTokenMs ??
          (active.firstTokenAt == null ? null : active.firstTokenAt - active.startedAt)),
    modelCallCount: server?.modelCallCount ?? active.modelCallCount,
    browserColdStartMs: server?.browserColdStartMs ?? null,
    steps: server?.steps ?? active.steps.map((step) => ({ ...step })),
    totalMs: ended
      ? (server?.totalMs ?? (active.endedAt == null ? null : active.endedAt - active.startedAt))
      : at - active.startedAt,
    status: active.status,
    source: server ? "server" : "client",
    ...measured,
  };
}

/**
 * `wall` labels `sentAt`. Durations use the monotonic `now`; an injected
 * `wall` clock alone serves both.
 */
export function createRunRecorder(
  wall: () => number = Date.now,
  now: () => number = wall === Date.now ? () => performance.now() : wall,
) {
  let active: ActiveRun | null = null;

  return {
    start(prompt: string): ClientRunRecord {
      const at = now();
      active = {
        runId: "pending",
        promptPreview: prompt.trim().slice(0, 160),
        sentAt: wall(),
        startedAt: at,
        ackAt: null,
        firstTokenAt: null,
        modelCallCount: 0,
        awaitingModel: true,
        open: [],
        steps: [],
        status: "running",
        server: null,
        endedAt: null,
      };
      return toRecord(active, at);
    },
    snapshot(): ClientRunRecord | null {
      return active ? toRecord(active, now()) : null;
    },
    observe(
      frame: PerfFrame,
    ): { record: ClientRunRecord; paint: boolean; finished: boolean } | null {
      if (!active) return null;
      if (frame.runId) {
        if (active.runId === "pending") active.runId = frame.runId;
        else if (frame.runId !== active.runId) return null;
      }
      const at = now();
      if (active.ackAt == null) active.ackAt = at;
      let paint = frame.type !== "token";
      if (frame.type === "token" && frame.delta) {
        if (active.awaitingModel) {
          active.modelCallCount += 1;
          active.awaitingModel = false;
        }
        if (active.firstTokenAt == null) {
          active.firstTokenAt = at;
          paint = true;
        }
      } else if (frame.type === "toolStart") {
        if (active.awaitingModel) {
          active.modelCallCount += 1;
          active.awaitingModel = false;
        }
        active.open.push({ tool: frame.toolName || "tool", at });
      } else if (frame.type === "toolEnd") {
        const toolName = frame.toolName || "tool";
        let index = -1;
        for (let cursor = active.open.length - 1; cursor >= 0; cursor -= 1) {
          if (active.open[cursor]?.tool === toolName) {
            index = cursor;
            break;
          }
        }
        if (index < 0) index = active.open.length - 1;
        const open = index >= 0 ? active.open.splice(index, 1)[0] : undefined;
        active.steps.push({
          tool: open?.tool ?? toolName,
          durationMs: open ? Math.max(0, at - open.at) : 0,
          browserEnsureMs: null,
        });
        active.awaitingModel = true;
      } else if (frame.type === "settled" || frame.type === "error") {
        active.status =
          frame.type === "settled" ? "settled" : frame.code === "cancelled" ? "cancelled" : "error";
        active.endedAt = at;
        const parsed = parseRunTimings(frame.timings);
        if (parsed) active.server = parsed;
        for (const open of active.open) {
          active.steps.push({
            tool: open.tool,
            durationMs: Math.max(0, at - open.at),
            browserEnsureMs: null,
          });
        }
        active.open = [];
        const done = toRecord(active, at);
        latestRun = done;
        active = null;
        return { record: done, paint: true, finished: true };
      }
      return { record: toRecord(active, at), paint, finished: false };
    },
  };
}
