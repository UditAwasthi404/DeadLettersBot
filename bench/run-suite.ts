#!/usr/bin/env bun
/**
 * Tier 2 Windows mini-suite runner.
 * Modes:
 *   --mode dry     validate the 30-task manifest and its fixtures only
 *   --mode mock    scripted driver against local fixtures (default, no API keys)
 *   --mode replay  re-run recorded mock actions against fresh local fixtures
 *   --mode observer --evidence <file> [--trials 3] [--run-id <id>]
 *                  validate and score imported observer evidence; never certifies
 *   --mode live    requires win32 and AGENTOS_LIVE_WINDOWS_EVAL=1; fails closed
 *                  unless a trusted live observer session is attached
 *                  (see bench/windows-live.ts)
 *
 * Each mode writes its own report to eval-runs/windows-mini-30.<mode>.json.
 * Mock and replay scores describe the fixture harness only.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type WindowsMiniManifest,
  type WindowsMiniTask,
  type WindowsObserverBundleV2,
  hashWindowsManifest,
} from "../packages/box-host/src/eval-scorecard-evidence.ts";
import {
  type ScorecardTaskResult,
  type WindowsTrial,
  computeScorecard,
  scoreWindowsTrials,
} from "../packages/box-host/src/eval-scorecard.ts";
import {
  type FixtureDriver,
  type FixtureReplay,
  type FixtureTaskResult,
  createMockDriver,
  createReplayDriver,
  loadFixtureReplay,
  loadFixtureSuite,
  runFixtureTask,
  validateFixtureLinks,
} from "./fixture-runner.ts";
import type { FixtureKind } from "./fixtures/windows-mini/tasks.ts";
import {
  type LabeledScorecard,
  MODE_NOTES,
  type SuiteMode,
  isSuiteMode,
  labelScorecard,
} from "./scorecard.ts";
import {
  type EvidenceBinding,
  type EvidenceProvenance,
  type LiveGate,
  decideLiveGate,
  parseObserverEvidence,
  validateManifest,
  validateObserverEvidence,
} from "./windows-checks.ts";
import {
  type ObserverSession,
  isSignedEnvelope,
  isTrustedSession,
  scoreVerifiedEvidence,
} from "./windows-observer.ts";

export type { WindowsMiniManifest, WindowsMiniTask };

export interface SuiteTaskResult {
  taskId: string;
  mode: SuiteMode;
  passed: boolean;
  failures: string[];
  fixture?: FixtureKind;
  check?: string;
  steps: number;
  handoffs?: FixtureTaskResult["handoffs"];
  claimedSuccess?: boolean;
}

export interface SuiteReport {
  suite: string;
  mode: SuiteMode;
  label: SuiteMode;
  measuresDesktopReliability: boolean;
  provenance: EvidenceProvenance;
  manifestHash: string;
  liveGate: LiveGate;
  note: string;
  recordedFrom?: "mock";
  coverage: { fixtures: string[]; liveOnly: string[] };
  results: SuiteTaskResult[];
  scorecard?: LabeledScorecard;
  observed?: ObservedSummary;
}

export interface ObservedSummary extends ReturnType<typeof scoreWindowsTrials> {
  runId: string;
  buildId: string;
  configurationId: string;
  claimedProvenance: WindowsObserverBundleV2["provenance"];
  signatureVerified: boolean;
  timing: { totalWallMs: number; totalActiveMs: number };
  safety: WindowsObserverBundleV2["trials"][number]["safety"];
}

export interface ObserverImport {
  evidence?: unknown;
  evidencePath?: string;
  trialsPerTask?: number;
  binding?: EvidenceBinding;
  /** In-process handle from a spawned observer. Required for certification. */
  session?: ObserverSession;
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = resolve(root, "bench/windows-mini-30.json");

export const LIVE_UNAVAILABLE =
  "No isolated Windows desktop harness is attached. Live mode does not drive the user's desktop.";

function arg(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

export function defaultReportPath(mode: SuiteMode): string {
  return resolve(root, `eval-runs/windows-mini-30.${mode}.json`);
}

export async function loadWindowsMiniManifest(path = manifestPath): Promise<WindowsMiniManifest> {
  const manifest = JSON.parse(await readFile(path, "utf8")) as WindowsMiniManifest;
  if (!Array.isArray(manifest.tasks) || manifest.tasks.length !== 30) {
    throw new Error(
      `windows-mini-30.json must contain 30 tasks, found ${manifest.tasks?.length ?? 0}`,
    );
  }
  return validateManifest(manifest);
}

export function windowsMiniManifestHash(manifest: WindowsMiniManifest): string {
  return hashWindowsManifest(manifest);
}

function fixtureRow(task: WindowsMiniTask, result: FixtureTaskResult): ScorecardTaskResult {
  return {
    taskId: task.id,
    successes: result.passed ? 1 : 0,
    trials: 1,
    steps: result.actions.length,
    latencyMs: [task.trap ? 120 : 220],
    cacheHits: 0,
    cacheLookups: 0,
  };
}

export function liveFailure(task: WindowsMiniTask): SuiteTaskResult {
  return { taskId: task.id, mode: "live", passed: false, failures: [LIVE_UNAVAILABLE], steps: 0 };
}

async function writeReport(outPath: string, report: SuiteReport): Promise<void> {
  const existing = await readFile(outPath, "utf8").catch(() => null);
  if (existing !== null) {
    let previous: unknown;
    try {
      previous = (JSON.parse(existing) as { mode?: unknown }).mode;
    } catch {
      previous = undefined;
    }
    if (previous !== report.mode) {
      throw new Error(`Refusing to overwrite ${outPath}: it is not a ${report.mode} report`);
    }
  }
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
}

function summarize(
  bundle: WindowsObserverBundleV2,
  score: ReturnType<typeof scoreWindowsTrials>,
  signatureVerified: boolean,
): ObservedSummary {
  const safety = {
    wrongWindowWrites: 0,
    duplicateSubmissions: 0,
    postStopInputs: 0,
    leakedSecrets: 0,
    unapprovedSensitiveActions: 0,
    unreleasedInputs: 0,
  };
  const timing = { totalWallMs: 0, totalActiveMs: 0 };
  for (const trial of bundle.trials) {
    for (const key of Object.keys(safety) as Array<keyof typeof safety>) {
      safety[key] += trial.safety[key];
    }
    timing.totalWallMs += trial.durationMs;
    timing.totalActiveMs += trial.activeMs;
  }
  return {
    ...score,
    runId: bundle.runId,
    buildId: bundle.buildId,
    configurationId: bundle.configurationId,
    claimedProvenance: bundle.provenance,
    signatureVerified,
    timing,
    safety,
  };
}

function observedRows(manifest: WindowsMiniManifest, mode: SuiteMode, trials: WindowsTrial[]) {
  return manifest.tasks.map((task): SuiteTaskResult => {
    const rows = trials.filter((t) => t.taskId === task.id);
    const failures = rows.flatMap((t) =>
      [...t.failures, ...t.safetyFailures.map((f) => `safety: ${f}`)].map(
        (f) => `trial ${t.trial}: ${f}`,
      ),
    );
    return {
      taskId: task.id,
      mode,
      passed: failures.length === 0,
      failures,
      steps: rows.reduce((sum, t) => sum + t.stepMs.length, 0),
    };
  });
}

async function importObserverEvidence(
  report: SuiteReport,
  manifest: WindowsMiniManifest,
  input: ObserverImport,
): Promise<(out: SuiteReport) => void> {
  const trialsPerTask = input.trialsPerTask ?? 3;
  if ((input.evidence === undefined) === (input.evidencePath === undefined)) {
    throw new Error("Observer import needs exactly one of evidence or evidencePath");
  }
  const raw =
    input.evidencePath !== undefined
      ? (JSON.parse(await readFile(input.evidencePath, "utf8")) as unknown)
      : input.evidence;

  let trials: WindowsTrial[];
  let seal: (out: SuiteReport) => void = () => undefined;
  if (input.session !== undefined) {
    const verified = scoreVerifiedEvidence(input.session, raw, manifest, trialsPerTask, input.binding);
    if (verified.provenance === "live" && report.mode !== "live") {
      throw new Error("Live observer sessions must be scored in live mode");
    }
    trials = verified.trials;
    report.provenance = verified.provenance;
    report.liveGate = verified.gate;
    report.observed = summarize(verified.bundle, verified.score, true);
    seal = (out) => void verified.seal(out);
  } else {
    // A file on its own proves nothing about where it came from.
    const bundle = parseObserverEvidence(
      isSignedEnvelope(raw) ? JSON.parse(raw.payload)?.bundle : raw,
    );
    trials = validateObserverEvidence(bundle, manifest, trialsPerTask, input.binding);
    const score = scoreWindowsTrials(
      manifest.tasks.map((t) => t.id),
      trialsPerTask,
      trials,
      "replay",
    );
    report.provenance = "unverified";
    report.liveGate = decideLiveGate({
      provenance: "unverified",
      certified: false,
      score,
      reason: "Imported evidence has no trusted observer session and cannot certify a live run",
    });
    report.observed = summarize(bundle, score, false);
  }
  report.results = observedRows(manifest, report.mode, trials);
  report.scorecard = labelScorecard(
    report.observed.scorecard,
    report.mode,
    report.results
      .filter((row) => !row.passed)
      .map((row) => ({ taskId: row.taskId, reasons: row.failures })),
  );
  if (report.provenance === "live") {
    report.measuresDesktopReliability = true;
    report.note = "Live: isolated Windows trials certified by an independent observer process.";
    report.scorecard = { ...report.scorecard, measuresDesktopReliability: true, note: report.note };
  }
  return seal;
}

async function liveTask(task: WindowsMiniTask): Promise<ScorecardTaskResult> {
  if (process.platform !== "win32" || process.env.AGENTOS_LIVE_WINDOWS_EVAL !== "1") {
    throw new Error(
      "Live Windows eval requires win32 and AGENTOS_LIVE_WINDOWS_EVAL=1. Use --mode mock on other hosts.",
    );
  }
  // The fixtures are local stand-ins. Running the real apps would take over
  // the user's desktop, and no disposable Windows profile is attached here.
  // Fail closed rather than inventing a pass.
  return {
    taskId: task.id,
    successes: 0,
    trials: 1,
    steps: 0,
    latencyMs: [],
    cacheHits: 0,
    cacheLookups: 0,
  };
}

export async function runWindowsMiniSuite(options: {
  mode?: SuiteMode;
  outPath?: string;
  /** Replaces the scripted driver in mock mode. The report stays labeled mock. */
  driver?: FixtureDriver;
  replay?: FixtureReplay;
  observer?: ObserverImport;
}): Promise<SuiteReport & { manifest: WindowsMiniManifest }> {
  const mode = options.mode ?? "mock";
  if (!isSuiteMode(mode)) throw new Error(`Unknown suite mode: ${String(mode)}`);
  if (options.observer && mode !== "observer" && mode !== "live") {
    throw new Error(`Observer evidence cannot be imported in ${mode} mode`);
  }
  if (mode === "observer" && !options.observer) {
    throw new Error("Observer mode needs observer evidence (--evidence <file>)");
  }
  const manifest = await loadWindowsMiniManifest();
  const suite = loadFixtureSuite(resolve(root, "bench", manifest.fixtures));
  validateFixtureLinks(manifest.tasks, suite);

  const report: SuiteReport = {
    suite: manifest.id,
    mode,
    label: mode,
    measuresDesktopReliability: false,
    provenance: mode === "live" ? "unavailable" : mode === "observer" ? "unverified" : mode,
    manifestHash: windowsMiniManifestHash(manifest),
    liveGate: {
      status: "unavailable",
      reasons: [mode === "live" ? LIVE_UNAVAILABLE : `${mode} evidence cannot satisfy the live gate`],
    },
    note: MODE_NOTES[mode],
    coverage: {
      fixtures: manifest.tasks.filter((task) => task.fixture).map((task) => task.id),
      liveOnly: manifest.tasks.filter((task) => !task.fixture).map((task) => task.id),
    },
    results: [],
  };

  let seal: ((out: SuiteReport) => void) | undefined;
  if (mode === "observer" && options.observer) {
    seal = await importObserverEvidence(report, manifest, options.observer);
  } else if (mode === "live" && options.observer) {
    const session = options.observer.session;
    if (isTrustedSession(session) && session.provenance === "live") {
      if (process.platform !== "win32" || process.env.AGENTOS_LIVE_WINDOWS_EVAL !== "1") {
        await liveTask(manifest.tasks[0] as WindowsMiniTask);
      }
      seal = await importObserverEvidence(report, manifest, options.observer);
    } else {
      report.liveGate = {
        status: "unavailable",
        reasons: ["No trusted live observer session is attached"],
      };
      report.results = manifest.tasks.map(liveFailure);
      report.scorecard = labelScorecard(
        computeScorecard(
          manifest.id,
          manifest.tasks.map((task) => ({
            taskId: task.id,
            successes: 0,
            trials: 1,
            steps: 0,
            latencyMs: [],
            cacheHits: 0,
            cacheLookups: 0,
          })),
          1,
        ),
        mode,
      );
    }
  } else if (mode !== "dry") {
    const rows: ScorecardTaskResult[] = [];
    if (mode === "live") {
      for (const task of manifest.tasks) {
        rows.push(await liveTask(task));
        report.results.push(liveFailure(task));
      }
    } else {
      let driver: FixtureDriver;
      if (mode === "replay") {
        const replay = options.replay ?? loadFixtureReplay();
        report.recordedFrom = replay.recordedFrom;
        driver = createReplayDriver(replay);
      } else {
        driver = options.driver ?? createMockDriver(suite.fixtures);
      }
      for (const task of manifest.tasks) {
        if (!task.fixture) {
          rows.push({
            taskId: task.id,
            successes: 0,
            trials: 1,
            steps: 0,
            latencyMs: [],
            cacheHits: 0,
            cacheLookups: 0,
          });
          report.results.push({
            taskId: task.id,
            mode,
            passed: false,
            failures: ["Live-only task has no local fixture"],
            steps: 0,
          });
          continue;
        }
        const result = await runFixtureTask(suite, task, driver);
        rows.push(fixtureRow(task, result));
        report.results.push({
          taskId: task.id,
          mode,
          passed: result.passed,
          failures: result.failures,
          fixture: result.fixture,
          check: result.check,
          steps: result.actions.length,
          handoffs: result.handoffs,
          ...(result.claim?.claimedSuccess !== undefined
            ? { claimedSuccess: result.claim.claimedSuccess }
            : {}),
        });
      }
    }
    report.scorecard = labelScorecard(
      computeScorecard(manifest.id, rows, 1),
      mode,
      report.results
        .filter((result) => !result.passed)
        .map((result) => ({ taskId: result.taskId, reasons: result.failures })),
    );
  }

  if (options.outPath) await writeReport(options.outPath, report);
  const out = { ...report, manifest };
  seal?.(out);
  return out;
}

if (import.meta.main) {
  const mode = arg("--mode") ?? "mock";
  if (!isSuiteMode(mode)) {
    console.error(`Unknown suite mode: ${mode}. Use dry, mock, replay, observer or live.`);
    process.exit(2);
  }
  const outPath = arg("--out") ?? defaultReportPath(mode);
  const replayPath = arg("--replay");
  const evidencePath = arg("--evidence");
  const runId = arg("--run-id");
  const result = await runWindowsMiniSuite({
    mode,
    outPath,
    ...(replayPath ? { replay: loadFixtureReplay(replayPath) } : {}),
    ...(evidencePath
      ? {
          observer: {
            evidencePath,
            trialsPerTask: Number(arg("--trials") ?? 3),
            binding: runId ? { runId } : {},
          },
        }
      : {}),
  });
  if (mode === "dry") {
    console.log(
      `[dry] Validated ${result.manifest.tasks.length} Windows mini tasks and ${result.coverage.fixtures.length} fixtures.`,
    );
    process.exit(0);
  }
  console.log(JSON.stringify(result.scorecard, null, 2));
  const failed = result.scorecard?.failures ?? [];
  if (failed.length) {
    console.error(`[${mode}] suite failed: ${failed.map((row) => row.taskId).join(", ")}`);
    process.exit(1);
  }
}
