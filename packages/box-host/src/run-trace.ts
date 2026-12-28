import { appendFile } from "node:fs/promises";
import type {
  RunStageLatencySummary,
  RunStepTiming,
  RunTimings,
  StageLatencySummary,
} from "@agentos/shared";

export type HostStageTiming = {
  capture_ms?: number;
  uia_ms?: number;
  ttft_ms?: number;
  exec_ms?: number;
  grounding_tier?: 1 | 2 | 3 | 4;
  cache_hit?: boolean;
  grounding?: RunStepTiming["grounding"];
};

export type BrowserBoot = { cold: boolean; ms: number };

export type InferenceDecisionNote = {
  selectedProviderId: string | null;
  answeredBy: string | null;
  estimatedTokens: number;
  rankedProviderIds: string[];
  skipped: Array<{ providerId: string; code: string; detail: string }>;
};

/**
 * Clock for one agent turn: first token, model calls, browser cold start, and
 * per-tool duration. The desktop dev panel reads the snapshot off settled/error.
 */
export class RunTrace {
  private firstTokenAt: number | null = null;
  private modelCallCount = 0;
  private browserColdStartMs: number | null = null;
  private pendingEnsureMs = 0;
  private cachedPromptTokens = 0;
  private cacheWritePromptTokens = 0;
  private readonly steps: RunStepTiming[] = [];
  private readonly inferenceDecisions: InferenceDecisionNote[] = [];

  constructor(
    readonly runId: string,
    readonly promptPreview: string,
    private readonly startedAt = Date.now(),
  ) {}

  noteInference(): void {
    this.modelCallCount += 1;
  }

  noteInferenceDecision(note: InferenceDecisionNote): void {
    this.inferenceDecisions.push({
      ...note,
      rankedProviderIds: [...note.rankedProviderIds],
      skipped: note.skipped.map((item) => ({ ...item })),
    });
  }

  recordedInferenceDecisions(): InferenceDecisionNote[] {
    return this.inferenceDecisions.map((note) => ({
      ...note,
      rankedProviderIds: [...note.rankedProviderIds],
      skipped: note.skipped.map((item) => ({ ...item })),
    }));
  }

  noteUsage(usage?: { cachedPromptTokens?: number; cacheWritePromptTokens?: number } | null): void {
    if (!usage) return;
    if (usage.cachedPromptTokens && usage.cachedPromptTokens > 0) {
      this.cachedPromptTokens += usage.cachedPromptTokens;
    }
    if (usage.cacheWritePromptTokens && usage.cacheWritePromptTokens > 0) {
      this.cacheWritePromptTokens += usage.cacheWritePromptTokens;
    }
  }

  noteToken(at = Date.now()): void {
    if (this.firstTokenAt == null) this.firstTokenAt = at;
  }

  noteBrowserEnsure(sample: BrowserBoot): void {
    const ms = Math.max(0, Math.round(sample.ms));
    if (sample.cold && this.browserColdStartMs == null && ms > 0) this.browserColdStartMs = ms;
    if (ms > 0) this.pendingEnsureMs += ms;
  }

  noteTool(tool: string, durationMs: number, stages?: HostStageTiming): void {
    this.steps.push({
      tool,
      durationMs: Math.max(0, Math.round(durationMs)),
      browserEnsureMs: this.pendingEnsureMs > 0 ? this.pendingEnsureMs : null,
      ...(stages?.capture_ms !== undefined ? { capture_ms: roundMs(stages.capture_ms) } : {}),
      ...(stages?.uia_ms !== undefined ? { uia_ms: roundMs(stages.uia_ms) } : {}),
      ...(stages?.ttft_ms !== undefined ? { ttft_ms: roundMs(stages.ttft_ms) } : {}),
      ...(stages?.exec_ms !== undefined ? { exec_ms: roundMs(stages.exec_ms) } : {}),
      ...(stages?.grounding_tier !== undefined ? { grounding_tier: stages.grounding_tier } : {}),
      ...(stages?.cache_hit !== undefined ? { cache_hit: stages.cache_hit } : {}),
      ...(stages?.grounding !== undefined ? { grounding: stages.grounding } : {}),
    });
    this.pendingEnsureMs = 0;
  }

  snapshot(at = Date.now()): RunTimings {
    const steps = this.steps.map((step) => ({ ...step }));
    return {
      totalMs: Math.max(0, at - this.startedAt),
      timeToFirstTokenMs: this.firstTokenAt == null ? null : this.firstTokenAt - this.startedAt,
      modelCallCount: this.modelCallCount,
      browserColdStartMs: this.browserColdStartMs,
      ...(this.cachedPromptTokens > 0 ? { cachedPromptTokens: this.cachedPromptTokens } : {}),
      ...(this.cacheWritePromptTokens > 0
        ? { cacheWritePromptTokens: this.cacheWritePromptTokens }
        : {}),
      steps,
      stages: summarizeStageLatency(steps),
    };
  }
}

function roundMs(value: number): number {
  return Math.max(0, Math.round(value));
}

function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  if (p === 0.5) {
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) return sorted[mid] ?? null;
    const left = sorted[mid - 1];
    const right = sorted[mid];
    if (left === undefined || right === undefined) return null;
    return Math.round((left + right) / 2);
  }
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[index] ?? null;
}

function summarizeField(
  steps: readonly RunStepTiming[],
  field: "capture_ms" | "uia_ms" | "ttft_ms" | "exec_ms",
): StageLatencySummary {
  const values = steps
    .map((step) => step[field])
    .filter((value): value is number => typeof value === "number");
  return { median: percentile(values, 0.5), p95: percentile(values, 0.95), count: values.length };
}

/** Median and P95 for each host-step stage. */
export function summarizeStageLatency(steps: readonly RunStepTiming[]): RunStageLatencySummary {
  return {
    capture_ms: summarizeField(steps, "capture_ms"),
    uia_ms: summarizeField(steps, "uia_ms"),
    ttft_ms: summarizeField(steps, "ttft_ms"),
    exec_ms: summarizeField(steps, "exec_ms"),
  };
}

/** Append one JSON line when AGENTOS_RUNS_LOG is set. Unset means no file write. */
export async function appendRunLog(record: Record<string, unknown>): Promise<void> {
  const path = process.env.AGENTOS_RUNS_LOG;
  if (!path) return;
  const line = `${JSON.stringify(record)}\n`;
  if (line.length > 32_000) return;
  await appendFile(path, line, "utf8");
}
