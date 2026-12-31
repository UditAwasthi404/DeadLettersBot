import { appendFile } from "node:fs/promises";
import type {
  ActionResult,
  Decision,
  DecisionApiTask,
  DlbTraceDecisionApiStep,
  Observation,
  RunStageLatencySummary,
  RunStepMeasurement,
  RunStepTiming,
  RunTimingSource,
  RunTimingSpan,
  RunTimings,
  RunTurnTiming,
} from "@agentos/shared";
import {
  RUN_TIMING_VERSION,
  parseRunStageLatency,
  parseRunStepMeasurement,
  parseRunTurnTiming,
  sanitizeRunStepTiming,
  summarizeRunLatency,
  timingHasSecret,
} from "@agentos/shared";

export { releaseTimings } from "@agentos/shared";

export type HostStageTiming = RunStepMeasurement & {
  capture_ms?: number;
  uia_ms?: number;
  ttft_ms?: number;
  exec_ms?: number;
  grounding_tier?: 1 | 2 | 3 | 4;
  cache_hit?: boolean;
  grounding?: RunStepTiming["grounding"];
};

/** Live turn clock supplied by the host timing recorder. */
export type TurnTimingSource = {
  /** ISO wall-clock label. */
  startedAt: string;
  elapsedMs(): number;
  snapshot(): RunTurnTiming;
  /** Every span, including any trimmed from the snapshot. */
  allSpans(): readonly RunTimingSpan[];
};

export type RestoredTurnTiming = {
  totalMs?: number;
  timeToFirstTokenMs?: number | null;
  modelCallCount?: number;
  browserColdStartMs?: number | null;
  cachedPromptTokens?: number;
  cacheWritePromptTokens?: number;
  startedAt?: string;
  source?: RunTimingSource;
  turn?: RunTurnTiming;
  /** Summary computed before spans were trimmed. */
  stages?: RunStageLatencySummary;
  partial?: boolean;
  droppedSteps?: number;
};

export type BrowserBoot = { cold: boolean; ms: number };

export type InferenceDecisionNote = {
  selectedProviderId: string | null;
  answeredBy: string | null;
  estimatedTokens: number;
  rankedProviderIds: string[];
  skipped: Array<{ providerId: string; code: string; detail: string }>;
  selectedSessionId?: string | null;
  rankedSessionIds?: string[];
  answeredSessionId?: string | null;
  attemptedSessionIds?: string[];
  role?: string;
  requestedProviderId?: string;
  requestedModel?: string;
  resolvedProviderId?: string;
  resolvedModel?: string;
  settingsSource?: string;
  fallbackReason?: string;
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
  private readonly decisionApiSteps: DlbTraceDecisionApiStep[] = [];
  private readonly taskRevisions: DecisionApiTask[] = [];
  private readonly decisionApiSeqs: Array<number | undefined> = [];
  private timingSource: TurnTimingSource | null = null;
  private restored: RestoredTurnTiming | null = null;
  private measured = false;
  private firstTokenElapsed: number | null = null;

  constructor(
    readonly runId: string,
    readonly promptPreview: string,
    private readonly startedAt = Date.now(),
  ) {}

  /** Switch to v2 timing driven by a monotonic turn clock. */
  attachTiming(source: TurnTimingSource): void {
    this.timingSource = source;
    this.measured = true;
  }

  /** Reinstate run-level timing read back from an exported trace. */
  restoreTurnTiming(restored: RestoredTurnTiming): void {
    const turn = restored.turn ? parseRunTurnTiming(restored.turn) : null;
    const stages = restored.stages ? parseRunStageLatency(restored.stages) : null;
    const { turn: _turn, stages: _stages, ...rest } = restored;
    this.restored = { ...rest, ...(turn ? { turn } : {}), ...(stages ? { stages } : {}) };
    this.measured = true;
  }

  /** Sequence number the next `noteTool` call will assign. */
  nextSeq(): number {
    return (this.steps.at(-1)?.seq ?? this.steps.length) + 1;
  }

  noteInference(): void {
    this.modelCallCount += 1;
  }

  noteInferenceDecision(note: InferenceDecisionNote): void {
    this.inferenceDecisions.push({
      ...note,
      rankedProviderIds: [...note.rankedProviderIds],
      skipped: note.skipped.map((item) => ({ ...item })),
      ...(note.rankedSessionIds ? { rankedSessionIds: [...note.rankedSessionIds] } : {}),
      ...(note.attemptedSessionIds ? { attemptedSessionIds: [...note.attemptedSessionIds] } : {}),
    });
  }

  recordedInferenceDecisions(): InferenceDecisionNote[] {
    return this.inferenceDecisions.map((note) => ({
      ...note,
      rankedProviderIds: [...note.rankedProviderIds],
      skipped: note.skipped.map((item) => ({ ...item })),
      ...(note.rankedSessionIds ? { rankedSessionIds: [...note.rankedSessionIds] } : {}),
      ...(note.attemptedSessionIds ? { attemptedSessionIds: [...note.attemptedSessionIds] } : {}),
    }));
  }

  noteTaskRevision(task: DecisionApiTask): void {
    this.taskRevisions.push({
      ...task,
      corrections: task.corrections.map((item) => ({
        ...item,
        rejectedTargets: [...item.rejectedTargets],
      })),
    });
  }

  recordedTaskRevisions(): DecisionApiTask[] {
    return this.taskRevisions.map((task) => ({
      ...task,
      corrections: task.corrections.map((item) => ({
        ...item,
        rejectedTargets: [...item.rejectedTargets],
      })),
    }));
  }

  /** `seq` binds the record to a v2 step. Defaults to the step just recorded. */
  noteDecisionApi(step: DlbTraceDecisionApiStep, seq?: number): void {
    this.decisionApiSeqs.push(seq ?? this.steps.at(-1)?.seq);
    this.decisionApiSteps.push({
      ...(step.observation ? { observation: step.observation } : {}),
      ...(step.decision ? { decision: step.decision } : {}),
      ...(step.shadowDecision ? { shadowDecision: step.shadowDecision } : {}),
      ...(step.policyVerdict ? { policyVerdict: step.policyVerdict } : {}),
      ...(step.result ? { result: step.result } : {}),
      ...(step.route ? { route: step.route } : {}),
    });
  }

  decisionApiBySeq(): Map<number, DlbTraceDecisionApiStep> {
    const out = new Map<number, DlbTraceDecisionApiStep>();
    this.decisionApiSteps.forEach((step, i) => {
      const seq = this.decisionApiSeqs[i];
      if (seq !== undefined) out.set(seq, { ...out.get(seq), ...step });
    });
    return out;
  }

  recordedDecisionApi(): DlbTraceDecisionApiStep[] {
    return this.decisionApiSteps.map((step) => ({ ...step }));
  }

  noteShadowDecision(decision: Decision): void {
    this.noteDecisionApi({ shadowDecision: decision });
  }

  noteActionResult(result: ActionResult, observation?: Observation): void {
    this.noteDecisionApi({
      result,
      ...(observation ? { observation } : {}),
    });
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

  noteToken(at?: number): void {
    if (this.firstTokenAt != null) return;
    this.firstTokenAt = at ?? Date.now();
    if (at === undefined && this.timingSource) this.firstTokenElapsed = this.timingSource.elapsedMs();
  }

  noteBrowserEnsure(sample: BrowserBoot): void {
    const ms = Math.max(0, Math.round(sample.ms));
    if (sample.cold && this.browserColdStartMs == null && ms > 0) this.browserColdStartMs = ms;
    if (ms > 0) this.pendingEnsureMs += ms;
  }

  noteTool(tool: string, durationMs: number, stages?: HostStageTiming): void {
    const version = stages?.timingVersion ?? (this.measured ? RUN_TIMING_VERSION : undefined);
    if (version === RUN_TIMING_VERSION) {
      this.measured = true;
      const measured = parseRunStepMeasurement(stages);
      const wallMs = measured.wallMs ?? (Number.isFinite(durationMs) ? roundMs(durationMs) : 0);
      const step = sanitizeRunStepTiming({
        ...stages,
        ...measured,
        tool,
        durationMs: wallMs,
        wallMs,
        exec_ms: stages?.exec_ms ?? wallMs,
        browserEnsureMs: this.pendingEnsureMs > 0 ? this.pendingEnsureMs : null,
        timingVersion: RUN_TIMING_VERSION,
        timingSource: measured.timingSource ?? "measured",
        seq: measured.seq ?? this.nextSeq(),
      });
      if (step) this.steps.push(step);
      this.pendingEnsureMs = 0;
      return;
    }
    this.steps.push({
      ...(version === 1
        ? { timingVersion: 1 as const, timingSource: stages?.timingSource ?? ("legacy" as const) }
        : stages?.timingSource
          ? { timingSource: stages.timingSource }
          : {}),
      ...(version === 1 && stages?.seq !== undefined ? { seq: stages.seq } : {}),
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

  /** Restore a step exactly as exported. */
  restoreStep(step: RunStepTiming): void {
    if (step.browserEnsureMs) this.pendingEnsureMs = step.browserEnsureMs;
    this.noteTool(step.tool, step.durationMs, step);
  }

  snapshot(at = Date.now()): RunTimings {
    const steps = this.steps.map((step) => ({ ...step }));
    if (this.measured) return this.measuredSnapshot(steps, at);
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

  private measuredSnapshot(steps: RunStepTiming[], at: number): RunTimings {
    const live = this.timingSource;
    const restored = this.restored;
    const turn = live ? live.snapshot() : restored?.turn;
    const totalMs = turn?.wallMs ?? restored?.totalMs ?? Math.max(0, at - this.startedAt);
    const firstToken =
      this.firstTokenElapsed != null
        ? Math.round(this.firstTokenElapsed)
        : this.firstTokenAt == null
          ? null
          : this.firstTokenAt - this.startedAt;
    const cached = this.cachedPromptTokens || restored?.cachedPromptTokens || 0;
    const written = this.cacheWritePromptTokens || restored?.cacheWritePromptTokens || 0;
    const startedAt = live?.startedAt ?? restored?.startedAt;
    const stages = live
      ? summarizeStageLatency(steps, live.allSpans())
      : turn?.droppedSpans && restored?.stages
        ? restored.stages
        : summarizeStageLatency(steps, turn?.spans);
    return {
      totalMs,
      timeToFirstTokenMs:
        restored?.timeToFirstTokenMs !== undefined ? restored.timeToFirstTokenMs : firstToken,
      modelCallCount: Math.max(
        this.modelCallCount,
        turn?.modelCalls ?? 0,
        restored?.modelCallCount ?? 0,
      ),
      browserColdStartMs: this.browserColdStartMs ?? restored?.browserColdStartMs ?? null,
      ...(cached > 0 ? { cachedPromptTokens: cached } : {}),
      ...(written > 0 ? { cacheWritePromptTokens: written } : {}),
      steps,
      stages,
      timingVersion: RUN_TIMING_VERSION,
      timingSource: restored?.source ?? "measured",
      runId: this.runId,
      ...(startedAt ? { startedAt } : {}),
      ...(turn ? { turn } : {}),
      ...(restored?.partial ? { partial: true } : {}),
      ...(restored?.droppedSteps ? { droppedSteps: restored.droppedSteps } : {}),
    };
  }
}

function roundMs(value: number): number {
  return Math.max(0, Math.round(value));
}

/**
 * Median and P95 for each host-step stage. Pass turn spans to summarize every
 * recorded attempt, including those that led to no tool call.
 */
export function summarizeStageLatency(
  steps: readonly RunStepTiming[],
  spans?: readonly RunTimingSpan[],
): RunStageLatencySummary {
  return summarizeRunLatency(steps, spans);
}

const RUN_LOG_LIMIT = 32_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RUN_LOG_CONTENT =
  /^(?:prompt|promptPreview|taskPrompt|userPrompt|screenText|ocrText|text|value|fieldValue|draftText|output|content|args|frontWindow|windowTitle|hwnd|handle|windowHandle|nativeHandle|identity)$/i;

function scrubRunLog(value: unknown, depth = 0): unknown {
  if (depth > 12) return undefined;
  if (typeof value === "string") {
    return !UUID.test(value) && timingHasSecret(value) ? "[redacted]" : value;
  }
  if (Array.isArray(value)) return value.map((item) => scrubRunLog(item, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (RUN_LOG_CONTENT.test(key) || item === undefined) continue;
      out[key] = scrubRunLog(item, depth + 1);
    }
    return out;
  }
  return value;
}

const runLogSize = (value: unknown) => JSON.stringify(value)?.length ?? 0;

/** Keep scalars and summaries, then as many leading details as fit. */
function boundRunLog(record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { truncated: true, droppedDetails: 0 };
  const lists: Array<{ target: Record<string, unknown>; key: string; items: unknown[] }> = [];
  let dropped = 0;
  let budget = RUN_LOG_LIMIT - 200;

  const keep = (target: Record<string, unknown>, key: string, value: unknown, cap: number) => {
    const size = runLogSize(value) + key.length + 4;
    if (size > cap || size > budget || Object.keys(target).length > 64) {
      dropped += Array.isArray(value) ? Math.max(1, value.length) : 1;
      return;
    }
    target[key] = value;
    budget -= size;
  };
  const place = (target: Record<string, unknown>, key: string, value: unknown) => {
    if (key.length > 64) {
      dropped += 1;
    } else if (Array.isArray(value)) {
      if (lists.length >= 16) dropped += Math.max(1, value.length);
      else {
        target[key] = [];
        budget -= key.length + 6;
        lists.push({ target, key, items: value });
      }
    } else {
      keep(target, key, value, typeof value === "string" ? 256 : 8_000);
    }
  };

  // Summaries first so details can never crowd them out.
  if (record.stages !== undefined) keep(out, "stages", record.stages, 12_000);
  for (const [key, value] of Object.entries(record)) {
    if (key === "stages" || key === "truncated" || key === "droppedDetails") continue;
    if (key === "turn" && value && typeof value === "object" && !Array.isArray(value)) {
      const turn: Record<string, unknown> = {};
      out.turn = turn;
      for (const [inner, item] of Object.entries(value)) place(turn, inner, item);
    } else {
      place(out, key, value);
    }
  }
  // Interleave so one long list cannot starve the others.
  const open = lists.map((list) => ({ ...list, next: 0 }));
  for (let progress = true; progress; ) {
    progress = false;
    for (const list of open) {
      if (list.next >= list.items.length) continue;
      const item = list.items[list.next];
      const size = runLogSize(item) + 1;
      if (size > budget) {
        dropped += list.items.length - list.next;
        list.next = list.items.length;
        continue;
      }
      (list.target[list.key] as unknown[]).push(item);
      budget -= size;
      list.next += 1;
      progress = true;
    }
  }
  out.droppedDetails = dropped;
  return out;
}

/** Append one JSON line when AGENTOS_RUNS_LOG is set. Unset means no file write. */
export async function appendRunLog(record: Record<string, unknown>): Promise<void> {
  const path = process.env.AGENTOS_RUNS_LOG;
  if (!path) return;
  const safe = scrubRunLog(record) as Record<string, unknown>;
  let line = `${JSON.stringify(safe)}\n`;
  if (line.length > RUN_LOG_LIMIT) line = `${JSON.stringify(boundRunLog(safe))}\n`;
  await appendFile(path, line, "utf8");
}
