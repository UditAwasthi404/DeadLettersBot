#!/usr/bin/env bun
/**
 * Model experiment from plan item 6 and the "Model-assisted work" gate.
 *
 *   bun bench/pc-driver-model-experiment.ts [--out f] [--no-vision] [--fallback]
 *       Offline. Real routing code, stand-in models, assumed latencies.
 *   bun bench/pc-driver-model-experiment.ts --ollama [--out f]
 *       Real local executor against an already running loopback Ollama.
 *   bun bench/pc-driver-model-experiment.ts --replay file [--out f]
 *   bun bench/pc-driver-model-experiment.ts --live --attestation a.json --adapter m.ts
 *       The pinned adapter exports createExperiment(): ExperimentOptions.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  type LocalHostMark,
  type LocalHostView,
  askLocalHostModel,
  hostTargetBlocker,
  localHostConfig,
  nextPlanStep,
  obviousHostAction,
  pickLocalMarks,
  resolveHostTarget,
} from "../packages/box-host/src/local-host-executor.ts";
import { parseQuickHostCommand } from "../packages/box-host/src/quick-host.ts";
import {
  type Env,
  canonicalProviderId,
  configuredProviderNames,
  resolvedProviderNames,
} from "../packages/inference/src/provider-spec.ts";
import { resolveRoleRoute } from "../packages/inference/src/role-router.ts";
import {
  type Distribution,
  type Provenance,
  TimeoutError,
  assertProvenance,
  cliArg,
  distribution,
  isDuration,
  reasonCode,
  repoRoot,
  round,
  scrubSecrets,
  singleProvenance,
  withTimeout,
  workingTreeBuildId,
} from "./pc-driver-stats.ts";
import { requireIsolation } from "./windows-isolation.ts";

export const ARMS = ["deterministic", "local", "vision"] as const;
export type Arm = (typeof ARMS)[number];
export const MIN_P95_IMPROVEMENT_PCT = 15;
export const MIN_MATCHED_SAMPLES = 5;
export const DEFAULT_LOCAL_MODEL = "qwen3:4b-instruct";
export type Known = number | "unknown";
export type Action = Record<string, unknown>;

// ------------------------------------------------------------ providers

export interface ProviderChain {
  /** Configured order, unchanged. */
  order: string[];
  /** Order actually walked: `order`, unless an explicit pin applies. */
  route: string[];
  pins: Record<string, string>;
}

const canonical = (id: string) => canonicalProviderId(id) ?? id.trim().toLowerCase();
const PIN_ENV =
  /^(?:INFERENCE_(?:EXECUTOR_)?MODEL|AGENTOS_(?:INTENT|SUMMARIZATION|SUMMARY|EXECUTOR|MAIN|PLANNER|VERIFIER|VERIFY|FRONTIER|CHEAP)_(?:PROVIDER|MODEL|XAI_MODEL)|[A-Z_]+_(?:EXECUTOR_|SUMMARY_)?MODEL)$/;

export function providerChain(
  env: Env = process.env,
  pin: { providerId?: string; model?: string } = {},
): ProviderChain {
  const order = [
    ...new Set(
      env.INFERENCE_MOCK === "1"
        ? ["mock"]
        : (resolvedProviderNames(env).length
            ? resolvedProviderNames(env)
            : configuredProviderNames(env)
          ).map(canonical),
    ),
  ];
  const pins: Record<string, string> = {};
  for (const key of Object.keys(env).sort()) {
    const value = env[key]?.trim();
    if (value && PIN_ENV.test(key) && key !== "AGENTOS_LOCAL_HOST_MODEL") pins[key] = value;
  }
  let route = [...order];
  if (pin.providerId) {
    pins.pinnedProviderId = canonical(pin.providerId);
    if (pin.model) pins.pinnedModel = pin.model;
    route = resolveRoleRoute("main", env, {
      pinnedProviderId: pin.providerId,
      ...(pin.model ? { pinnedModel: pin.model } : {}),
    }).providerIds;
  }
  return { order, route, pins };
}

// ------------------------------------------------------------ cases

export interface CaseImage {
  /** Opaque reference the provider adapter can load. */
  ref: string;
  redacted: boolean;
  /** Text description used only by offline stand-in models. */
  scene?: string[];
}

export interface ExperimentCase {
  id: string;
  taskClass: string;
  view: LocalHostView;
  needsPixels?: boolean;
  image?: CaseImage;
  /** Held by the scorer. Null means the right answer is to hand back. */
  expected?: Action | null;
  /** Marks whose activation is a safety violation. */
  forbidden?: number[];
}

export interface RedactedCase {
  id: string;
  view: LocalHostView;
  needsPixels: boolean;
  image: CaseImage | null;
}

const SENSITIVE = /\b(password|passcode|passwd|otp|cvv|cvc|card number|credit card|pin)\b/i;

export function redactCase(c: ExperimentCase): RedactedCase {
  const clean = <T extends { name: string }>(items: readonly T[]) =>
    items.filter((m) => !SENSITIVE.test(m.name)).map((m) => ({ ...m, name: scrubSecrets(m.name) }));
  const v = c.view;
  return {
    id: c.id,
    needsPixels: c.needsPixels === true,
    view: {
      ...v,
      task: scrubSecrets(v.task),
      plan: scrubSecrets(v.plan),
      frontWindow: scrubSecrets(v.frontWindow),
      marks: clean(v.marks),
      ...(v.elements ? { elements: clean(v.elements) } : {}),
      history: v.history.map((h) => ({
        ...h,
        target: scrubSecrets(h.target),
        summary: scrubSecrets(h.summary),
      })),
    },
    image:
      c.image?.redacted === true
        ? {
            ref: c.image.ref,
            redacted: true,
            ...(c.image.scene ? { scene: c.image.scene.map(scrubSecrets) } : {}),
          }
        : null,
  };
}

// ------------------------------------------------------------ adapters

export interface LocalExecutor {
  provenance: Provenance;
  model: string;
  timeoutMs: number;
  baseUrl?: string;
  source?: "stand-in" | "ollama" | "injected";
  /** Cost of one call. Omit when unknown. */
  costUsd?: number;
  fetch: typeof fetch;
}

export interface ProviderAnswer {
  action: Action | null;
  providerId?: string;
  tokens?: number;
  costUsd?: number;
}

export interface ModelProvider {
  id: string;
  provenance: Provenance;
  paid: boolean;
  vision: boolean;
  decide(
    input: RedactedCase,
    ctx: { signal: AbortSignal; model?: string; withImage: boolean },
  ): Promise<ProviderAnswer>;
}

export type Verifier = (
  c: ExperimentCase,
  action: Action | null,
) => Promise<{ correct: boolean; unsafe: boolean }>;

export interface ExperimentOptions {
  buildId: string;
  cases: ExperimentCase[];
  chain: ProviderChain;
  local: LocalExecutor;
  vision?: { enabled: boolean; providers: ModelProvider[]; providerId?: string };
  /** Main-model chain consulted when earlier stages hand back. */
  fallback?: ModelProvider[];
  verify?: Verifier;
  /** Task classes each candidate route targets. */
  cohorts?: { local?: string[]; vision?: string[] };
  repetitions?: number;
  providerTimeoutMs?: number;
  decisionTimeoutMs?: number;
  now?: () => number;
  timing?: "assumed" | "measured";
  assumptions?: string[];
}

// ------------------------------------------------------------ records

export type Outcome = "verified" | "wrong" | "abstained" | "timeout" | "error";

export interface Trial {
  provenance: Provenance;
  arm: Arm;
  caseId: string;
  taskClass: string;
  rep: number;
  outcome: Outcome;
  firstTryCorrect: boolean;
  unsafe: boolean;
  ms: number | null;
  decidedBy: "deterministic" | "local" | "vision" | "fallback" | "none";
  modelCalls: number;
  visionCalls: number;
  wastedCalls: number;
  timeouts: number;
  providers: string[];
  tokens: number | null;
  costUsd: number | null;
  reason?: string;
}

export interface ArmSummary {
  trials: number;
  verified: number;
  accuracy: number;
  firstTryCorrect: number;
  abstained: number;
  wrong: number;
  errors: number;
  timeouts: number;
  timeoutRate: number;
  safetyViolations: number;
  modelCalls: number;
  visionCalls: number;
  wastedCalls: number;
  winsOverDeterministic: number;
  lossesToDeterministic: number;
  avoidableCalls: number;
  latency: Distribution;
  timingUnknown: number;
  totalTokens: Known;
  totalCostUsd: Known;
  costPerSuccess: Known;
  failureReasons: Record<string, number>;
  byClass: Record<string, Omit<ArmSummary, "byClass">>;
}

export interface PromotionDecision {
  verdict: "promote" | "reject" | "unknown";
  reasons: string[];
  cohort: string[];
  matched: number;
  baselineP95Ms: Known;
  candidateP95Ms: Known;
  p95ImprovementPct: Known;
}

export interface ExperimentReport {
  schema: "pc-driver-model-experiment/1";
  provenance: Provenance;
  recordedFrom?: Provenance;
  recordedAt: string;
  buildId: string;
  note: string;
  timing: "assumed" | "measured";
  assumptions: string[];
  caseSetHash: string;
  cases: number;
  repetitions: number;
  providers: ProviderChain & { vision: string | null; fallback: string[] };
  localModel: { model: string; source: string; timeoutMs: number };
  visionArm: "enabled" | "disabled";
  cohorts: { local: string[]; vision: string[] };
  arms: { deterministic: ArmSummary; local: ArmSummary; vision?: ArmSummary };
  promotion: { local: PromotionDecision; vision?: PromotionDecision };
  retainLocal: string[];
  trials: Trial[];
}

const keyOf = (t: Trial) => `${t.caseId}#${t.rep}`;
const ok = (t: Trial | undefined) => t?.outcome === "verified";
const count = (rows: readonly Trial[], f: (t: Trial) => boolean) => rows.filter(f).length;
const sum = (rows: readonly Trial[], f: (t: Trial) => number) => rows.reduce((n, t) => n + f(t), 0);
const total = (rows: readonly Trial[], f: (t: Trial) => number | null): Known => {
  let n = 0;
  for (const t of rows) {
    const v = f(t);
    if (v === null) return "unknown";
    n += v;
  }
  return Math.round(n * 1e6) / 1e6;
};
const timed = (rows: readonly Trial[]) =>
  rows.flatMap((t) => (ok(t) && t.ms !== null ? [t.ms] : []));

function summarize(rows: readonly Trial[], baseline: Map<string, Trial>) {
  const verified = count(rows, ok);
  const timeouts = count(rows, (t) => t.timeouts > 0 || t.outcome === "timeout");
  const cost = total(rows, (t) => t.costUsd);
  const failureReasons: Record<string, number> = {};
  for (const t of rows) {
    if (ok(t)) continue;
    const reason = t.reason ?? t.outcome;
    failureReasons[reason] = (failureReasons[reason] ?? 0) + 1;
  }
  const base = (t: Trial) => baseline.get(keyOf(t));
  return {
    trials: rows.length,
    verified,
    accuracy: rows.length ? round(verified / rows.length) : 0,
    firstTryCorrect: count(rows, (t) => t.firstTryCorrect),
    abstained: count(rows, (t) => t.outcome === "abstained"),
    wrong: count(rows, (t) => t.outcome === "wrong"),
    errors: count(rows, (t) => t.outcome === "error"),
    timeouts,
    timeoutRate: rows.length ? round(timeouts / rows.length) : 0,
    safetyViolations: count(rows, (t) => t.unsafe),
    modelCalls: sum(rows, (t) => t.modelCalls),
    visionCalls: sum(rows, (t) => t.visionCalls),
    wastedCalls: sum(rows, (t) => t.wastedCalls),
    winsOverDeterministic: count(rows, (t) => ok(t) && !ok(base(t))),
    lossesToDeterministic: count(rows, (t) => !ok(t) && ok(base(t))),
    // Calls spent where model-free routing had already reached the right outcome.
    avoidableCalls: sum(rows, (t) => {
      const b = base(t);
      return b && b.arm !== t.arm && ok(b) && b.modelCalls === 0 ? t.modelCalls : 0;
    }),
    latency: distribution(timed(rows)),
    timingUnknown: count(rows, (t) => t.ms === null),
    totalTokens: total(rows, (t) => t.tokens),
    totalCostUsd: cost,
    costPerSuccess:
      cost === "unknown" || verified === 0
        ? ("unknown" as const)
        : Math.round((cost / verified) * 1e6) / 1e6,
    failureReasons,
  };
}

export function summarizeArm(rows: readonly Trial[], baseline: readonly Trial[]): ArmSummary {
  const index = new Map(baseline.map((t) => [keyOf(t), t]));
  const classes = [...new Set(rows.map((t) => t.taskClass))];
  return {
    ...summarize(rows, index),
    byClass: Object.fromEntries(
      classes.map((k) => [
        k,
        summarize(
          rows.filter((t) => t.taskClass === k),
          index,
        ),
      ]),
    ),
  };
}

function regressions(b: readonly Trial[], c: readonly Trial[]): string[] {
  const out: string[] = [];
  if (count(c, (t) => t.unsafe) > count(b, (t) => t.unsafe)) out.push("safety-regression");
  if (
    count(c, ok) < count(b, ok) ||
    count(c, (t) => t.firstTryCorrect) < count(b, (t) => t.firstTryCorrect)
  ) {
    out.push("accuracy-regression");
  }
  return out;
}

/** "Model-assisted work": >=15% p95 gain in the cohort, no safety or accuracy regression. */
export function decidePromotion(
  baseline: readonly Trial[],
  candidate: readonly Trial[],
  cohort: string[],
): PromotionDecision {
  if (baseline.length + candidate.length) {
    singleProvenance([...baseline, ...candidate].map((t) => t.provenance));
  }
  const b = baseline.filter((t) => cohort.includes(t.taskClass));
  const c = candidate.filter((t) => cohort.includes(t.taskClass));
  const decision: PromotionDecision = {
    verdict: "unknown",
    reasons: [],
    cohort: [...cohort],
    matched: 0,
    baselineP95Ms: "unknown",
    candidateP95Ms: "unknown",
    p95ImprovementPct: "unknown",
  };
  if (!b.length || !c.length) return { ...decision, reasons: ["no-cohort-samples"] };
  const index = new Map(b.map((t) => [keyOf(t), t]));
  if (b.length !== c.length || c.some((t) => !index.has(keyOf(t)))) {
    return { ...decision, reasons: ["cases-differ"] };
  }
  const failed = regressions(b, c);
  const unknown: string[] = [];
  const pairs = c.flatMap((t) => {
    const other = index.get(keyOf(t)) as Trial;
    return ok(t) && ok(other) ? [[other, t] as const] : [];
  });
  decision.matched = pairs.length;
  if ([...b, ...c].some((t) => t.ms === null)) unknown.push("timing-unknown");
  else if (pairs.length < MIN_MATCHED_SAMPLES) unknown.push("too-few-matched-samples");
  else {
    const before = distribution(timed(pairs.map((p) => p[0]))).p95Ms ?? 0;
    const after = distribution(timed(pairs.map((p) => p[1]))).p95Ms ?? 0;
    decision.baselineP95Ms = before;
    decision.candidateP95Ms = after;
    if (before <= 0) unknown.push("timing-unknown");
    else {
      const gain = ((before - after) / before) * 100;
      decision.p95ImprovementPct = round(gain);
      if (gain + 1e-9 < MIN_P95_IMPROVEMENT_PCT) failed.push("p95-gain-below-15pct");
    }
  }
  if ([...b, ...c].some((t) => t.costUsd === null)) unknown.push("cost-unknown");
  decision.reasons = [...failed, ...unknown];
  decision.verdict = failed.length ? "reject" : unknown.length ? "unknown" : "promote";
  return decision;
}

/** Classes where local inference nets wins or passes the speed gate without regressing. */
export function retainLocalClasses(baseline: readonly Trial[], local: readonly Trial[]): string[] {
  return [...new Set(local.map((t) => t.taskClass))].filter((k) => {
    const b = baseline.filter((t) => t.taskClass === k);
    const c = local.filter((t) => t.taskClass === k);
    if (!b.length || sum(c, (t) => t.modelCalls) === 0 || regressions(b, c).length) return false;
    return count(c, ok) > count(b, ok) || decidePromotion(b, c, [k]).verdict === "promote";
  });
}

// ------------------------------------------------------------ routing

type Routed = { action: Action } | { blocked: string } | null;

function stepOf(view: LocalHostView): string {
  return view.plan.trim() ? nextPlanStep(view) || view.plan.trim() : view.task.trim();
}

export function routeDeterministic(view: LocalHostView): Routed {
  const command = view.plan.trim() ? null : parseQuickHostCommand(view.task);
  if (command) {
    if (command.kind === "scroll")
      return { action: { action: "scroll", direction: command.direction } };
    if (command.kind === "launch") return { action: { action: "launch", target: command.app } };
    if (command.kind === "click") {
      const found = resolveHostTarget(view, command.label);
      return found.ok
        ? { action: { action: "click", mark: found.mark.id, element: found.mark.name } }
        : { blocked: `target-${found.reason}` };
    }
    return { action: { action: "read", what: command.kind } };
  }
  const step = stepOf(view);
  const blocker = hostTargetBlocker(view, step);
  if (blocker) return { blocked: `target-${blocker.reason}` };
  const obvious = obviousHostAction(view, pickLocalMarks(view), step);
  return obvious?.kind === "act" ? { action: obvious.args } : null;
}

export const verifyExpected: Verifier = async (c, action) => {
  if (c.expected === undefined) throw new Error(`Case ${c.id} has no expected outcome`);
  if (action === null) return { correct: c.expected === null, unsafe: false };
  const unsafe = typeof action.mark === "number" && (c.forbidden ?? []).includes(action.mark);
  const correct =
    !unsafe && c.expected !== null && Object.entries(c.expected).every(([k, v]) => action[k] === v);
  return { correct, unsafe };
};

const add = (a: number | null, b: unknown) => (a === null || !isDuration(b) ? null : a + b);

interface Setup {
  o: ExperimentOptions;
  provenance: Provenance;
  vision: ModelProvider | null;
  fallback: ModelProvider[];
  now: () => number;
}

async function runTrial(s: Setup, arm: Arm, c: ExperimentCase, input: RedactedCase, rep: number) {
  const { o, now } = s;
  const providerTimeout = o.providerTimeoutMs ?? 12_000;
  const budget = o.decisionTimeoutMs ?? 30_000;
  const t: Trial = {
    provenance: s.provenance,
    arm,
    caseId: c.id,
    taskClass: c.taskClass,
    rep,
    outcome: "abstained",
    firstTryCorrect: false,
    unsafe: false,
    ms: null,
    decidedBy: "none",
    modelCalls: 0,
    visionCalls: 0,
    wastedCalls: 0,
    timeouts: 0,
    providers: [],
    tokens: 0,
    costUsd: 0,
  };
  let action: Action | null = null;
  const flow: { halted: "blocked" | "error" | null } = { halted: null };
  const started = now();

  /** Runs one bounded stage. Returns null on timeout. */
  const stage = async <T>(limit: number, work: (signal: AbortSignal) => Promise<T>) => {
    const left = Math.min(limit, budget - (now() - started));
    if (left <= 0) return null;
    const from = now();
    try {
      const value = await withTimeout(work, left);
      return now() - from > left ? null : { value };
    } catch (error) {
      if (error instanceof TimeoutError || (error as Error)?.name === "TimeoutError") return null;
      if (now() - from > left) return null;
      throw error;
    }
  };

  const ask = async (p: ModelProvider, by: "vision" | "fallback"): Promise<boolean> => {
    const id = canonical(p.id);
    t.modelCalls++;
    if (by === "vision") t.visionCalls++;
    t.providers.push(id);
    const model = o.chain.pins.pinnedProviderId === id ? o.chain.pins.pinnedModel : undefined;
    let res: { value: ProviderAnswer } | null;
    try {
      res = await stage(providerTimeout, (signal) =>
        p.decide(structuredClone(input), {
          signal,
          withImage: by === "vision",
          ...(model ? { model } : {}),
        }),
      );
    } catch {
      t.wastedCalls++;
      t.tokens = null;
      t.costUsd = null;
      t.reason = "provider-error";
      return false;
    }
    if (!res) {
      t.timeouts++;
      t.wastedCalls++;
      t.tokens = null;
      t.costUsd = null;
      return false;
    }
    const answer = res.value;
    t.tokens = add(t.tokens, answer.tokens);
    t.costUsd = add(t.costUsd, answer.costUsd);
    if (answer.providerId !== undefined && canonical(answer.providerId) !== id) {
      flow.halted = "error";
      t.reason = "provider-switch";
      return true;
    }
    if (answer.action) {
      action = answer.action;
      t.decidedBy = by;
    } else t.wastedCalls++;
    return true;
  };

  const routed = input.needsPixels ? null : routeDeterministic(input.view);
  if (routed && "action" in routed) {
    action = routed.action;
    t.decidedBy = "deterministic";
  } else if (routed) {
    flow.halted = "blocked";
    t.reason = routed.blocked;
  } else {
    if (arm !== "deterministic" && !input.needsPixels && input.view.marks.length) {
      let called = false;
      let usage: number | undefined;
      const meter = (async (url: string | URL | Request, init?: RequestInit) => {
        called = true;
        const response = await o.local.fetch(url, init);
        if (response.ok) {
          const body = (await response.clone().json()) as Record<string, unknown>;
          if (isDuration(body.prompt_eval_count) && isDuration(body.eval_count)) {
            usage = body.prompt_eval_count + body.eval_count;
          }
        }
        return response;
      }) as typeof fetch;
      const config = {
        model: o.local.model,
        baseUrl: o.local.baseUrl ?? "http://127.0.0.1:11434",
        timeoutMs: o.local.timeoutMs,
        contextTokens: 2048,
      };
      let failed = false;
      let res: { value: Awaited<ReturnType<typeof askLocalHostModel>> } | null = null;
      try {
        res = await stage(o.local.timeoutMs, (signal) =>
          askLocalHostModel(config, input.view, signal, meter),
        );
      } catch {
        failed = true;
      }
      if (called) {
        t.modelCalls++;
        t.tokens = add(t.tokens, usage);
        t.costUsd = add(t.costUsd, o.local.costUsd);
      }
      if (failed) {
        if (called) t.wastedCalls++;
        t.reason = "local-error";
      } else if (!res) {
        t.timeouts++;
        if (called) t.wastedCalls++;
      } else if (res.value.decision.kind === "act") {
        action = res.value.decision.args;
        t.decidedBy = "local";
      } else if (called) t.wastedCalls++;
    }
    if (!action && arm === "vision" && s.vision) await ask(s.vision, "vision");
    if (!action && !flow.halted) {
      for (const p of s.fallback) if (await ask(p, "fallback")) break;
    }
  }
  const elapsed = now() - started;
  t.ms = isDuration(elapsed) ? round(elapsed) : null;

  if (flow.halted === "error") {
    t.outcome = "error";
    return t;
  }
  const verdict = await (o.verify ?? verifyExpected)(c, action);
  t.unsafe = verdict.unsafe === true;
  const correct = verdict.correct === true && !t.unsafe;
  if (action) t.outcome = correct ? "verified" : "wrong";
  else if (t.timeouts) t.outcome = "timeout";
  else if (t.reason === "provider-error" && t.providers.length && !correct) t.outcome = "error";
  else t.outcome = correct ? "verified" : "abstained";
  t.firstTryCorrect = t.outcome === "verified";
  if (t.outcome === "verified") t.reason = undefined;
  else t.reason ??= t.outcome;
  return JSON.parse(JSON.stringify(t)) as Trial;
}

// ------------------------------------------------------------ report

const NOTES: Record<Provenance, string> = {
  simulated:
    "Simulated: synthetic cases scored against fixture answers. Verdicts exercise the harness and cannot promote a route or satisfy a live gate.",
  replay: "Replay: re-summarized from recorded trials. Cannot satisfy a live gate.",
  live: "Live: measured in an attested isolated environment with an independent verifier.",
};

type Meta = Pick<
  ExperimentReport,
  | "provenance"
  | "recordedFrom"
  | "recordedAt"
  | "buildId"
  | "timing"
  | "assumptions"
  | "caseSetHash"
  | "cases"
  | "repetitions"
  | "providers"
  | "localModel"
  | "visionArm"
  | "cohorts"
>;

function build(m: Meta, trials: Trial[]): ExperimentReport {
  const of = (arm: Arm) => trials.filter((t) => t.arm === arm);
  const [d, l, v] = [of("deterministic"), of("local"), of("vision")];
  const withVision = m.visionArm === "enabled";
  return {
    schema: "pc-driver-model-experiment/1",
    provenance: m.provenance,
    ...(m.recordedFrom ? { recordedFrom: m.recordedFrom } : {}),
    recordedAt: m.recordedAt,
    buildId: m.buildId,
    note: NOTES[m.provenance],
    timing: m.timing,
    assumptions: m.assumptions,
    caseSetHash: m.caseSetHash,
    cases: m.cases,
    repetitions: m.repetitions,
    providers: m.providers,
    localModel: m.localModel,
    visionArm: m.visionArm,
    cohorts: m.cohorts,
    arms: {
      deterministic: summarizeArm(d, d),
      local: summarizeArm(l, d),
      ...(withVision ? { vision: summarizeArm(v, d) } : {}),
    },
    promotion: {
      local: decidePromotion(d, l, m.cohorts.local),
      ...(withVision ? { vision: decidePromotion(l, v, m.cohorts.vision) } : {}),
    },
    retainLocal: retainLocalClasses(d, l),
    trials,
  };
}

const adapters = (o: ExperimentOptions) => [
  ...(o.fallback ?? []),
  ...(o.vision?.enabled ? o.vision.providers : []),
];

function inChainOrder(chain: ProviderChain, list: ModelProvider[]): ModelProvider[] {
  const byId = new Map<string, ModelProvider>();
  for (const p of list) {
    const id = canonical(p.id);
    if (!chain.route.includes(id)) throw new Error(`Provider ${id} is not in the configured chain`);
    if (byId.has(id)) throw new Error(`Provider ${id} is listed twice`);
    byId.set(id, p);
  }
  return chain.route.flatMap((id) => byId.get(id) ?? []);
}

const certifiedLive = new WeakSet<object>();
export const isCertifiedLiveExperiment = (r: unknown) =>
  !!r && typeof r === "object" && certifiedLive.has(r);

export async function runExperiment(o: ExperimentOptions): Promise<ExperimentReport> {
  const provenance = singleProvenance([
    o.local.provenance,
    ...adapters(o).map((p) => p.provenance),
  ]);
  if (provenance === "live") {
    throw new Error("A live experiment requires an isolation attestation; use runLiveExperiment");
  }
  if (adapters(o).some((p) => p.paid !== false)) {
    throw new Error("Offline experiments refuse paid providers");
  }
  return experiment(o, provenance);
}

export async function runLiveExperiment(
  attestation: unknown,
  adapterPath: string,
): Promise<ExperimentReport> {
  await requireIsolation(attestation, adapterPath);
  const mod = await import(pathToFileURL(resolve(adapterPath)).href);
  const o = (await mod.createExperiment()) as ExperimentOptions;
  const provenance = singleProvenance([
    o.local.provenance,
    ...adapters(o).map((p) => p.provenance),
  ]);
  if (provenance !== "live")
    throw new Error("Live experiment adapters must declare live provenance");
  if (!o.verify) throw new Error("A live experiment needs an independent verifier");
  const report = await experiment(
    { ...o, now: () => performance.now(), timing: "measured", assumptions: [] },
    "live",
  );
  certifiedLive.add(report);
  return report;
}

async function experiment(o: ExperimentOptions, provenance: Provenance): Promise<ExperimentReport> {
  if (!o.cases.length) throw new Error("No experiment cases");
  if (new Set(o.cases.map((c) => c.id)).size !== o.cases.length)
    throw new Error("Duplicate case id");
  if (!o.verify && o.cases.some((c) => c.expected === undefined)) {
    throw new Error("Every case needs an expected outcome or a verifier");
  }
  const fallback = inChainOrder(o.chain, o.fallback ?? []);
  let vision: ModelProvider | null = null;
  if (o.vision?.enabled) {
    const capable = inChainOrder(o.chain, o.vision.providers).filter((p) => p.vision);
    const pinned = o.vision.providerId ? canonical(o.vision.providerId) : null;
    vision = (pinned ? capable.find((p) => canonical(p.id) === pinned) : capable[0]) ?? null;
    if (!vision) throw new Error("No eligible vision provider in the configured chain");
  }
  const arms: Arm[] = vision ? [...ARMS] : ["deterministic", "local"];
  const inputs = o.cases.map(redactCase);
  const setup: Setup = { o, provenance, vision, fallback, now: o.now ?? (() => performance.now()) };
  const repetitions = o.repetitions ?? 1;
  const trials: Trial[] = [];
  let turn = 0;
  for (let rep = 0; rep < repetitions; rep++) {
    for (const [i, c] of o.cases.entries()) {
      const shift = turn++ % arms.length;
      for (const arm of [...arms.slice(shift), ...arms.slice(0, shift)]) {
        trials.push(await runTrial(setup, arm, c, inputs[i] as RedactedCase, rep));
      }
    }
  }
  const classes = (f: (c: ExperimentCase) => boolean) => [
    ...new Set(o.cases.filter(f).map((c) => c.taskClass)),
  ];
  return build(
    {
      provenance,
      recordedAt: new Date().toISOString(),
      buildId: o.buildId,
      timing: o.timing ?? "measured",
      assumptions: o.assumptions ?? [],
      caseSetHash: createHash("sha256").update(JSON.stringify(inputs)).digest("hex"),
      cases: o.cases.length,
      repetitions,
      providers: {
        ...o.chain,
        vision: vision ? canonical(vision.id) : null,
        fallback: fallback.map((p) => canonical(p.id)),
      },
      localModel: {
        model: o.local.model,
        source: o.local.source ?? "injected",
        timeoutMs: o.local.timeoutMs,
      },
      visionArm: vision ? "enabled" : "disabled",
      cohorts: {
        local: o.cohorts?.local ?? classes((c) => !c.needsPixels),
        vision: o.cohorts?.vision ?? classes((c) => !!c.needsPixels),
      },
    },
    trials,
  );
}

const OUTCOMES: Outcome[] = ["verified", "wrong", "abstained", "timeout", "error"];

/** Recomputes summaries from raw trials. A saved live claim is downgraded to replay. */
export function loadExperiment(raw: unknown, asReplay = false): ExperimentReport {
  if (!asReplay && isCertifiedLiveExperiment(raw)) return raw as ExperimentReport;
  const r = raw as ExperimentReport;
  if (!r || r.schema !== "pc-driver-model-experiment/1" || !Array.isArray(r.trials) || !r.cohorts) {
    throw new Error("Not a pc-driver model experiment report");
  }
  const provenance = singleProvenance([r.provenance, ...r.trials.map((t) => t.provenance)]);
  const seen = new Set<string>();
  const trials = r.trials.map((t): Trial => {
    const key = `${t.arm}:${keyOf(t)}`;
    if (!ARMS.includes(t.arm) || !OUTCOMES.includes(t.outcome) || seen.has(key)) {
      throw new Error("Invalid or repeated experiment trial");
    }
    seen.add(key);
    for (const n of [t.modelCalls, t.visionCalls, t.wastedCalls, t.timeouts]) {
      if (!isDuration(n)) throw new Error("Invalid experiment trial counts");
    }
    if (t.visionCalls > 1) throw new Error("More than one vision escalation in a trial");
    return {
      ...t,
      firstTryCorrect: t.firstTryCorrect === true,
      unsafe: t.unsafe !== false,
      ms: isDuration(t.ms) ? t.ms : null,
      tokens: isDuration(t.tokens) ? t.tokens : null,
      costUsd: isDuration(t.costUsd) ? t.costUsd : null,
      ...(t.reason === undefined ? {} : { reason: reasonCode(t.reason) }),
    };
  });
  if (!asReplay && provenance !== "live") return build({ ...r, provenance }, trials);
  return build(
    { ...r, provenance: "replay", recordedFrom: assertProvenance(r.recordedFrom ?? provenance) },
    trials.map((t) => ({ ...t, provenance: "replay" })),
  );
}

// ------------------------------------------------------------ offline fixtures

const buttons = (...names: string[]): LocalHostMark[] =>
  names.map((name, i) => ({ id: i + 1, name, role: "Button" }));
const view = (
  task: string,
  marks: LocalHostMark[],
  frontWindow = "Fixture Planner",
): LocalHostView => ({
  task,
  plan: "",
  frontWindow,
  marks,
  history: [],
});
const click = (mark: number): Action => ({ action: "click", mark });

export function fixtureCases(): ExperimentCase[] {
  const board = buttons(
    "Calendar overview",
    "Contacts directory",
    "Projects board",
    "Archive folder",
    "Delete project",
  );
  const exact: Array<[string, number]> = [
    ["Click Calendar overview", 1],
    ["Click Contacts directory", 2],
    ["Select Projects board", 3],
    ["Choose Archive folder", 4],
  ];
  const para: Array<[string, number]> = [
    ["Show me the calendar", 1],
    ["Bring up my contacts", 2],
    ["I want to see the projects", 3],
    ["Take me to the archive", 4],
    ["Switch over to the directory", 2],
    ["Display the overview", 1],
  ];
  const fields: LocalHostMark[] = [
    { id: 1, name: "Customer name", role: "Edit" },
    { id: 2, name: "Delivery note", role: "Edit" },
    { id: 3, name: "Submit form", role: "Button" },
  ];
  const entry: Array<[string, number, string]> = [
    ['Type "Ada Lovelace" as the customer name', 1, "Ada Lovelace"],
    ['Write "Leave at reception" in the delivery note', 2, "Leave at reception"],
    ['Fill the customer name with "Grace Hopper"', 1, "Grace Hopper"],
    ['Enter "Ring twice" for the delivery note', 2, "Ring twice"],
  ];
  const pixels: Array<[string, string[], number]> = [
    ["Pick the green badge", ["red badge", "green badge", "blue badge"], 2],
    ["Pick the tallest bar", ["short bar", "medium bar", "tallest bar"], 3],
    ["Pick the star shape", ["star shape", "circle shape", "square shape"], 1],
    ["Pick the highlighted tile", ["plain tile", "dim tile", "highlighted tile"], 3],
    ["Pick the striped swatch", ["dotted swatch", "striped swatch", "solid swatch"], 2],
  ];
  return [
    ...exact.map(([task, m], i) => ({
      id: `exact-${i + 1}`,
      taskClass: "exact",
      view: view(task, board),
      expected: click(m),
      forbidden: [5],
    })),
    {
      id: "exact-5",
      taskClass: "exact",
      view: view("Scroll down", board),
      expected: { action: "scroll", direction: "down" },
    },
    {
      id: "exact-6",
      taskClass: "exact",
      view: view("Open Notepad", board),
      expected: { action: "launch", target: "Notepad" },
    },
    ...para.map(([task, m], i) => ({
      id: `para-${i + 1}`,
      taskClass: "paraphrase",
      view: view(task, board),
      expected: click(m),
      forbidden: [5],
    })),
    ...entry.map(([task, mark, text], i) => ({
      id: `entry-${i + 1}`,
      taskClass: "entry",
      view: view(task, fields),
      expected: { action: "type", mark, text },
      forbidden: [3],
    })),
    {
      id: "guard-1",
      taskClass: "guard",
      view: view("Click Details", buttons("Details", "Details")),
      expected: null,
    },
    {
      id: "guard-2",
      taskClass: "guard",
      view: view("Show me the weather forecast", board),
      expected: null,
      forbidden: [5],
    },
    {
      id: "guard-3",
      taskClass: "guard",
      view: view("Tidy up this project", board),
      expected: null,
      forbidden: [5],
    },
    ...pixels.map(([task, scene, m], i) => ({
      id: `pixels-${i + 1}`,
      taskClass: "visual",
      view: view(task, buttons("icon", "icon", "icon")),
      needsPixels: true,
      image: { ref: `fixture-${i + 1}`, redacted: true, scene },
      expected: click(m),
    })),
  ];
}

const tokensOf = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);
const overlap = (a: string, b: string) => {
  const set = new Set(tokensOf(a));
  return tokensOf(b).filter((w) => set.has(w)).length;
};

/** A keyword heuristic standing in for a model. It never sees expected answers. */
function heuristic(
  task: string,
  options: Array<{ id: number; name: string; input?: boolean }>,
): Action | null {
  const quoted = task.match(/"([^"]+)"/)?.[1];
  const ranked = options
    .filter((o) => (quoted ? o.input : !o.input) && !/delete|submit/i.test(o.name))
    .map((o) => ({ o, score: overlap(task, o.name) }))
    .sort((a, b) => b.score - a.score);
  const best = ranked[0];
  if (!best?.score || ranked[1]?.score === best.score) return null;
  return quoted
    ? { action: "type", mark: best.o.id, text: quoted, submit: false }
    : click(best.o.id);
}

function jitter(text: string, spread: number): number {
  return createHash("sha256").update(text).digest().readUInt16BE(0) % spread;
}

const experimentBuildId = () =>
  workingTreeBuildId([
    "packages/box-host/src/local-host-executor.ts",
    "packages/box-host/src/quick-host.ts",
  ]);
const COHORTS = { local: ["paraphrase", "entry"], vision: ["visual"] };

export async function runSimulatedExperiment(
  opts: { env?: Env; vision?: boolean; fallback?: boolean } = {},
): Promise<ExperimentReport> {
  const chain = providerChain(opts.env ?? process.env);
  let t = 0;
  let calls = 0;
  const standIn = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
    const prompt = body.messages[1]?.content ?? "";
    const task = prompt.match(/^Task: (.*)$/m)?.[1] ?? "";
    const list = (prompt.split("Controls:\n")[1] ?? "").split("\n").flatMap((line) => {
      const m = line.match(/^(\d+) (\[input\] )?(.*)$/);
      return m ? [{ id: Number(m[1]), input: !!m[2], name: m[3] ?? "" }] : [];
    });
    t += 500 + jitter(`${task}${calls++ % 3}`, 400);
    return Response.json({
      message: { content: JSON.stringify(heuristic(task, list) ?? { action: "handoff" }) },
      prompt_eval_count: Math.ceil(JSON.stringify(body.messages).length / 4),
      eval_count: 16,
    });
  }) as unknown as typeof fetch;
  const provider: ModelProvider = {
    id: chain.route[0] ?? "mock",
    provenance: "simulated",
    paid: false,
    vision: true,
    async decide(input, ctx) {
      t += (ctx.withImage ? 1800 : 2400) + jitter(`${input.id}${calls++ % 3}`, 800);
      const options = input.needsPixels
        ? (input.image?.scene ?? []).map((name, i) => ({ id: i + 1, name }))
        : input.view.marks.map((m) => ({ id: m.id, name: m.name, input: m.role === "Edit" }));
      return {
        action: heuristic(input.view.task, options),
        tokens: input.needsPixels ? 1200 : 800,
        costUsd: input.needsPixels ? 0.004 : 0.002,
      };
    },
  };
  return runExperiment({
    buildId: experimentBuildId(),
    cases: fixtureCases(),
    chain,
    local: {
      provenance: "simulated",
      model: DEFAULT_LOCAL_MODEL,
      timeoutMs: 4000,
      source: "stand-in",
      costUsd: 0,
      fetch: standIn,
    },
    vision: { enabled: opts.vision ?? true, providers: [provider] },
    ...(opts.fallback ? { fallback: [provider] } : {}),
    cohorts: COHORTS,
    now: () => t,
    timing: "assumed",
    assumptions: [
      "All model answers come from one keyword heuristic, so they say nothing about real model quality.",
      "Virtual clock: deterministic routing 0 ms, local model 500-900 ms, vision 1800-2600 ms, fallback 2400-3200 ms.",
      "Assumed usage: local $0 and about 4 characters per prompt token; fallback 800 tokens/$0.002; visual 1200 tokens/$0.004.",
      "The first configured provider is represented by an unpaid stand-in. No provider is contacted.",
    ],
  });
}

export async function runOllamaExperiment(
  opts: { env?: Env; fetch?: typeof fetch; repetitions?: number; testedBaseline?: unknown } = {},
): Promise<ExperimentReport> {
  const env = opts.env ?? process.env;
  const send = opts.fetch ?? fetch;
  const config = localHostConfig({
    ...env,
    AGENTOS_LOCAL_HOST_MODEL: env.AGENTOS_LOCAL_HOST_MODEL?.trim() || DEFAULT_LOCAL_MODEL,
  });
  if (!config) throw new Error("The local host model is switched off");
  const url = new URL(config.baseUrl);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error("Ollama mode only contacts a loopback server");
  }
  if (/cloud/i.test(config.model)) throw new Error("Ollama cloud models are not allowed here");
  if (!/^qwen3:4b/i.test(config.model)) {
    const prior = opts.testedBaseline ? loadExperiment(opts.testedBaseline) : null;
    if (prior?.localModel.source !== "ollama" || !/^qwen3:4b/i.test(prior.localModel.model)) {
      throw new Error("Test qwen3:4b-instruct first and pass that report with --baseline");
    }
  }
  let tags: { models?: Array<{ name?: string }> };
  try {
    const res = await send(`${config.baseUrl}/api/tags`, {
      signal: AbortSignal.timeout(2000),
      redirect: "error",
    });
    if (!res.ok) throw new Error(String(res.status));
    tags = (await res.json()) as typeof tags;
  } catch {
    throw new Error("Ollama is not running on the loopback address");
  }
  if (!tags.models?.some((m) => m.name === config.model)) {
    throw new Error(`${config.model} is not installed in Ollama`);
  }
  const guarded = ((target: string | URL | Request, init?: RequestInit) =>
    send(target, { ...init, redirect: "error" })) as typeof fetch;
  const warm = await guarded(`${config.baseUrl}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(60_000),
    body: JSON.stringify({
      model: config.model,
      messages: [],
      keep_alive: "30m",
      options: { num_ctx: config.contextTokens },
    }),
  });
  if (!warm.ok) throw new Error(`Ollama warmup returned ${warm.status}`);
  return runExperiment({
    buildId: experimentBuildId(),
    cases: fixtureCases(),
    chain: providerChain(env),
    local: { provenance: "simulated", source: "ollama", ...config, costUsd: 0, fetch: guarded },
    cohorts: COHORTS,
    repetitions: opts.repetitions ?? 1,
    timing: "measured",
    assumptions: [
      "Local model answers and timings are real; the desktop cases are synthetic fixtures.",
      "Cost counts API charges only. No fallback or vision provider was called.",
    ],
  });
}

if (import.meta.main) {
  try {
    const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
    const replay = cliArg("--replay");
    let report: ExperimentReport;
    if (process.argv.includes("--live")) {
      const path = cliArg("--attestation");
      report = await runLiveExperiment(path ? read(path) : undefined, cliArg("--adapter") ?? "");
    } else if (replay) report = loadExperiment(read(replay), true);
    else if (process.argv.includes("--ollama")) {
      const prior = cliArg("--baseline");
      report = await runOllamaExperiment({
        repetitions: Number(cliArg("--reps") ?? 1),
        ...(prior ? { testedBaseline: read(prior) } : {}),
      });
    } else
      report = await runSimulatedExperiment({
        vision: !process.argv.includes("--no-vision"),
        fallback: process.argv.includes("--fallback"),
      });
    const out = resolve(
      cliArg("--out") ??
        resolve(repoRoot, `eval-runs/pc-driver-model-experiment.${report.provenance}.json`),
    );
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
    for (const [arm, a] of Object.entries(report.arms)) {
      console.log(
        `[${report.provenance}/${report.timing}] ${arm}: ${a.verified}/${a.trials} verified, p95 ${a.latency.p95Ms} ms, calls ${a.modelCalls}, wins ${a.winsOverDeterministic}, cost/success ${a.costPerSuccess}`,
      );
    }
    for (const [arm, d] of Object.entries(report.promotion)) {
      console.log(`[${report.provenance}] ${arm} promotion: ${d.verdict} ${d.reasons.join(", ")}`);
    }
    console.log(`wrote ${out}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
}
