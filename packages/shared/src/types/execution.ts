/** Runtime execution mode and declarative tool-policy rules (PRD Pillar 4). */

export type ExecutionMode = "sandbox" | "protected_pc";

export type PolicyTier = 0 | 1 | 2 | 3;

export type PolicyDecisionKind = "allow" | "confirm" | "pause" | "deny";

export type SensitiveReason = "password" | "2fa" | "payment" | "destructive";

export type LocalMachineAccess = "never" | "always_confirm" | "always_allow";

/** Resolved destination for one task. "host" is this PC. */
export type TaskDestinationKind = "chat" | "vm" | "host";

/** Who currently owns input on a controlled surface. */
export type ControlOwner = "bot" | "user" | "handoff" | "none";

export interface PolicyRule {
  id?: string;
  effect: "allow" | "deny";
  /** Match a permission tier. L3 allow rules are ignored. */
  tier?: PolicyTier;
  app?: string;
  domain?: string;
  action?: string;
  tool?: string;
  expiresAt?: string;
}

export interface ToolPolicyConfig {
  executionMode: ExecutionMode;
  rules: PolicyRule[];
  localMachineAccess?: LocalMachineAccess;
  hostControlEnabled?: boolean;
}

export const DEFAULT_EXECUTION_MODE: ExecutionMode = "sandbox";

export function isExecutionMode(value: unknown): value is ExecutionMode {
  return value === "sandbox" || value === "protected_pc";
}

export function parseExecutionMode(
  value: unknown,
  fallback: ExecutionMode = DEFAULT_EXECUTION_MODE,
): ExecutionMode {
  return isExecutionMode(value) ? value : fallback;
}

export function isPolicyDecisionKind(value: unknown): value is PolicyDecisionKind {
  return value === "allow" || value === "confirm" || value === "pause" || value === "deny";
}
