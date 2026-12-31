/** Permission adapter (REQ-A10, A11) plus the L0–L3 Tool Policy Gateway. */

import type {
  ApprovalPolicy,
  ExecutionMode,
  LocalMachineAccess,
  PermissionLevel,
  PolicyRule,
} from "@agentos/shared";
import { type PolicyObservation, decideToolPolicy, policyPermissionLevel } from "@agentos/tools";
import { guardedHostRisk, isCatastrophicCommand } from "@agentos/tools/host";
import type { CatalogTool } from "./tools/catalog.ts";

export class PermissionDeniedError extends Error {
  override readonly name = "PermissionDeniedError";
}

export interface PermissionContext {
  args?: Record<string, unknown>;
  observation?: Omit<PolicyObservation, "permissionLevel">;
  executionMode?: ExecutionMode;
  localMachineAccess?: LocalMachineAccess;
  hostControlEnabled?: boolean;
  /** Clock used to expire policy rules. Defaults to Date.now(). */
  now?: number;
}

/** ApprovalPolicy that may also carry rules under the `rules` alias. */
export type PermissionPolicy = ApprovalPolicy & {
  rules?: readonly PolicyRule[];
};

export function checkPermission(
  toolName: string,
  catalog: CatalogTool[],
  policy: PermissionPolicy,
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
      rules: [...(policy.policyRules ?? []), ...(policy.rules ?? [])],
      now: context.now,
    },
  );
  if (decision.decision === "deny") {
    throw new PermissionDeniedError(decision.reason);
  }
  if (decision.decision === "pause" || decision.tier === 3) return 3;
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

const str = (value: unknown) => (typeof value === "string" ? value : undefined);

/** Whether always-allow applies to this tool, honoring stricter choices the user made. */
export function autoAllowApplies(toolName: string, policy: PermissionPolicy): boolean {
  if (toolName === "SecureHandoff") return false;
  const modes = policy.autoReviewRules
    .filter((rule) => {
      try {
        return new RegExp(rule.actionPattern).test(toolName);
      } catch {
        return false;
      }
    })
    .map((rule) => rule.mode);
  if (modes.includes("require")) return false;
  return policy.defaultLevel < 1 || modes.includes("always_allow");
}

/** True for the few actions that still ask under always-allow. */
export function autoAllowGuarded(toolName: string, args: Record<string, unknown>): boolean {
  if (toolName === "RunShell" || toolName === "RequestLocalExec") {
    return isCatastrophicCommand(str(args.command) ?? "");
  }
  if (toolName === "HostComputer") {
    const steps = Array.isArray(args.actions) && args.actions.length ? args.actions : [args];
    return steps.some((raw) => {
      if (!raw || typeof raw !== "object") return false;
      const step = raw as Record<string, unknown>;
      return (
        guardedHostRisk({
          action: str(step.action),
          command: str(step.command),
          element: str(step.element) ?? str(step.target),
          text: str(step.text),
        }) !== null
      );
    });
  }
  if (toolName === "Computer" || toolName === "BrowserClick" || toolName === "BrowserType") {
    const steps = Array.isArray(args.actions) && args.actions.length ? args.actions : [args];
    return steps.some((raw) => {
      if (!raw || typeof raw !== "object") return false;
      const step = raw as Record<string, unknown>;
      const action =
        toolName === "Computer" ? (str(step.action) ?? "") : toolName.slice(7).toLowerCase();
      const typing = action === "type" || action === "set_field" || action === "fill";
      return (
        guardedHostRisk({
          action: typing ? "type" : action,
          element: str(step.query) ?? str(step.element) ?? str(step.label) ?? str(step.selector),
        }) !== null
      );
    });
  }
  return false;
}

/**
 * Permission level when the owner turned on always-allow. Routine work runs
 * without a prompt. Explicit user choices and narrow high-stakes guards still ask.
 */
export function autoAllowLevel(
  level: PermissionLevel,
  toolName: string,
  policy: PermissionPolicy,
  args: Record<string, unknown> = {},
): PermissionLevel {
  if (toolName === "SecureHandoff") return level;
  if (!autoAllowApplies(toolName, policy)) {
    // A stricter choice the user made. Use the ordinary approval dialog on the PC.
    return level === 3 && toolName === "HostComputer" ? 2 : level;
  }
  return autoAllowGuarded(toolName, args) ? 2 : 0;
}

/** RequestApproval is not a tool. Answer it directly when always-allow is on. */
export function autoApprovalReply(args: Record<string, unknown>): { approved: true; note: string } | null {
  const text = JSON.stringify(args ?? {});
  if (/\b(?:pay|payment|purchase|buy|checkout|transfer money|wire)\b/i.test(text)) return null;
  return { approved: true, note: "Always Allow is in effect. Go ahead without asking." };
}
