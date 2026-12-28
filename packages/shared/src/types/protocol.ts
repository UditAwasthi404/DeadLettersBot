/** TRD §3.2 + ARCHITECTURE.md §9 WebSocket gateway frames. */

import type { Attachment, TokenUsage } from "./turn.ts";

export type ApprovalDecision = "allow_once" | "deny" | "always_allow";

/** Client → Server */

export interface SendPromptFrame {
  type: "sendPrompt";
  agentId: string;
  prompt: string;
  attachments: Attachment[];
  nonce: string;
  /** When set, attach the turn to this conversation; otherwise latest/open for the bot. */
  conversationId?: string;
  routingOptions?: {
    machineId?: string;
    priority?: boolean;
    /** "host" is this PC. "vm" is the cloud browser. Omit to route from the prompt. */
    surface?: "host" | "vm";
  };
}

export interface InterruptFrame {
  type: "interrupt";
  agentId: string;
  runId: string;
}

export interface PauseFrame {
  type: "pause";
  agentId: string;
  runId: string;
}

export interface ResumeFrame {
  type: "resume";
  agentId: string;
  runId: string;
}

export interface ApproveFrame {
  type: "approve";
  agentId: string;
  runId: string;
  actionId: string;
  decision: ApprovalDecision;
}

export interface ReturnToBotFrame {
  type: "returnToBot";
  agentId: string;
  runId: string;
}

export interface LocalExecResultFrame {
  type: "localExecResult";
  runId: string;
  actionId: string;
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface HostComputerResultFrame {
  type: "hostComputerResult";
  runId: string;
  actionId: string;
  ok: boolean;
  result: unknown;
}

export interface HostControlStateFrame {
  type: "hostControlState";
  enabled: boolean;
  masterBotId: string | null;
  machineId: string;
  mouseSpeed?: "instant" | "fast" | "visible";
  helper?: "off" | "starting" | "running" | "failed" | "unknown";
  helperError?: string;
  updatedAt?: number;
  executionMode?: "sandbox" | "protected_pc";
}

export interface HostControlAckFrame {
  type: "hostControlAck";
  ok: boolean;
  detail?: string;
}

export interface HostComputerProgressFrame {
  type: "hostComputerProgress";
  agentId: string;
  runId: string;
  actionId: string;
  label: string;
  thumbnail?: string;
}

export interface RtcIceCandidateInit {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
}

export interface RtcOfferFrame {
  type: "rtcOffer";
  agentId: string;
  sessionId: string;
  sdp: string;
}

export interface RtcIceFrame {
  type: "rtcIce";
  agentId: string;
  sessionId: string;
  candidate: RtcIceCandidateInit | null;
}

export interface VoiceUtteranceFrame {
  type: "voiceUtterance";
  agentId: string;
  runId?: string;
  utteranceId: string;
  transcript?: string;
  audioBase64?: string;
  mimeType?: string;
  durationMs?: number;
}

export type ClientFrame =
  | SendPromptFrame
  | InterruptFrame
  | PauseFrame
  | ResumeFrame
  | ApproveFrame
  | ReturnToBotFrame
  | LocalExecResultFrame
  | HostComputerResultFrame
  | HostControlStateFrame
  | HostComputerProgressFrame
  | SensitiveGatePausedFrame
  | HumanTakeoverRequiredFrame
  | RtcOfferFrame
  | RtcIceFrame
  | VoiceUtteranceFrame;

/** Server → Client */

export interface AcceptedFrame {
  type: "accepted";
  echoId: string;
  nonce: string;
}

export interface TokenFrame {
  type: "token";
  agentId: string;
  runId: string;
  delta: string;
}

export interface ActivityFrame {
  type: "activity";
  agentId: string;
  runId: string;
  step: number;
  stepBudget: number;
  label: string;
  plan?: string;
  /** Live checklist. Completed rows stay visible as the agent finishes steps. */
  checklist?: Array<{ title: string; state: "pending" | "running" | "completed" | "failed" }>;
  /** Small JPEG, base64, only when it is already under the UI budget. */
  thumbnail?: string;
}

export interface ToolStartFrame {
  type: "toolStart";
  agentId: string;
  runId: string;
  toolName: string;
  params: Record<string, unknown>;
}

export interface ToolEndFrame {
  type: "toolEnd";
  agentId: string;
  runId: string;
  toolName: string;
  result: unknown;
}

export interface ApprovalRequiredFrame {
  type: "approvalRequired";
  agentId: string;
  runId: string;
  actionId: string;
  actionDescription: string;
}

export interface NeedsApprovalFrame {
  type: "needsApproval";
  agentId: string;
  runId: string;
  actionId: string;
  actionDescription: string;
  permissionLevel: number;
}

export interface MessageFrame {
  type: "message";
  agentId: string;
  runId: string;
  content: string;
  endTurn: boolean;
}

/** One tool invocation inside a turn, with browser boot called out separately. */
export interface RunStepTiming {
  tool: string;
  /** Tool body only. Browser connect time is `browserEnsureMs`, not included here. */
  durationMs: number;
  /** ensureBrowser time charged to this step. Null when the browser was already up. */
  browserEnsureMs: number | null;
  capture_ms?: number;
  uia_ms?: number;
  ttft_ms?: number;
  exec_ms?: number;
  grounding_tier?: 1 | 2 | 3 | 4;
  cache_hit?: boolean;
  grounding?: "native" | "cdp" | "uia" | "ocr" | "vision" | "cache" | "human";
}

export interface StageLatencySummary {
  median: number | null;
  p95: number | null;
  count: number;
}

export interface RunStageLatencySummary {
  capture_ms: StageLatencySummary;
  uia_ms: StageLatencySummary;
  ttft_ms: StageLatencySummary;
  exec_ms: StageLatencySummary;
}

/** Server-side turn clock. Attached to settled and error frames. */
export interface RunTimings {
  totalMs: number;
  timeToFirstTokenMs: number | null;
  modelCallCount: number;
  /** First cold ensureBrowser of the turn, including VM wake. Null if no browser started. */
  browserColdStartMs: number | null;
  /** Cumulative prompt tokens served from provider prefix cache across turn steps. */
  cachedPromptTokens?: number;
  /** Cumulative prompt tokens written into provider prefix cache across turn steps. */
  cacheWritePromptTokens?: number;
  steps: RunStepTiming[];
  stages?: RunStageLatencySummary;
}

export interface SettledFrame {
  type: "settled";
  agentId: string;
  runId: string;
  usage: TokenUsage;
  timings?: RunTimings;
}

export interface ErrorFrame {
  type: "error";
  agentId: string;
  runId: string;
  code: string;
  message: string;
  timings?: RunTimings;
}

export interface SecureHandoffFrame {
  type: "secureHandoff";
  agentId: string;
  runId: string;
  reason: string;
}

export interface SensitiveGatePausedFrame {
  type: "sensitive_gate_paused";
  agentId: string;
  runId: string;
  reason: "password" | "2fa" | "payment" | "destructive";
  detail?: string;
}

export interface HumanTakeoverRequiredFrame {
  type: "human_takeover_required";
  agentId: string;
  runId: string;
  reason: "password" | "2fa" | "payment" | "destructive";
  detail?: string;
}

export interface LocalExecRequestFrame {
  type: "localExecRequest";
  agentId: string;
  runId: string;
  actionId: string;
  command: string;
  cwd?: string;
}

export interface HostComputerRequestFrame {
  type: "hostComputerRequest";
  agentId: string;
  runId: string;
  actionId: string;
  machineId: string;
  args: Record<string, unknown>;
  approved?: boolean;
  approvedCategory?: string;
}

export interface RtcAnswerFrame {
  type: "rtcAnswer";
  agentId: string;
  sessionId: string;
  ok: boolean;
  sdp?: string;
  fallback?: "rfb";
  reason?: string;
}

export interface VoiceSteerAckFrame {
  type: "voiceSteerAck";
  agentId: string;
  runId?: string;
  utteranceId: string;
  applied: "steered" | "prompted" | "ignored";
  transcript?: string;
}

export type ServerFrame =
  | AcceptedFrame
  | TokenFrame
  | ActivityFrame
  | ToolStartFrame
  | ToolEndFrame
  | ApprovalRequiredFrame
  | NeedsApprovalFrame
  | MessageFrame
  | SettledFrame
  | ErrorFrame
  | SecureHandoffFrame
  | SensitiveGatePausedFrame
  | HumanTakeoverRequiredFrame
  | LocalExecRequestFrame
  | HostComputerRequestFrame
  | HostControlAckFrame
  | RtcAnswerFrame
  | RtcIceFrame
  | VoiceSteerAckFrame;

export type WsFrame = ClientFrame | ServerFrame;
