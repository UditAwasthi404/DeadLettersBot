/** Portable `.dlbtrace.zip` replay bundle schema (PRD Pillar 3 / TRD §7.2). */

import type {
  ActionResult,
  Decision,
  DecisionApiTask,
  Observation,
  PolicyVerdict,
  Route,
} from "./decision-api.ts";
import type { ExecutionMode, PolicyDecisionKind, PolicyTier } from "./execution.ts";
import type {
  RunStageLatencySummary,
  RunStepTiming,
  RunTimingSource,
  RunTimingVersion,
  RunTurnTiming,
} from "./protocol.ts";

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
  selectedSessionId?: string | null;
  rankedSessionIds?: string[];
  answeredSessionId?: string | null;
  attemptedSessionIds?: string[];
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
  decisionApi?: DlbTraceDecisionApiStep;
  /** Absent means 1: `timings.exec_ms` is inclusive and must not be summed. */
  timingVersion?: RunTimingVersion;
  timingSource?: RunTimingSource;
  /** Exact recorded samples. In v2, zeros in `timings` may stand for unknown values. */
  measurement?: RunStepTiming;
}

/** Run-level timing carried beside the v1 manifest. */
export interface DlbTraceRunTiming {
  version: RunTimingVersion;
  source: RunTimingSource;
  /** Recorded start label. Absent when `manifest.startedAt` is only the export time. */
  startedAt?: string;
  totalMs?: number;
  timeToFirstTokenMs?: number | null;
  modelCallCount?: number;
  browserColdStartMs?: number | null;
  cachedPromptTokens?: number;
  cacheWritePromptTokens?: number;
  turn?: RunTurnTiming;
  /** Some steps or the end of the run are missing. */
  partial?: boolean;
  droppedSteps?: number;
}

/** Decision API v2 records for one traced step. */
export interface DlbTraceDecisionApiStep {
  observation?: Observation;
  decision?: Decision;
  /** Shadow proposal evaluated without dispatching. */
  shadowDecision?: Decision;
  policyVerdict?: PolicyVerdict;
  result?: ActionResult;
  route?: Route;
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
  timing?: DlbTraceRunTiming;
}

export interface DlbTraceBundle {
  manifest: DlbTraceManifest;
  steps: DlbTraceStep[];
  artifacts: Record<string, Uint8Array>;
  /** Decision API task revisions in order. */
  taskRevisions?: DecisionApiTask[];
}
