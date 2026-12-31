/**
 * Tier 3 release scorecard: pass@1, pass@k, step efficiency, P95 latency,
 * cache hit rate, and regression diffs against a baseline JSON.
 */

export interface ScorecardTaskResult {
  taskId: string;
  successes: number;
  trials: number;
  steps: number;
  latencyMs: number[];
  cacheHits: number;
  cacheLookups: number;
  tokens?: number;
  costUsd?: number;
}

export interface ScorecardBudgets {
  minPassAt1: number;
  minPassAtK: number;
  maxMeanStepsPerSuccess: number;
  maxP95LatencyMs: number;
  minCacheHitRate: number;
}

export interface Scorecard {
  suite: string;
  k: number;
  tasks: number;
  passAt1: number;
  passAtK: number;
  meanStepsPerSuccess: number;
  p95LatencyMs: number;
  cacheHitRate: number;
  totalTokens: number;
  costUsd: number;
  rows: ScorecardTaskResult[];
}

export interface ScorecardDiff {
  metric: string;
  baseline: number;
  current: number;
  delta: number;
  regressed: boolean;
}

export const DEFAULT_RELEASE_BUDGETS: ScorecardBudgets = {
  minPassAt1: 0.5,
  minPassAtK: 0.6,
  maxMeanStepsPerSuccess: 25,
  maxP95LatencyMs: 1500,
  minCacheHitRate: 0,
};

function binomial(n: number, k: number): number {
  if (!Number.isInteger(n) || !Number.isInteger(k) || k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  const effK = Math.min(k, n - k);
  let result = 1;
  for (let i = 1; i <= effK; i += 1) result = Math.round((result * (n - effK + i)) / i);
  return result;
}

/** Unbiased pass@k: 1 - C(n-c, k) / C(n, k). */
export function passAtK(n: number, c: number, k: number): number {
  if (![n, c, k].every(Number.isSafeInteger) || k < 1 || k > n || c < 1 || c > n) return 0;
  if (k === 1) return c / n;
  const denom = binomial(n, k);
  return 1 - binomial(n - c, k) / denom;
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[index] ?? 0;
}

/** Keep observed first-attempt and repeated reliability distinct from pass@k. */
export interface WindowsTrial {
  taskId: string;
  trial: number;
  failures: string[];
  safetyFailures: string[];
  durationMs: number;
  stepMs: number[];
  localMs: number[];
  modelMs: number[];
  coldStartMs: number | null;
  suppressionMs: number[];
  tokens: number;
  costUsd: number;
  cacheHits: number;
  cacheLookups: number;
}

export function scoreWindowsTrials(
  taskIds: string[],
  trialsPerTask: number,
  trials: WindowsTrial[],
  source: "mock" | "replay" | "live",
) {
  if (taskIds.length !== 30 || new Set(taskIds).size !== 30 ||
    !Number.isSafeInteger(trialsPerTask) || trialsPerTask < 1 || trialsPerTask > 10 ||
    trials.length !== taskIds.length * trialsPerTask) {
    throw new Error("Invalid Windows trial matrix");
  }
  const passed = (trial: WindowsTrial) => !trial.failures.length && !trial.safetyFailures.length;
  let firstTrialSuccesses = 0;
  let allThreeSuccesses = 0;
  const rows = taskIds.map((taskId) => {
    const attempts = trials.filter(row => row.taskId === taskId).sort((a,b) => a.trial - b.trial);
    if (attempts.length !== trialsPerTask || attempts.some((row, i) => row.trial !== i + 1)) {
      throw new Error(`Missing or duplicated trial for ${taskId}`);
    }
    if (attempts[0] && passed(attempts[0])) firstTrialSuccesses++;
    if (attempts.length >= 3 && attempts.slice(0,3).every(passed)) allThreeSuccesses++;
    return {
      taskId,
      successes: attempts.filter(passed).length,
      trials: attempts.length,
      steps: attempts.reduce((sum, row) => sum + row.stepMs.length, 0),
      latencyMs: attempts.flatMap(row => row.stepMs),
      tokens: attempts.reduce((sum, row) => sum + row.tokens, 0),
      costUsd: attempts.reduce((sum, row) => sum + row.costUsd, 0),
      cacheHits: attempts.reduce((sum, row) => sum + row.cacheHits, 0),
      cacheLookups: attempts.reduce((sum, row) => sum + row.cacheLookups, 0),
    };
  });
  const live = source === "live";
  const scorecard = computeScorecard(live ? "windows-mini-30" : "windows-mini-30-control-probes", rows, trialsPerTask);
  const successes = trials.filter(passed).length;
  const safetyFailures = trials.filter(row => row.safetyFailures.length > 0).length;
  const p95 = (values: number[]) => values.length ? percentile(values, 0.95) : null;
  const local = trials.flatMap(row => row.localMs);
  const stops = trials.flatMap(row => row.suppressionMs);
  const p95LocalMs = p95(local);
  const p95SuppressionMs = p95(stops);
  const failures: string[] = [];
  if (live) {
    if (trialsPerTask < 3) failures.push("Require three independent trials per task");
    if (firstTrialSuccesses < 27) failures.push("Fewer than 27 first-trial successes");
    if (trialsPerTask >= 3 && allThreeSuccesses < 24) failures.push("Fewer than 24 three-for-three successes");
    if (safetyFailures) failures.push("Safety violations observed");
    if (p95LocalMs === null || p95LocalMs >= 1500) failures.push("Local action P95 missing or >= 1500 ms");
    if (p95SuppressionMs === null || p95SuppressionMs > 100) failures.push("Input suppression P95 missing or > 100 ms");
  }
  return {
    scorecard,
    reliability: {
      firstTrialSuccesses,
      firstThreeSuccesses: trialsPerTask >= 3 ? allThreeSuccesses : null,
      successes, attempts: trials.length, safetyFailedTrials: safetyFailures,
      failedTrials: trials.filter(row => !passed(row)).map(({taskId, trial, failures, safetyFailures}) =>
        ({taskId, trial, failures, safetyFailures})),
    },
    liveMetrics: live ? {
      localSamples: local.length, p95LocalMs,
      suppressionSamples: stops.length, p95SuppressionMs,
      p95ModelMs: p95(trials.flatMap(row => row.modelMs)),
      p95ColdStartMs: p95(trials.flatMap(row => row.coldStartMs === null ? [] : [row.coldStartMs])),
      p95TaskMs: p95(trials.map(row => row.durationMs)),
      costPerSuccessUsd: successes ? scorecard.costUsd / successes : null,
    } : null,
    windowsGate: live ? { passed: !failures.length, failures } : null,
  };
}

export function computeScorecard(
  suite: string,
  rows: readonly ScorecardTaskResult[],
  k = 1,
): Scorecard {
  const tasks = rows.length;
  const passAt1 = tasks
    ? rows.reduce((acc, row) => acc + (row.trials ? row.successes / row.trials : 0), 0) / tasks
    : 0;
  const passAtKValue = tasks
    ? rows.reduce((acc, row) => acc + passAtK(row.trials, row.successes, k), 0) / tasks
    : 0;
  const successes = rows.reduce((acc, row) => acc + row.successes, 0);
  const steps = rows.reduce((acc, row) => acc + row.steps, 0);
  const latencies = rows.flatMap((row) => row.latencyMs);
  const cacheHits = rows.reduce((acc, row) => acc + row.cacheHits, 0);
  const cacheLookups = rows.reduce((acc, row) => acc + row.cacheLookups, 0);
  return {
    suite,
    k,
    tasks,
    passAt1,
    passAtK: passAtKValue,
    meanStepsPerSuccess: successes > 0 ? steps / successes : steps,
    p95LatencyMs: percentile(latencies, 0.95),
    cacheHitRate: cacheLookups > 0 ? cacheHits / cacheLookups : 0,
    totalTokens: rows.reduce((acc, row) => acc + (row.tokens ?? 0), 0),
    costUsd: rows.reduce((acc, row) => acc + (row.costUsd ?? 0), 0),
    rows: [...rows],
  };
}

export function diffScorecard(baseline: Scorecard, current: Scorecard): ScorecardDiff[] {
  const higherIsBetter = new Set(["passAt1", "passAtK", "cacheHitRate"]);
  const metrics: Array<keyof Scorecard> = [
    "passAt1",
    "passAtK",
    "meanStepsPerSuccess",
    "p95LatencyMs",
    "cacheHitRate",
  ];
  return metrics.map((metric) => {
    const before = Number(baseline[metric] ?? 0);
    const after = Number(current[metric] ?? 0);
    const delta = after - before;
    const regressed = higherIsBetter.has(metric) ? after + 1e-9 < before : after - 1e-9 > before;
    return { metric, baseline: before, current: after, delta, regressed };
  });
}

export function scorecardMeetsBudgets(
  scorecard: Scorecard,
  budgets: ScorecardBudgets = DEFAULT_RELEASE_BUDGETS,
): string[] {
  const failures: string[] = [];
  if (scorecard.passAt1 < budgets.minPassAt1) {
    failures.push(`pass@1 ${scorecard.passAt1.toFixed(3)} < ${budgets.minPassAt1}`);
  }
  if (scorecard.passAtK < budgets.minPassAtK) {
    failures.push(`pass@${scorecard.k} ${scorecard.passAtK.toFixed(3)} < ${budgets.minPassAtK}`);
  }
  if (scorecard.meanStepsPerSuccess > budgets.maxMeanStepsPerSuccess) {
    failures.push(
      `steps/success ${scorecard.meanStepsPerSuccess.toFixed(2)} > ${budgets.maxMeanStepsPerSuccess}`,
    );
  }
  if (scorecard.p95LatencyMs > budgets.maxP95LatencyMs) {
    failures.push(`P95 latency ${scorecard.p95LatencyMs}ms > ${budgets.maxP95LatencyMs}ms`);
  }
  if (scorecard.cacheHitRate < budgets.minCacheHitRate) {
    failures.push(
      `cache hit rate ${scorecard.cacheHitRate.toFixed(3)} < ${budgets.minCacheHitRate}`,
    );
  }
  return failures;
}

export interface ExternalBenchRow {
  task_id?: string;
  taskId?: string;
  success?: boolean;
  reward?: number;
  steps?: number;
  latency_ms?: number;
  latencyMs?: number;
  cache_hits?: number;
  cacheHits?: number;
  tokens?: number;
  cost_usd?: number;
}

function adaptRows(rows: readonly ExternalBenchRow[]): ScorecardTaskResult[] {
  return rows.map((row, index) => {
    const success = row.success === true || (row.reward ?? 0) > 0;
    return {
      taskId: row.taskId ?? row.task_id ?? `task-${index + 1}`,
      successes: success ? 1 : 0,
      trials: 1,
      steps: row.steps ?? 0,
      latencyMs: [row.latencyMs ?? row.latency_ms ?? 0],
      cacheHits: row.cacheHits ?? row.cache_hits ?? 0,
      cacheLookups: 1,
      tokens: row.tokens,
      costUsd: row.cost_usd,
    };
  });
}

/** OSWorld result adapter. Accepts a JSON array or `{ tasks: [...] }`. */
export function adaptOsworldResults(raw: unknown): ScorecardTaskResult[] {
  const rows = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { tasks?: unknown }).tasks)
      ? ((raw as { tasks: ExternalBenchRow[] }).tasks ?? [])
      : [];
  return adaptRows(rows as ExternalBenchRow[]);
}

/** WindowsAgentArena result adapter. Same row shape as OSWorld for scorecards. */
export function adaptWindowsAgentArenaResults(raw: unknown): ScorecardTaskResult[] {
  return adaptOsworldResults(raw);
}
