import { appendFile } from "node:fs/promises";
import type { RunStepTiming, RunTimings } from "@agentos/shared";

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

  noteTool(tool: string, durationMs: number): void {
    this.steps.push({
      tool,
      durationMs: Math.max(0, Math.round(durationMs)),
      browserEnsureMs: this.pendingEnsureMs > 0 ? this.pendingEnsureMs : null,
    });
    this.pendingEnsureMs = 0;
  }

  snapshot(at = Date.now()): RunTimings {
    return {
      totalMs: Math.max(0, at - this.startedAt),
      timeToFirstTokenMs: this.firstTokenAt == null ? null : this.firstTokenAt - this.startedAt,
      modelCallCount: this.modelCallCount,
      browserColdStartMs: this.browserColdStartMs,
      ...(this.cachedPromptTokens > 0 ? { cachedPromptTokens: this.cachedPromptTokens } : {}),
      ...(this.cacheWritePromptTokens > 0
        ? { cacheWritePromptTokens: this.cacheWritePromptTokens }
        : {}),
      steps: this.steps.map((step) => ({ ...step })),
    };
  }
}

/** Append one JSON line when AGENTOS_RUNS_LOG is set. Unset means no file write. */
export async function appendRunLog(record: Record<string, unknown>): Promise<void> {
  const path = process.env.AGENTOS_RUNS_LOG;
  if (!path) return;
  const line = `${JSON.stringify(record)}\n`;
  if (line.length > 32_000) return;
  await appendFile(path, line, "utf8");
}
