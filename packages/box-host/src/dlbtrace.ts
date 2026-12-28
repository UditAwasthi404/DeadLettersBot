/**
 * Replayable `.dlbtrace.zip` exporter, importer, and offline verifier.
 * Secrets are scrubbed with the PR #23 redaction helpers before the zip is written.
 */

import { readFile, writeFile } from "node:fs/promises";
import type {
  DlbTraceBundle,
  DlbTraceDecisionRoute,
  DlbTraceDiffSummary,
  DlbTraceGrounding,
  DlbTraceGroundingBreakdown,
  DlbTraceManifest,
  DlbTraceOutcome,
  DlbTraceStep,
  ExecutionMode,
  RunStepTiming,
} from "@agentos/shared";
import { DLBTRACE_SCHEMA_VERSION } from "@agentos/shared";
import { type SecretRect, maskSensitiveRects, redactSecrets, redactUnknown } from "@agentos/tools";
import { decodePngRgba, encodePngRgba, isPng } from "./png-codec.ts";
import { type InferenceDecisionNote, RunTrace, summarizeStageLatency } from "./run-trace.ts";
import { type ZipEntry, decodeZip, encodeZip } from "./zip-codec.ts";

export interface DlbTraceArtifactInput {
  stepIndex: number;
  png?: Uint8Array;
  rgba?: { width: number; height: number; pixels: Uint8Array };
  passwordRects?: readonly SecretRect[];
  skipScreenshot?: boolean;
}

export interface DlbTraceStepInput {
  index?: number;
  prompt?: string;
  args?: unknown;
  diff?: Partial<DlbTraceDiffSummary>;
  decisionRoute?: DlbTraceDecisionRoute | InferenceDecisionNote | null;
  groundingTier?: 1 | 2 | 3 | 4 | null;
  grounding?: DlbTraceGrounding | null;
  cacheHit?: boolean;
  policy?: DlbTraceStep["policy"];
  timings?: Partial<DlbTraceStep["timings"]>;
  action?: unknown;
  outcome?: Partial<DlbTraceStep["outcome"]>;
  artifact?: string;
}

export interface DlbTraceExportInput {
  trace: RunTrace;
  taskPrompt?: string;
  executionMode?: ExecutionMode;
  outcome?: DlbTraceOutcome;
  appVersion?: string;
  repoVersion?: string;
  startedAt?: string;
  endedAt?: string;
  providerChain?: string[];
  totalTokens?: number;
  costEstimate?: number;
  steps?: readonly DlbTraceStepInput[];
  artifacts?: readonly DlbTraceArtifactInput[];
}

export interface DlbTraceReplayResult {
  ok: boolean;
  bundle: DlbTraceBundle;
  errors: string[];
  timeline: string;
}

function emptyBreakdown(): DlbTraceGroundingBreakdown {
  return { native: 0, cdp: 0, uia: 0, ocr: 0, vision: 0, cache: 0, human: 0, unknown: 0 };
}

function padStep(index: number): string {
  return String(index).padStart(4, "0");
}

function artifactName(stepIndex: number): string {
  return `artifacts/step-${padStep(stepIndex)}.png`;
}

function asGrounding(value: unknown): DlbTraceGrounding | null {
  if (
    value === "native" ||
    value === "cdp" ||
    value === "uia" ||
    value === "ocr" ||
    value === "vision" ||
    value === "cache" ||
    value === "human"
  ) {
    return value;
  }
  return null;
}

function roundMs(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

function redactJson(value: unknown): unknown {
  return redactUnknown(value);
}

function stepFromTiming(step: RunStepTiming, index: number): DlbTraceStepInput {
  return {
    index,
    action: { tool: step.tool },
    cacheHit: step.cache_hit === true,
    grounding: asGrounding(step.grounding),
    groundingTier: step.grounding_tier ?? null,
    timings: {
      capture_ms: step.capture_ms ?? 0,
      uia_ms: step.uia_ms ?? 0,
      ttft_ms: step.ttft_ms ?? 0,
      exec_ms: step.exec_ms ?? step.durationMs,
    },
    outcome: { ok: true, status: "recorded" },
  };
}

function redactStepArgs(args: unknown, policy: DlbTraceStep["policy"] | undefined): unknown {
  const redacted = redactJson(args ?? {});
  const sensitive =
    policy?.tier === 3 ||
    policy?.decision === "pause" ||
    (redacted &&
      typeof redacted === "object" &&
      ("password" in (redacted as Record<string, unknown>) ||
        /password|otp|2fa|cvv/i.test(String((redacted as { element?: unknown }).element ?? ""))));
  if (sensitive && redacted && typeof redacted === "object" && "text" in (redacted as object)) {
    return { ...(redacted as Record<string, unknown>), text: "[secret]" };
  }
  return redacted;
}

function normalizeStep(input: DlbTraceStepInput, index: number): DlbTraceStep {
  const timings = input.timings ?? {};
  return {
    index,
    prompt: redactSecrets(input.prompt ?? ""),
    args: redactStepArgs(input.args ?? {}, input.policy ?? null),
    diff: {
      added: [...(input.diff?.added ?? [])].map((item) => redactSecrets(item)),
      removed: [...(input.diff?.removed ?? [])].map((item) => redactSecrets(item)),
      renamed: [...(input.diff?.renamed ?? [])].map((item) => redactSecrets(item)),
      changed: [...(input.diff?.changed ?? [])].map((item) => redactSecrets(item)),
    },
    decisionRoute: input.decisionRoute
      ? (redactJson(input.decisionRoute) as DlbTraceDecisionRoute)
      : null,
    groundingTier: input.groundingTier ?? null,
    grounding: input.grounding ?? null,
    cacheHit: input.cacheHit === true,
    policy: input.policy
      ? {
          tier: input.policy.tier,
          decision: input.policy.decision,
          reason: redactSecrets(input.policy.reason),
        }
      : null,
    timings: {
      capture_ms: roundMs(timings.capture_ms),
      uia_ms: roundMs(timings.uia_ms),
      ttft_ms: roundMs(timings.ttft_ms),
      exec_ms: roundMs(timings.exec_ms),
    },
    action: redactJson(input.action ?? {}),
    outcome: {
      ok: input.outcome?.ok !== false,
      status: redactSecrets(input.outcome?.status ?? "ok"),
      ...(input.outcome?.detail ? { detail: redactSecrets(input.outcome.detail) } : {}),
    },
    ...(input.artifact ? { artifact: input.artifact } : {}),
  };
}

function breakdownFor(steps: readonly DlbTraceStep[]): DlbTraceGroundingBreakdown {
  const out = emptyBreakdown();
  for (const step of steps) {
    const key = step.grounding ?? "unknown";
    out[key] += 1;
  }
  return out;
}

function cacheHitRate(steps: readonly DlbTraceStep[]): number {
  if (!steps.length) return 0;
  return steps.filter((step) => step.cacheHit).length / steps.length;
}

function toTimingRows(steps: readonly DlbTraceStep[]): RunStepTiming[] {
  return steps.map((step) => ({
    tool:
      typeof step.action === "object" && step.action && "tool" in step.action
        ? String((step.action as { tool?: unknown }).tool ?? "HostComputer")
        : "HostComputer",
    durationMs:
      step.timings.capture_ms + step.timings.uia_ms + step.timings.ttft_ms + step.timings.exec_ms,
    browserEnsureMs: null,
    capture_ms: step.timings.capture_ms,
    uia_ms: step.timings.uia_ms,
    ttft_ms: step.timings.ttft_ms,
    exec_ms: step.timings.exec_ms,
    ...(step.groundingTier ? { grounding_tier: step.groundingTier } : {}),
    cache_hit: step.cacheHit,
    ...(step.grounding ? { grounding: step.grounding } : {}),
  }));
}

async function redactArtifact(input: DlbTraceArtifactInput): Promise<Uint8Array | null> {
  if (input.skipScreenshot) return null;
  let image: { width: number; height: number; pixels: Uint8Array } | null = input.rgba
    ? {
        width: input.rgba.width,
        height: input.rgba.height,
        pixels: Uint8Array.from(input.rgba.pixels),
      }
    : null;
  if (!image && input.png) {
    if (!isPng(input.png)) throw new Error(`Artifact for step ${input.stepIndex} is not a PNG`);
    const decoded = decodePngRgba(input.png);
    image = {
      width: decoded.width,
      height: decoded.height,
      pixels: Uint8Array.from(decoded.pixels),
    };
  }
  if (!image) return null;
  if (input.passwordRects?.length) {
    maskSensitiveRects(image.pixels, image.width, image.height, input.passwordRects);
  }
  return encodePngRgba(image);
}

function valueHasSecret(value: unknown): boolean {
  if (typeof value === "string") return redactSecrets(value) !== value;
  if (Array.isArray(value)) return value.some((item) => valueHasSecret(item));
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).some(([key, item]) => {
      if (
        typeof item === "string" &&
        /password|passwd|secret|token|otp|cvv|cvc|authorization/i.test(key)
      ) {
        return item !== "[secret]" && item !== "";
      }
      return valueHasSecret(item);
    });
  }
  return false;
}

/** Fail closed if a secret-shaped string survived redaction. */
export function scanTraceForSecrets(bundle: DlbTraceBundle): string[] {
  const findings: string[] = [];
  if (valueHasSecret(bundle.manifest)) findings.push("manifest.json");
  for (const step of bundle.steps) {
    if (valueHasSecret(step)) findings.push(`steps.jsonl#${step.index}`);
  }
  for (const [name, data] of Object.entries(bundle.artifacts)) {
    if (isPng(data)) continue;
    const text = new TextDecoder().decode(data);
    if (redactSecrets(text) !== text) findings.push(name);
  }
  return findings;
}

export function validateTraceBundle(bundle: DlbTraceBundle): string[] {
  const errors: string[] = [];
  if (bundle.manifest.schemaVersion !== DLBTRACE_SCHEMA_VERSION) {
    errors.push(`Unsupported schemaVersion ${String(bundle.manifest.schemaVersion)}`);
  }
  if (!bundle.manifest.runId) errors.push("manifest.runId is required");
  if (bundle.manifest.summary.totalSteps !== bundle.steps.length) {
    errors.push("manifest.summary.totalSteps does not match steps.jsonl");
  }
  bundle.steps.forEach((step, i) => {
    if (step.index !== i + 1 && step.index !== i) {
      errors.push(`step index ${step.index} is out of order`);
    }
    if (step.artifact && !bundle.artifacts[step.artifact]) {
      errors.push(`missing artifact ${step.artifact}`);
    }
  });
  errors.push(...scanTraceForSecrets(bundle).map((item) => `secret survived in ${item}`));
  return errors;
}

export function formatTraceTimeline(bundle: DlbTraceBundle): string {
  const lines = [
    `Trace ${bundle.manifest.runId}  schema v${bundle.manifest.schemaVersion}  ${bundle.manifest.summary.outcome}`,
    `Task: ${bundle.manifest.taskPrompt}`,
    `Mode: ${bundle.manifest.executionMode}  steps: ${bundle.manifest.summary.totalSteps}  cacheHitRate: ${(bundle.manifest.summary.cacheHitRate * 100).toFixed(1)}%`,
    "",
    "Step timeline",
  ];
  for (const step of bundle.steps) {
    const action =
      typeof step.action === "string" ? step.action : JSON.stringify(step.action ?? {});
    const policy = step.policy ? ` L${step.policy.tier}/${step.policy.decision}` : "";
    const ground = step.grounding ? ` ${step.grounding}` : "";
    const cache = step.cacheHit ? " cache" : "";
    lines.push(
      `  #${step.index} ${step.outcome.ok ? "ok" : "fail"} ${action}${ground}${cache}${policy}`,
    );
    const t = step.timings;
    const total = t.capture_ms + t.uia_ms + t.ttft_ms + t.exec_ms;
    const bar = (ms: number) =>
      "█".repeat(Math.min(24, Math.round((ms / Math.max(total, 1)) * 24)));
    lines.push(
      `      capture ${String(t.capture_ms).padStart(5)}ms ${bar(t.capture_ms)}`,
      `      uia     ${String(t.uia_ms).padStart(5)}ms ${bar(t.uia_ms)}`,
      `      ttft    ${String(t.ttft_ms).padStart(5)}ms ${bar(t.ttft_ms)}`,
      `      exec    ${String(t.exec_ms).padStart(5)}ms ${bar(t.exec_ms)}`,
    );
  }
  const stages = bundle.manifest.summary.stages;
  lines.push(
    "",
    "Latency waterfall (median / P95)",
    `  capture_ms  ${stages.capture_ms.median ?? "-"} / ${stages.capture_ms.p95 ?? "-"}`,
    `  uia_ms      ${stages.uia_ms.median ?? "-"} / ${stages.uia_ms.p95 ?? "-"}`,
    `  ttft_ms     ${stages.ttft_ms.median ?? "-"} / ${stages.ttft_ms.p95 ?? "-"}`,
    `  exec_ms     ${stages.exec_ms.median ?? "-"} / ${stages.exec_ms.p95 ?? "-"}`,
  );
  return `${lines.join("\n")}\n`;
}

export async function exportDlbTrace(
  input: DlbTraceExportInput,
  outputPath?: string,
): Promise<{ path?: string; bytes: Uint8Array; bundle: DlbTraceBundle }> {
  const snapshot = input.trace.snapshot();
  const decisions = input.trace.recordedInferenceDecisions();
  const rawSteps =
    input.steps && input.steps.length > 0
      ? input.steps
      : snapshot.steps.map((step, i) => stepFromTiming(step, i + 1));
  const artifacts: Record<string, Uint8Array> = {};
  const steps: DlbTraceStep[] = [];

  for (let i = 0; i < rawSteps.length; i += 1) {
    const raw = rawSteps[i] ?? {};
    const index = raw.index ?? i + 1;
    const artifactInput = input.artifacts?.find((item) => item.stepIndex === index);
    let artifact: string | undefined;
    if (artifactInput) {
      const png = await redactArtifact(artifactInput);
      if (png) {
        artifact = artifactName(index);
        artifacts[artifact] = png;
      }
    }
    const decision = raw.decisionRoute ?? decisions[i] ?? decisions[0] ?? null;
    steps.push(
      normalizeStep(
        {
          ...raw,
          decisionRoute: decision,
          artifact,
        },
        index,
      ),
    );
  }

  const outcome: DlbTraceOutcome =
    input.outcome ?? (steps.every((step) => step.outcome.ok) ? "pass" : "fail");
  const manifest: DlbTraceManifest = {
    schemaVersion: DLBTRACE_SCHEMA_VERSION,
    runId: input.trace.runId,
    appVersion: input.appVersion ?? "0.0.1",
    repoVersion: input.repoVersion ?? "0.0.1",
    taskPrompt: redactSecrets(input.taskPrompt ?? input.trace.promptPreview),
    executionMode: input.executionMode ?? "protected_pc",
    startedAt: input.startedAt ?? new Date().toISOString(),
    endedAt: input.endedAt ?? new Date().toISOString(),
    providerChain: [...(input.providerChain ?? [])],
    summary: {
      totalSteps: steps.length,
      outcome,
      stages: summarizeStageLatency(toTimingRows(steps)),
      cacheHitRate: cacheHitRate(steps),
      groundingTierBreakdown: breakdownFor(steps),
      totalTokens: input.totalTokens ?? 0,
      costEstimate: input.costEstimate ?? 0,
    },
  };

  const bundle: DlbTraceBundle = { manifest, steps, artifacts };
  const errors = validateTraceBundle(bundle);
  if (errors.length) throw new Error(`Refusing to export unsafe trace: ${errors.join("; ")}`);

  const entries: ZipEntry[] = [
    {
      name: "manifest.json",
      data: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`),
    },
    {
      name: "steps.jsonl",
      data: new TextEncoder().encode(`${steps.map((step) => JSON.stringify(step)).join("\n")}\n`),
    },
    ...Object.entries(artifacts).map(([name, data]) => ({ name, data })),
  ];
  const bytes = encodeZip(entries);
  if (outputPath) await writeFile(outputPath, bytes);
  return { path: outputPath, bytes, bundle };
}

export async function importDlbTrace(bundlePath: string): Promise<DlbTraceBundle> {
  const bytes = await readFile(bundlePath);
  return importDlbTraceBytes(Uint8Array.from(bytes));
}

export function importDlbTraceBytes(bytes: Uint8Array): DlbTraceBundle {
  const entries = decodeZip(bytes);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const manifestEntry = byName.get("manifest.json");
  const stepsEntry = byName.get("steps.jsonl");
  if (!manifestEntry || !stepsEntry) {
    throw new Error("Bundle must contain manifest.json and steps.jsonl");
  }
  const manifest = JSON.parse(new TextDecoder().decode(manifestEntry.data)) as DlbTraceManifest;
  const steps = new TextDecoder()
    .decode(stepsEntry.data)
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as DlbTraceStep);
  const artifacts: Record<string, Uint8Array> = {};
  for (const entry of entries) {
    if (entry.name.startsWith("artifacts/")) artifacts[entry.name] = entry.data;
  }
  const bundle = { manifest, steps, artifacts };
  const leaks = scanTraceForSecrets(bundle);
  if (leaks.length) throw new Error(`Secret survived in ${leaks.join(", ")}`);
  return bundle;
}

/** Load a `.dlbtrace.zip`, validate schema + redaction, and print a step timeline. */
export async function replayTrace(
  bundlePath: string,
  options: { print?: boolean } = { print: true },
): Promise<DlbTraceReplayResult> {
  const bundle = await importDlbTrace(bundlePath);
  const errors = validateTraceBundle(bundle);
  const timeline = formatTraceTimeline(bundle);
  if (options.print !== false) process.stdout.write(timeline);
  return { ok: errors.length === 0, bundle, errors, timeline };
}

export function traceFromBundle(bundle: DlbTraceBundle): RunTrace {
  const trace = new RunTrace(bundle.manifest.runId, bundle.manifest.taskPrompt);
  for (const step of bundle.steps) {
    if (step.decisionRoute) trace.noteInferenceDecision(step.decisionRoute);
    trace.noteTool("HostComputer", step.timings.exec_ms, {
      capture_ms: step.timings.capture_ms,
      uia_ms: step.timings.uia_ms,
      ttft_ms: step.timings.ttft_ms,
      exec_ms: step.timings.exec_ms,
      grounding_tier: step.groundingTier ?? undefined,
      cache_hit: step.cacheHit,
      grounding: step.grounding ?? undefined,
    });
  }
  return trace;
}
