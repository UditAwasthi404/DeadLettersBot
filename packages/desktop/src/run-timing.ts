/**
 * Client clock for a turn. Server `RunTimings` (packages/shared protocol) wins
 * for model calls, browser boot, and tool durations when the gateway sends them.
 * Ack time stays client-side: click until the first frame.
 */

export type RunStepTiming = {
  tool: string;
  durationMs: number;
  browserEnsureMs: number | null;
};

export type RunTimings = {
  totalMs: number;
  timeToFirstTokenMs: number | null;
  modelCallCount: number;
  browserColdStartMs: number | null;
  steps: RunStepTiming[];
};

export type ClientRunRecord = {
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
  return {
    totalMs: row.totalMs,
    timeToFirstTokenMs: row.timeToFirstTokenMs,
    modelCallCount: row.modelCallCount,
    browserColdStartMs: row.browserColdStartMs,
    steps: row.steps.map((step) => ({ ...step })),
  };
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
  return {
    runId: active.runId,
    promptPreview: active.promptPreview,
    sentAt: active.sentAt,
    ackMs: active.ackAt == null ? null : active.ackAt - active.sentAt,
    timeToFirstTokenMs:
      server?.timeToFirstTokenMs ??
      (active.firstTokenAt == null ? null : active.firstTokenAt - active.sentAt),
    modelCallCount: server?.modelCallCount ?? active.modelCallCount,
    browserColdStartMs: server?.browserColdStartMs ?? null,
    steps: server?.steps ?? active.steps.map((step) => ({ ...step })),
    totalMs: ended
      ? (server?.totalMs ?? (active.endedAt == null ? null : active.endedAt - active.sentAt))
      : at - active.sentAt,
    status: active.status,
    source: server ? "server" : "client",
  };
}

export function createRunRecorder(now: () => number = Date.now) {
  let active: ActiveRun | null = null;

  return {
    start(prompt: string): ClientRunRecord {
      const at = now();
      active = {
        runId: "pending",
        promptPreview: prompt.trim().slice(0, 160),
        sentAt: at,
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
        active = null;
        return { record: done, paint: true, finished: true };
      }
      return { record: toRecord(active, at), paint, finished: false };
    },
  };
}
