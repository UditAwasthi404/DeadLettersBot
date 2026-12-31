/** TRD §5.1 Bot + supporting approval types (BUILD_PLAN Phase 2 AutoReviewRule). */

import type { PolicyRule } from "./execution.ts";

export type PermissionLevel = 0 | 1 | 2 | 3;

export interface AutoReviewRule {
  actionPattern: string;
  mode: "require" | "always_allow";
}

export interface ApprovalPolicy {
  autoReviewRules: AutoReviewRule[];
  defaultLevel: PermissionLevel;
  /** Declarative per-app / per-domain / per-tier allow and deny rules. */
  policyRules?: PolicyRule[];
}

export interface BotMemorySettings {
  agentScope: boolean;
  userScope: boolean;
  projectScope: boolean;
  projectId?: string;
}

export interface Bot {
  id: string;
  accountId: string;
  name: string;
  systemPrompt: string;
  profileText: string;
  role: "main" | "peer" | "subagent";
  skills: string[];
  tools: string[];
  /** Runs on the connected desktop. Missing rows default to always_confirm. */
  localMachineAccess?: "never" | "always_confirm" | "always_allow";
  /** At most one bot on the account may control the user's real computer. */
  hostMaster?: boolean;
  /** Stored preference. This self-hosted build does not upload conversation data. */
  retainData?: boolean;
  memorySettings: BotMemorySettings;
  approvalSettings: ApprovalPolicy;
  /** Saved provider and model. A provider plus model is a strict action pin. */
  inferenceSettings?: {
    providerId?: string;
    model?: string;
    cheapProviderId?: string;
    cheapModel?: string;
    fallbackProviderId?: string;
  };
  createdAt: Date;
  updatedAt: Date;
}
