#!/usr/bin/env bun
/**
 * PC driver latency harness (plan section 6, test procedure step 3).
 *
 *   bun bench/pc-driver-measure.ts [--out file]            offline simulated run
 *   bun bench/pc-driver-measure.ts --replay file [--out f] re-summarize a recording
 *   bun bench/pc-driver-measure.ts --live --attestation a.json --adapter m.ts
 *     The pinned adapter exports createDrivers(): { baseline, candidate }.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createSimulatedDriver } from "./pc-driver-sim-executor.ts";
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
  singleProvenance,
  withTimeout,
  workingTreeBuildId,
} from "./pc-driver-stats.ts";
import { requireIsolation } from "./windows-isolation.ts";

export { createSimulatedDriver } from "./pc-driver-sim-executor.ts";
export { median, nearestRank } from "./pc-driver-stats.ts";

export const MIN_WARM_SAMPLES = 100;
export const MIN_COLD_SAMPLES = 10;
export const MIN_INTERRUPTS = 100;
export const TAKEOVER_STATES = ["idle", "moving", "typing", "dragging", "helper-stall"] as const;
export type TakeoverState = (typeof TAKEOVER_STATES)[number];
export type Side = "baseline" | "candidate";
export type Phase = "warm" | "cold";

export interface SampleOutcome {
  /** "verified" only when the effect or evidence was independently confirmed. */
  status: "verified" | "failed" | "timeout";
  path?: string;
  reason?: string;
  /** Time spent waiting for human approval inside this sample. */
  approvalMs?: number;
}

export interface InterruptOutcome {
  id: string;
  /** Interrupt to local suppression. Null when input was never suppressed. */
  suppressionMs: number | null;
  released: boolean;
  staleInputs: number;
  reason?: string;
}

export interface MeasureEnvironment {
  resolution?: string;
  scale?: number;
  hardware?: string;
  gpuMemoryMb?: number;
  monitors?: number;
  browserZoom?: number;
  cdpAvailable?: boolean;
  power?: string;
}

export interface MeasureDriver {
  buildId: string;
  provenance: Provenance;
  description?: string;
  classes: string[];
  environment?: MeasureEnvironment;
  coldStart?(index: number): Promise<void>;
  sample(
    cls: string,
    ctx: { phase: Phase; index: number; signal: AbortSignal },
  ): Promise<SampleOutcome>;
  interrupt(state: TakeoverState, index: number): Promise<InterruptOutcome>;
  diagnostics?(): { maxEffectsPerRequest?: number; unnecessaryEncodes?: number };
}

export interface Sample {
  status: SampleOutcome["status"];
  ms: number;
  path: string;
  reason?: string;
  approvalMs?: number;
}

export interface RecordedSample extends Sample {
  provenance: Provenance;
  side: Side;
  phase: Phase;
  cls: string;
  index: number;
}

export interface RecordedInterrupt extends InterruptOutcome {
  provenance: Provenance;
  side: Side;
  state: TakeoverState;
}

export interface LatencySummary {
  attempts: number;
  verified: Distribution;
  failed: Distribution;
  timeouts: Distribution;
  approval: Distribution;
  byPath: Record<
    string,
    {
      attempts: number;
      verified: Distribution;
      failed: number;
      timeouts: number;
      failureReasons: Record<string, number>;
    }
  >;
}

export interface TakeoverSummary {
  attempts: number;
  suppression: Distribution;
  notSuppressed: number;
  unreleased: number;
  staleInputs: number;
  byState: Record<
    string,
    {
      attempts: number;
      suppressed: number;
      p95Ms: number | null;
      unreleased: number;
      staleInputs: number;
      failureReasons: Record<string, number>;
    }
  >;
}

export interface BuildSummary {
  buildId: string;
  description?: string;
  warm: Record<string, LatencySummary>;
  cold: LatencySummary;
  takeover: TakeoverSummary;
  diagnostics: { maxEffectsPerRequest: number | null; unnecessaryEncodes: number | null };
}

export interface MeasureReport {
  schema: "pc-driver-measure/1";
  provenance: Provenance;
  recordedFrom?: Provenance;
  recordedAt: string;
  note: string;
  environment: MeasureEnvironment | null;
  procedure: {
    warmSamplesPerClass: number;
    coldSamplesPerBuild: number;
    interruptsPerBuild: number;
    timeoutMs: number;
    order: "alternating";
    complete: boolean;
  };
  builds: Record<Side, BuildSummary>;
  comparison: Record<
    string,
    {
      medianDeltaMs: number | null;
      p95DeltaMs: number | null;
      p95ChangePct: number | null;
      failureRateDelta: number;
    }
  >;
  samples: RecordedSample[];
  interrupts: RecordedInterrupt[];
}

const bump = (map: Record<string, number>, key: string) => {
  map[key] = (map[key] ?? 0) + 1;
};

export function summarizeSamples(samples: readonly Sample[]): LatencySummary {
  const net = (s: Sample) => round(Math.max(0, s.ms - (s.approvalMs ?? 0)));
  const of = (rows: readonly Sample[], status: Sample["status"]) =>
    distribution(rows.filter((s) => s.status === status).map(net));
  const byPath: LatencySummary["byPath"] = {};
  for (const path of [...new Set(samples.map((s) => s.path))].sort()) {
    const rows = samples.filter((s) => s.path === path);
    const failureReasons: Record<string, number> = {};
    for (const s of rows)
      if (s.status === "failed") bump(failureReasons, s.reason ?? "unspecified");
    byPath[path] = {
      attempts: rows.length,
      verified: of(rows, "verified"),
      failed: rows.filter((s) => s.status === "failed").length,
      timeouts: rows.filter((s) => s.status === "timeout").length,
      failureReasons,
    };
  }
  return {
    attempts: samples.length,
    verified: of(samples, "verified"),
    failed: of(samples, "failed"),
    timeouts: of(samples, "timeout"),
    approval: distribution(
      samples.flatMap((s) => (s.approvalMs === undefined ? [] : [s.approvalMs])),
    ),
    byPath,
  };
}

export function summarizeTakeover(rows: readonly RecordedInterrupt[]): TakeoverSummary {
  const clean = (r: RecordedInterrupt) =>
    r.suppressionMs !== null && r.released && r.staleInputs === 0 ? [r.suppressionMs] : [];
  const byState: TakeoverSummary["byState"] = {};
  for (const state of TAKEOVER_STATES) {
    const group = rows.filter((r) => r.state === state);
    if (!group.length) continue;
    const failureReasons: Record<string, number> = {};
    for (const r of group) {
      if (r.suppressionMs === null) bump(failureReasons, r.reason ?? "not-suppressed");
      if (!r.released) bump(failureReasons, "input-not-released");
      if (r.staleInputs > 0) bump(failureReasons, "stale-input");
    }
    const d = distribution(group.flatMap(clean));
    byState[state] = {
      attempts: group.length,
      suppressed: d.count,
      p95Ms: d.p95Ms,
      unreleased: group.filter((r) => !r.released).length,
      staleInputs: group.reduce((n, r) => n + r.staleInputs, 0),
      failureReasons,
    };
  }
  return {
    attempts: rows.length,
    suppression: distribution(rows.flatMap(clean)),
    notSuppressed: rows.filter((r) => r.suppressionMs === null).length,
    unreleased: rows.filter((r) => !r.released).length,
    staleInputs: rows.reduce((n, r) => n + r.staleInputs, 0),
    byState,
  };
}

export function alternatingOrder(index: number): [Side, Side] {
  return index % 2 === 0 ? ["baseline", "candidate"] : ["candidate", "baseline"];
}

const NOTES: Record<Provenance, string> = {
  simulated:
    "Simulated: the real executor ran against a fake actuator with no device latency. These times describe harness and executor overhead only and cannot satisfy a live gate.",
  replay: "Replay: re-summarized from recorded samples. Cannot satisfy a live gate.",
  live: "Live: measured in an attested isolated environment.",
};

interface Recording {
  provenance: Provenance;
  recordedFrom?: Provenance;
  recordedAt: string;
  environment: MeasureEnvironment | null;
  procedure: Omit<MeasureReport["procedure"], "complete" | "order">;
  meta: Record<
    Side,
    { buildId: string; description?: string; diagnostics?: Partial<BuildSummary["diagnostics"]> }
  >;
  classes: string[];
  samples: RecordedSample[];
  interrupts: RecordedInterrupt[];
}

const delta = (a: number | null, b: number | null) =>
  a === null || b === null ? null : round(b - a);

function build(rec: Recording): MeasureReport {
  const side = (name: Side): BuildSummary => {
    const mine = rec.samples.filter((s) => s.side === name);
    const meta = rec.meta[name];
    return {
      buildId: meta.buildId,
      ...(meta.description ? { description: meta.description } : {}),
      warm: Object.fromEntries(
        rec.classes.map((cls) => [
          cls,
          summarizeSamples(mine.filter((s) => s.phase === "warm" && s.cls === cls)),
        ]),
      ),
      cold: summarizeSamples(mine.filter((s) => s.phase === "cold")),
      takeover: summarizeTakeover(rec.interrupts.filter((r) => r.side === name)),
      diagnostics: {
        maxEffectsPerRequest: meta.diagnostics?.maxEffectsPerRequest ?? null,
        unnecessaryEncodes: meta.diagnostics?.unnecessaryEncodes ?? null,
      },
    };
  };
  const builds = { baseline: side("baseline"), candidate: side("candidate") };
  const complete =
    rec.classes.length > 0 &&
    Object.values(builds).every(
      (b) =>
        rec.classes.every((cls) => (b.warm[cls]?.attempts ?? 0) >= MIN_WARM_SAMPLES) &&
        b.cold.attempts >= MIN_COLD_SAMPLES &&
        b.takeover.attempts >= MIN_INTERRUPTS &&
        TAKEOVER_STATES.every((s) => (b.takeover.byState[s]?.attempts ?? 0) > 0),
    );
  const comparison: MeasureReport["comparison"] = {};
  for (const cls of rec.classes) {
    const a = builds.baseline.warm[cls] as LatencySummary;
    const b = builds.candidate.warm[cls] as LatencySummary;
    const rate = (s: LatencySummary) => (s.attempts ? 1 - s.verified.count / s.attempts : 0);
    const p95DeltaMs = delta(a.verified.p95Ms, b.verified.p95Ms);
    comparison[cls] = {
      medianDeltaMs: delta(a.verified.medianMs, b.verified.medianMs),
      p95DeltaMs,
      p95ChangePct:
        p95DeltaMs !== null && a.verified.p95Ms
          ? round((p95DeltaMs / a.verified.p95Ms) * 100)
          : null,
      failureRateDelta: round(rate(b) - rate(a)),
    };
  }
  return {
    schema: "pc-driver-measure/1",
    provenance: rec.provenance,
    ...(rec.recordedFrom ? { recordedFrom: rec.recordedFrom } : {}),
    recordedAt: rec.recordedAt,
    note: NOTES[rec.provenance],
    environment: rec.environment,
    procedure: { ...rec.procedure, order: "alternating", complete },
    builds,
    comparison,
    samples: rec.samples,
    interrupts: rec.interrupts,
  };
}

export interface MeasureOptions {
  baseline: MeasureDriver;
  candidate: MeasureDriver;
  warmSamples?: number;
  coldSamples?: number;
  interrupts?: number;
  warmup?: number;
  timeoutMs?: number;
  /** Permits a shorter run for tests. The report is marked incomplete. */
  allowShortRun?: boolean;
  now?: () => number;
}

const certifiedLive = new WeakSet<object>();

export function isCertifiedLiveMeasurement(report: unknown): boolean {
  return !!report && typeof report === "object" && certifiedLive.has(report);
}

export async function runMeasurement(options: MeasureOptions): Promise<MeasureReport> {
  const provenance = singleProvenance([options.baseline.provenance, options.candidate.provenance]);
  if (provenance === "live") {
    throw new Error("Live measurement requires an isolation attestation; use runLiveMeasurement");
  }
  return measure(options, provenance);
}

/** Loads drivers from an adapter pinned by a valid isolation attestation. */
export async function runLiveMeasurement(
  attestation: unknown,
  adapterPath: string,
  options: Omit<MeasureOptions, "baseline" | "candidate" | "now" | "allowShortRun"> = {},
): Promise<MeasureReport> {
  await requireIsolation(attestation, adapterPath);
  const mod = await import(pathToFileURL(resolve(adapterPath)).href);
  const { baseline, candidate } = (await mod.createDrivers()) as {
    baseline: MeasureDriver;
    candidate: MeasureDriver;
  };
  if (singleProvenance([baseline.provenance, candidate.provenance]) !== "live") {
    throw new Error("Live adapter drivers must declare live provenance");
  }
  const report = await measure({ ...options, baseline, candidate }, "live");
  certifiedLive.add(report);
  return report;
}

async function measure(options: MeasureOptions, provenance: Provenance): Promise<MeasureReport> {
  const warm = options.warmSamples ?? MIN_WARM_SAMPLES;
  const cold = options.coldSamples ?? MIN_COLD_SAMPLES;
  const interrupts = options.interrupts ?? MIN_INTERRUPTS;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const now = options.now ?? (() => performance.now());
  if (
    !options.allowShortRun &&
    (warm < MIN_WARM_SAMPLES || cold < MIN_COLD_SAMPLES || interrupts < MIN_INTERRUPTS)
  ) {
    throw new Error(
      `Need at least ${MIN_WARM_SAMPLES} warm samples, ${MIN_COLD_SAMPLES} cold starts and ${MIN_INTERRUPTS} interrupts`,
    );
  }
  const drivers: Record<Side, MeasureDriver> = {
    baseline: options.baseline,
    candidate: options.candidate,
  };
  const classes = [...options.baseline.classes];
  if (!classes.length || classes.join("\n") !== options.candidate.classes.join("\n")) {
    throw new Error("Baseline and candidate must measure the same classes");
  }
  if (options.baseline.buildId === options.candidate.buildId) {
    throw new Error("Baseline and candidate need distinct build IDs");
  }

  const samples: RecordedSample[] = [];
  const take = async (
    side: Side,
    phase: Phase,
    cls: string,
    index: number,
  ): Promise<RecordedSample> => {
    const driver = drivers[side];
    const started = now();
    let out: SampleOutcome;
    try {
      out = await withTimeout(async (signal) => {
        if (phase === "cold") await driver.coldStart?.(index);
        return driver.sample(cls, { phase, index, signal });
      }, timeoutMs);
    } catch (error) {
      out =
        error instanceof TimeoutError
          ? { status: "timeout" }
          : { status: "failed", reason: "driver-error" };
    }
    const ms = round(Math.max(0, now() - started));
    let status: Sample["status"] = ["verified", "failed", "timeout"].includes(out?.status)
      ? out.status
      : "failed";
    if (status === "verified" && ms > timeoutMs) status = "timeout";
    return {
      provenance,
      side,
      phase,
      cls,
      index,
      status,
      ms,
      path: reasonCode(out?.path, "default"),
      ...(status === "failed" ? { reason: reasonCode(out?.reason) } : {}),
      ...(isDuration(out?.approvalMs) ? { approvalMs: Math.min(ms, out.approvalMs) } : {}),
    };
  };

  let turn = 0;
  for (let i = 0; i < cold; i++) {
    const cls = classes[i % classes.length] as string;
    for (const side of alternatingOrder(turn++)) samples.push(await take(side, "cold", cls, i));
  }
  for (const cls of classes) {
    for (let i = 0; i < (options.warmup ?? 0); i++) {
      for (const side of alternatingOrder(i)) await take(side, "warm", cls, i);
    }
    for (let i = 0; i < warm; i++) {
      for (const side of alternatingOrder(turn++)) samples.push(await take(side, "warm", cls, i));
    }
  }

  const recorded: RecordedInterrupt[] = [];
  const ids = { baseline: new Set<string>(), candidate: new Set<string>() };
  for (let i = 0; i < interrupts; i++) {
    const state = TAKEOVER_STATES[i % TAKEOVER_STATES.length] as TakeoverState;
    for (const side of alternatingOrder(turn++)) {
      let out: InterruptOutcome;
      try {
        out = await withTimeout(() => drivers[side].interrupt(state, i), timeoutMs);
      } catch (error) {
        out = {
          id: `harness-${i}`,
          suppressionMs: null,
          released: false,
          staleInputs: 0,
          reason: error instanceof TimeoutError ? "timeout" : "driver-error",
        };
      }
      if (ids[side].has(out.id))
        throw new Error(`Takeover interrupts must be independent (repeated ${out.id})`);
      ids[side].add(out.id);
      const late = isDuration(out.suppressionMs) && out.suppressionMs > timeoutMs;
      recorded.push({
        provenance,
        side,
        state,
        id: out.id,
        suppressionMs: isDuration(out.suppressionMs) && !late ? round(out.suppressionMs) : null,
        released: out.released === true,
        staleInputs:
          Number.isInteger(out.staleInputs) && out.staleInputs >= 0 ? out.staleInputs : 1,
        ...(late ? { reason: "timeout" } : out.reason ? { reason: reasonCode(out.reason) } : {}),
      });
    }
  }

  const meta = (d: MeasureDriver) => ({
    buildId: d.buildId,
    description: d.description,
    diagnostics: d.diagnostics?.(),
  });
  return build({
    provenance,
    recordedAt: new Date().toISOString(),
    environment: options.candidate.environment ?? options.baseline.environment ?? null,
    procedure: {
      warmSamplesPerClass: warm,
      coldSamplesPerBuild: cold,
      interruptsPerBuild: interrupts,
      timeoutMs,
    },
    meta: { baseline: meta(options.baseline), candidate: meta(options.candidate) },
    classes,
    samples,
    interrupts: recorded,
  });
}

function recording(raw: unknown): Recording {
  const r = raw as MeasureReport;
  if (
    !r ||
    r.schema !== "pc-driver-measure/1" ||
    !Array.isArray(r.samples) ||
    !Array.isArray(r.interrupts) ||
    !r.builds?.baseline ||
    !r.builds.candidate
  ) {
    throw new Error("Not a pc-driver measurement report");
  }
  const provenance = singleProvenance([
    r.provenance,
    ...r.samples.map((s) => s.provenance),
    ...r.interrupts.map((s) => s.provenance),
  ]);
  for (const s of r.samples) {
    if (
      !isDuration(s.ms) ||
      !["verified", "failed", "timeout"].includes(s.status) ||
      !["baseline", "candidate"].includes(s.side)
    ) {
      throw new Error("Invalid recorded sample");
    }
  }
  const meta = (b: BuildSummary) => ({
    buildId: b.buildId,
    description: b.description,
    diagnostics: b.diagnostics,
  });
  const { warmSamplesPerClass, coldSamplesPerBuild, interruptsPerBuild, timeoutMs } = r.procedure;
  return {
    provenance,
    ...(r.recordedFrom ? { recordedFrom: assertProvenance(r.recordedFrom) } : {}),
    recordedAt: r.recordedAt,
    environment: r.environment ?? null,
    procedure: { warmSamplesPerClass, coldSamplesPerBuild, interruptsPerBuild, timeoutMs },
    meta: { baseline: meta(r.builds.baseline), candidate: meta(r.builds.candidate) },
    classes: Object.keys(r.builds.baseline.warm),
    samples: r.samples,
    interrupts: r.interrupts,
  };
}

function relabel(rec: Recording): MeasureReport {
  const tag = <T extends { provenance: Provenance }>(row: T): T => ({
    ...row,
    provenance: "replay",
  });
  return build({
    ...rec,
    provenance: "replay",
    recordedFrom: rec.recordedFrom ?? rec.provenance,
    samples: rec.samples.map(tag),
    interrupts: rec.interrupts.map(tag),
  });
}

export function replayMeasurement(raw: unknown): MeasureReport {
  return relabel(recording(raw));
}

/** Recomputes summaries from raw samples. A saved live claim is downgraded to replay. */
export function loadMeasurement(raw: unknown): MeasureReport {
  if (isCertifiedLiveMeasurement(raw)) return raw as MeasureReport;
  const rec = recording(raw);
  return rec.provenance === "live" ? relabel(rec) : build(rec);
}

export async function runSimulatedMeasurement(): Promise<MeasureReport> {
  const id = workingTreeBuildId(["packages/tools/src/host-computer.ts"]);
  return runMeasurement({
    baseline: createSimulatedDriver(`${id}-sim-pointer`, { dispatch: "pointer" }),
    candidate: createSimulatedDriver(`${id}-sim-uia`, { dispatch: "uia" }),
    warmup: 6,
  });
}

if (import.meta.main) {
  try {
    const replay = cliArg("--replay");
    const live = process.argv.includes("--live");
    let report: MeasureReport;
    if (live) {
      const path = cliArg("--attestation");
      report = await runLiveMeasurement(
        path ? JSON.parse(readFileSync(path, "utf8")) : undefined,
        cliArg("--adapter") ?? "",
      );
    } else if (replay) report = replayMeasurement(JSON.parse(readFileSync(replay, "utf8")));
    else report = await runSimulatedMeasurement();
    const out = resolve(
      cliArg("--out") ?? resolve(repoRoot, `eval-runs/pc-driver-measure.${report.provenance}.json`),
    );
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
    for (const [side, b] of Object.entries(report.builds)) {
      for (const [cls, s] of Object.entries(b.warm)) {
        console.log(
          `[${report.provenance}] ${side} ${cls}: ${s.verified.count}/${s.attempts} verified, median ${s.verified.medianMs} ms, p95 ${s.verified.p95Ms} ms`,
        );
      }
      console.log(
        `[${report.provenance}] ${side} takeover: ${b.takeover.suppression.count}/${b.takeover.attempts} clean, p95 ${b.takeover.suppression.p95Ms} ms`,
      );
    }
    console.log(`wrote ${out}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
}
