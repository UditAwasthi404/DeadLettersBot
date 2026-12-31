/** TRD §5.2 Turn / Step. */

import type { ModelMessage, ToolCall, ToolResult } from "./messages.ts";

export interface Attachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  /** Blob store key or inline data URI for small payloads. */
  uri: string;
}

export interface TurnInput {
  prompt: string;
  attachments: Attachment[];
  nonce: string;
  senderBotId?: string;
  hopCount?: number;
  priority?: boolean;
  skillId?: string;
  routineId?: string;
  routineRunId?: string;
  retryAttempt?: number;
  subagentId?: string;
  stepBudget?: number;
  /** Composer target. "host" is this PC, "vm" is the cloud browser. Omitted means route from the prompt. */
  surface?: "host" | "vm" | "chat";
  destination?: "host" | "vm" | "chat";
  placement?: {
    version: 1;
    placement: "chat" | "local_vm" | "cloud_vm" | "on_my_pc" | "auto";
    deviceId?: string;
    handoffPolicy?: "manual" | "unattended";
  };
  resolvedPlacement?: "chat" | "local_vm" | "cloud_vm" | "on_my_pc";
  /** One-turn Preview. Host requests may read, and every mutating action is refused. */
  preview?: boolean;
  /** Last durable in-turn checkpoint, used to resume interrupted turns. */
  resumeCheckpointBlobId?: string;
  resumeStepIndex?: number;
  /** External Slack/Teams thread. Kept out of the bot's personal conversation. */
  channelThread?: string;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** Provider reported prompt cache tokens. */
  cachedPromptTokens?: number;
  cacheWritePromptTokens?: number;
  /** Provider-reported totals, or a local estimate when the provider sent none. */
  source?: "provider" | "estimate";
}

export type TurnType = "user" | "peer" | "routine" | "wake" | "subagent";
export type TurnState = "pending" | "running" | "settled" | "cancelled" | "error";

export interface Step {
  id: string;
  turnId: string;
  index: number;
  modelMessages: ModelMessage[];
  toolCalls: ToolCall[];
  toolResults: ToolResult[];
  checkpointBlobId?: string;
  createdAt: Date;
}

export interface Turn {
  id: string;
  botId: string;
  runId: string;
  type: TurnType;
  input: TurnInput;
  state: TurnState;
  steps: Step[];
  checkpointRootId?: string;
  summaryArchiveId?: string;
  usage?: TokenUsage;
  createdAt: Date;
  settledAt?: Date;
}
