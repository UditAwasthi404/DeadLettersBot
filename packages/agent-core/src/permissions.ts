/** Permission adapter (REQ-A10, A11) plus the L0–L3 Tool Policy Gateway. */

import type {
  ApprovalPolicy,
  ExecutionMode,
  LocalMachineAccess,
  PermissionLevel,
} from "@agentos/shared";
import { decideToolPolicy, policyPermissionLevel } from "@agentos/tools";
import type { CatalogTool } from "./tools/catalog.ts";

export class PermissionDeniedError extends Error {
  override readonly name = "PermissionDeniedError";
}

export interface PermissionContext {
  args?: Record<string, unknown>;
  observation?: {
    url?: string;
    domain?: string;
    windowTitle?: string;
    app?: string;
    isPassword?: boolean;
    inputType?: string;
    autocomplete?: string;
    elementName?: string;
  };
  executionMode?: ExecutionMode;
  localMachineAccess?: LocalMachineAccess;
  hostControlEnabled?: boolean;
}

export function checkPermission(
  toolName: string,
  catalog: CatalogTool[],
  policy: ApprovalPolicy,
  context: PermissionContext = {},
): PermissionLevel {
  const tool = catalog.find((t) => t.name === toolName);
  if (!tool) {
    throw new PermissionDeniedError("unadvertised tool");
  }

  const decision = decideToolPolicy(
    toolName,
    context.args ?? {},
    { ...(context.observation ?? {}), permissionLevel: tool.permissionLevel },
    {
      approvalPolicy: policy,
      executionMode: context.executionMode,
      localMachineAccess: context.localMachineAccess,
      hostControlEnabled: context.hostControlEnabled,
      rules: policy.policyRules,
    },
  );
  if (decision.decision === "deny") {
    throw new PermissionDeniedError(decision.reason);
  }
  if (decision.decision === "pause") return 3;
  if (decision.decision === "confirm") return 2;

  const matching = policy.autoReviewRules.filter((rule) => {
    try {
      return new RegExp(rule.actionPattern).test(toolName);
    } catch {
      return false;
    }
  });
  // Level 3 is reserved for SecureHandoff. An Auto Review "require" rule
  // should force the ordinary per-action approval dialog instead.
  if (matching.some((rule) => rule.mode === "require")) return 2;
  if (matching.some((rule) => rule.mode === "always_allow") && decision.tier < 3) return 0;

  const fallback = Math.max(tool.permissionLevel, policy.defaultLevel) as PermissionLevel;
  if (decision.decision === "allow") {
    // Keep existing catalog behaviour for tools the gateway already allowed,
    // unless the bot default is stricter than L1.
    if (policy.defaultLevel >= 2) return policy.defaultLevel;
    return 0;
  }
  return Math.max(fallback, policyPermissionLevel(decision)) as PermissionLevel;
}
