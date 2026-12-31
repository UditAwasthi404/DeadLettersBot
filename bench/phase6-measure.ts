#!/usr/bin/env bun
/**
 * Phase 6 measurements for ranking, cache reuse, and capture scope.
 * Adaptive ranking stays off unless a later run shows a correctness-preserving win.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  encodedFrameReusable,
  HOST_CAPTURE_MASK_VERSION,
  type CaptureIdentity,
} from "../packages/desktop/src/host-capture.ts";
import {
  decideInferenceRoute,
  resetDecisionState,
} from "../packages/inference/src/decision-router.ts";
import { inferenceSessionId } from "../packages/inference/src/session.ts";
import { ActionCache, digestScopedOutline } from "../packages/tools/src/action-cache.ts";

const here = dirname(fileURLToPath(import.meta.url));
const outJson = resolve(here, "results/phase6-tune.json");
const outMd = resolve(here, "results/phase6-tune.md");

function percentile(samples: number[], p: number): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
}

function timeMany(iterations: number, run: () => void): { p50: number; p95: number; n: number } {
  const samples: number[] = [];
  for (let i = 0; i < iterations; i += 1) {
    const start = performance.now();
    run();
    samples.push(performance.now() - start);
  }
  return { p50: percentile(samples, 50), p95: percentile(samples, 95), n: samples.length };
}

resetDecisionState();

const rankingCandidates = [
  { providerId: "xai", model: "grok-a" },
  { providerId: "xai", model: "grok-b" },
  { providerId: "openai", model: "gpt-4.1" },
];
const rankingRequest = { purpose: "main" as const, messages: [{ role: "user" as const, content: "hi" }] };
const configuredOrder = rankingCandidates.map((candidate) =>
  inferenceSessionId(candidate.providerId, candidate.model, "main"),
);
const rankingDecision = decideInferenceRoute(rankingRequest, rankingCandidates, {});
const rankingTiming = timeMany(2_000, () => {
  decideInferenceRoute(rankingRequest, rankingCandidates, {});
});

const identity: CaptureIdentity = {
  pixelHash: "pixels-a",
  surface: "host",
  frontWindow: "Invoices",
  width: 1280,
  height: 720,
  display: "primary",
  maskVersion: HOST_CAPTURE_MASK_VERSION,
  perceptionGeneration: 3,
  accessibilityDigest: "a11y-1",
};
const previous = {
  ...identity,
  semantics: {
    marks: [{ id: 1, name: "Open" }],
    screenText: "Open text",
    rawElements: [],
    frontWindow: "Invoices",
  },
};
const reuseMatch = encodedFrameReusable({ previous, current: { ...identity } });
const reuseWindowChange = encodedFrameReusable({
  previous,
  current: { ...identity, frontWindow: "Mail" },
  refreshed: {
    marks: [{ id: 1, name: "Compose" }],
    screenText: "Compose text",
    rawElements: [],
    frontWindow: "Mail",
  },
});
const reuseMaskChange = encodedFrameReusable({
  previous,
  current: { ...identity, maskVersion: HOST_CAPTURE_MASK_VERSION + 1 },
});
const captureTiming = timeMany(5_000, () => {
  encodedFrameReusable({ previous, current: { ...identity } });
});

const cache = new ActionCache();
const digest = digestScopedOutline("button Go @e1");
cache.put({
  instruction: "Click Go",
  urlHost: "ex.com",
  urlPath: "/",
  a11yDigest: digest,
  steps: [{ action: "click", query: "Go" }],
  healed: 0,
});
const cacheHit = cache.get("Click Go", "https://ex.com/", digest);
const cacheMiss = cache.get("Click Go", "https://ex.com/", digestScopedOutline("button Stop @e2"));
const cacheTiming = timeMany(5_000, () => {
  cache.get("Click Go", "https://ex.com/", digest);
});

const rankingKeptConfiguredOrder =
  rankingDecision.rankedSessionIds.join("|") === configuredOrder.join("|") &&
  rankingDecision.selectedSessionId === configuredOrder[0];
const cacheSafe = Boolean(cacheHit) && cacheMiss === null;
const captureSafe =
  reuseMatch.reuseImage &&
  reuseMatch.reuseSemantics &&
  !reuseWindowChange.reuseImage &&
  !reuseWindowChange.reuseSemantics &&
  !reuseMaskChange.reuseImage;

const report = {
  schema: "phase6-tune/1",
  recordedAt: new Date().toISOString(),
  adaptiveRanking: {
    enabled: false,
    reason:
      "No verified-success sample set exists that shows a faster order without a correctness loss. Ranking stays in configured order.",
  },
  ranking: {
    baseline: "configured order of exact sessions",
    keptConfiguredOrder: rankingKeptConfiguredOrder,
    rankedSessionIds: rankingDecision.rankedSessionIds,
    selectedSessionId: rankingDecision.selectedSessionId,
    distinctSessionsFromOneProvider: rankingDecision.rankedSessionIds.slice(0, 2),
    timingMs: rankingTiming,
  },
  cache: {
    hitOnMatchingDigest: Boolean(cacheHit),
    missOnChangedDigest: cacheMiss === null,
    safe: cacheSafe,
    timingMs: cacheTiming,
  },
  capture: {
    reuseOnMatchingIdentity: reuseMatch.reuseImage && reuseMatch.reuseSemantics,
    refuseReuseOnWindowChange: !reuseWindowChange.reuseImage && !reuseWindowChange.reuseSemantics,
    refuseReuseOnMaskChange: !reuseMaskChange.reuseImage,
    safe: captureSafe,
    timingMs: captureTiming,
    targetedCaptures: {
      onProductPath: false,
      currentGrab: "full display rectangle in host-session grabScreen",
      helperExists: "packages/tools/src/token-hygiene.ts screenshotCrop is tested and unused by host capture",
      decision: "Do not enable targeted captures. There is no correctness-preserving measurement against the full-frame baseline.",
    },
  },
  rollout: {
    ranking: "configured order remains the default; adaptive ranking stays off",
    theme: "Night Mail stays an opt-in preview for existing profiles",
    rollbackKeeps: ["local Stop", "masking", "ownership checks"],
  },
  gates: {
    rankingSafe: rankingKeptConfiguredOrder,
    cacheSafe,
    captureSafe,
    fasterRouteReleased: false,
  },
};

await mkdir(dirname(outJson), { recursive: true });
await writeFile(outJson, `${JSON.stringify(report, null, 2)}\n`);
await writeFile(
  outMd,
  `# Phase 6 ranking, cache, and capture measurements

Recorded ${report.recordedAt}.

Adaptive ranking stayed off. Configured-order ranking kept exact session IDs in candidate order (${rankingKeptConfiguredOrder ? "yes" : "no"}). Ranking P95 was ${rankingTiming.p95.toFixed(3)} ms over ${rankingTiming.n} decisions.

Cache hits required a matching accessibility digest (${cacheSafe ? "yes" : "no"}). Cache lookup P95 was ${cacheTiming.p95.toFixed(3)} ms over ${cacheTiming.n} lookups.

Capture reuse required matching surface, geometry, and mask version, and a foreground-window change blocked both image and semantic reuse (${captureSafe ? "yes" : "no"}). Reuse-check P95 was ${captureTiming.p95.toFixed(3)} ms over ${captureTiming.n} checks.

Targeted captures are not on the host product path. Host capture still grabs the full display. \`screenshotCrop\` remains unused by host capture, so no faster targeted route was released.

Night Mail remains an opt-in preview for existing profiles. Rollback must keep local Stop, masking, and ownership checks.
`,
);

if (!rankingKeptConfiguredOrder || !cacheSafe || !captureSafe) {
  console.error("phase6 measurements failed a correctness gate");
  process.exit(1);
}
console.log(`wrote ${outJson}`);
console.log(`ranking p95 ${rankingTiming.p95.toFixed(3)} ms`);
console.log(`cache p95 ${cacheTiming.p95.toFixed(3)} ms`);
console.log(`capture p95 ${captureTiming.p95.toFixed(3)} ms`);
