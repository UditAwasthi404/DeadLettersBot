/** Portable `.dlbtrace.zip` replay bundle schema (PRD Pillar 3 / TRD §7.2). */

import type { ExecutionMode, PolicyDecisionKind, PolicyTier } from "./execution.ts";
import type { RunStageLatencySummary } from "./protocol.ts";

export const DLBTRACE_SCHEMA_VERSION = 1 as const;

export type DlbTraceOutcome = "pass" | "fail";

export type DlbTraceGrounding = "native" | "cdp" | "uia" | "ocr" | "vision" | "cache" | "human";

export interface DlbTraceDiffSummary {
  added: string[];
  removed: string[];
  renamed: string[];
  changed?: string[];
}

export interface DlbTraceDecisionRoute {
  selectedProviderId: string | null;
  answeredBy: string | null;
  estimatedTokens: number;
  rankedProviderIds: string[];
  skipped: Array<{ providerId: string; code: string; detail: string }>;
}

export interface DlbTracePolicyRecord {
  tier: PolicyTier;
  decision: PolicyDecisionKind;
  reason: string;
}

export interface DlbTraceTimings {
  capture_ms: number;
  uia_ms: number;
  ttft_ms: number;
  exec_ms: number;
}

export interface DlbTraceStep {
  index: number;
  prompt: string;
  args: unknown;
  diff: DlbTraceDiffSummary;
  decisionRoute: DlbTraceDecisionRoute | null;
  groundingTier: 1 | 2 | 3 | 4 | null;
  grounding: DlbTraceGrounding | null;
  cacheHit: boolean;
  policy: DlbTracePolicyRecord | null;
  timings: DlbTraceTimings;
  action: unknown;
  outcome: {
    ok: boolean;
    status: string;
    detail?: string;
  };
  artifact?: string;
}

export interface DlbTraceGroundingBreakdown {
  native: number;
  cdp: number;
  uia: number;
  ocr: number;
  vision: number;
  cache: number;
  human: number;
  unknown: number;
}

export interface DlbTraceManifest {
  schemaVersion: typeof DLBTRACE_SCHEMA_VERSION;
  runId: string;
  appVersion: string;
  repoVersion: string;
  taskPrompt: string;
  executionMode: ExecutionMode;
  startedAt: string;
  endedAt: string;
  providerChain: string[];
  summary: {
    totalSteps: number;
    outcome: DlbTraceOutcome;
    stages: RunStageLatencySummary;
    cacheHitRate: number;
    groundingTierBreakdown: DlbTraceGroundingBreakdown;
    totalTokens: number;
    costEstimate: number;
  };
}

export interface DlbTraceBundle {
  manifest: DlbTraceManifest;
  steps: DlbTraceStep[];
  artifacts: Record<string, Uint8Array>;
}
