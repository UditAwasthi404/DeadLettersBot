/**
 * Deterministic Tool Policy Gateway (L0–L3).
 * The model never chooses the tier. Same inputs always yield the same decision.
 */

import type {
  ApprovalPolicy,
  ExecutionMode,
  LocalMachineAccess,
  PolicyDecisionKind,
  PolicyRule,
  PolicyTier,
  SensitiveReason,
} from "@agentos/shared";
import { needsWatchMode, tierForAction } from "./safety-gates.ts";
import { HOST_BATCH_LIMIT } from "./host-computer.ts";
import { type SensitiveObservation, detectSensitiveSurface } from "./sensitive-gate.ts";

export interface PolicyObservation extends SensitiveObservation {
  app?: string;
  permissionLevel?: number;
}

/** The app, domain, action and tool named by the rule that decided a verdict. */
export type PolicyScope = Pick<PolicyRule, "app" | "domain" | "action" | "tool">;

export interface PolicyDecision {
  decision: PolicyDecisionKind;
  tier: PolicyTier;
  reason: string;
  sensitiveReason: SensitiveReason | null;
  skipScreenshot: boolean;
  cacheable: boolean;
  scope?: PolicyScope;
  expiresAt?: string;
}

/** ApprovalPolicy plus an optional alias for policyRules. */
export type ScopedApprovalPolicy = ApprovalPolicy & {
  rules?: readonly PolicyRule[];
};

export interface PolicyContext {
  executionMode?: ExecutionMode;
  localMachineAccess?: LocalMachineAccess;
  hostControlEnabled?: boolean;
  rules?: readonly PolicyRule[];
  approvalPolicy?: ScopedApprovalPolicy;
  now?: number;
}

const L0_TOOLS = new Set([
  "ReadFile",
  "ListDirectory",
  "SearchWeb",
  "FetchURL",
  "BrowserScreenshot",
  "BrowserExtractContent",
  "BrowserWaitForElement",
  "BrowserScroll",
  "ReadMemory",
  "SendToUser",
  "GetDynamicTools",
  "GetSubagentStatus",
  "ReadTranscript",
  "CompleteSkillStep",
]);

const L1_TOOLS = new Set([
  "WriteFile",
  "AppendFile",
  "WriteMemory",
  "DeleteMemory",
  "BrowserNavigate",
  "BrowserClick",
  "BrowserType",
  "Computer",
  "CreateSubagent",
  "SteerSubagent",
  "CancelSubagent",
  "SendToAgent",
]);

const L2_TOOLS = new Set([
  "RunShell",
  "RequestLocalExec",
  "BrowserEvaluate",
  "ConnectorCall",
  "MCPCall",
  "CallDynamicTool",
  "PublishApp",
]);

const L3_TOOLS = new Set(["DeleteFile", "SecureHandoff"]);

const L0_HOST = new Set(["screenshot", "elements", "windows", "wait", "move", "scroll"]);
const L1_HOST = new Set([
  "launch",
  "focus",
  "click",
  "double_click",
  "right_click",
  "drag",
  "type",
  "key",
]);

const CONNECTOR_READ = /^(List|Read|Get|Query)/;
const CONNECTOR_WRITE = /^(Send|Create|Update|Delete|Write|Share|Post|Apply)/;

function hostOf(observation: PolicyObservation): string {
  if (observation.domain?.trim()) return observation.domain.trim().toLowerCase();
  if (!observation.url) return "";
  try {
    return new URL(observation.url).host.toLowerCase();
  } catch {
    return "";
  }
}

function ruleAlive(rule: PolicyRule, now: number): boolean {
  if (!rule.expiresAt) return true;
  const ts = Date.parse(rule.expiresAt);
  return Number.isFinite(ts) ? ts > now : rule.effect === "deny";
}

function ruleBounds(rule: PolicyRule): Pick<PolicyDecision, "scope" | "expiresAt"> {
  const scope: PolicyScope = {};
  if (rule.app) scope.app = rule.app;
  if (rule.domain) scope.domain = rule.domain;
  if (rule.action) scope.action = rule.action;
  if (rule.tool) scope.tool = rule.tool;
  const bounds: Pick<PolicyDecision, "scope" | "expiresAt"> = {};
  if (Object.keys(scope).length > 0) bounds.scope = scope;
  if (rule.expiresAt && Number.isFinite(Date.parse(rule.expiresAt))) {
    bounds.expiresAt = rule.expiresAt;
  }
  return bounds;
}

function ruleMatches(
  rule: PolicyRule,
  tool: string,
  args: Record<string, unknown>,
  observation: PolicyObservation,
  tier: PolicyTier,
): boolean {
  if (rule.tool && rule.tool.toLowerCase() !== tool.toLowerCase()) return false;
  if (rule.tier !== undefined && rule.tier !== tier) return false;
  if (rule.action) {
    const action = String(args.action ?? tool).toLowerCase();
    if (action !== rule.action.toLowerCase() && tool.toLowerCase() !== rule.action.toLowerCase()) {
      return false;
    }
  }
  if (rule.app) {
    const app = (observation.app ?? observation.windowTitle ?? "").toLowerCase();
    if (!app.includes(rule.app.toLowerCase())) return false;
  }
  if (rule.domain) {
    const domain = hostOf(observation).replace(/\.$/, "");
    const scope = rule.domain.trim().toLowerCase().replace(/\.$/, "");
    if (!scope || (domain !== scope && !domain.endsWith("." + scope))) return false;
  }
  return true;
}

export function classifyToolTier(
  tool: string,
  args: Record<string, unknown> = {},
  observation: PolicyObservation = {},
): { tier: PolicyTier; sensitiveReason: SensitiveReason | null; detail: string } {
  const sensitive = detectSensitiveSurface({
    ...observation,
    action: String(args.action ?? observation.action ?? tool),
    text: typeof args.text === "string" ? args.text : observation.text,
    command: typeof args.command === "string" ? args.command : observation.command,
    submit: args.submit === true || observation.submit === true,
    elementName:
      (typeof args.element === "string" ? args.element : undefined) ?? observation.elementName,
  });
  if (sensitive.sensitive && sensitive.reason) {
    return { tier: 3, sensitiveReason: sensitive.reason, detail: sensitive.detail };
  }

  if (tool === "HostComputer") {
    const action = String(args.action ?? "screenshot");
    if (L0_HOST.has(action)) return { tier: 0, sensitiveReason: null, detail: "host read-only" };
    const command = String(args.command ?? "");
    if (action === "run" && /\b(rm\s+-rf|remove-item|del\s+\/|format\s)/i.test(command)) {
      return { tier: 3, sensitiveReason: "destructive", detail: "destructive host command" };
    }
    if (action === "run") return { tier: 2, sensitiveReason: null, detail: "host shell" };
    const target = String(args.element ?? args.target ?? "");
    if (/\b(send|post|submit|publish)\b/i.test(target) || args.submit === true) {
      return { tier: 2, sensitiveReason: null, detail: "host external submit" };
    }
    if (/\b(delete|uninstall|pay|buy|checkout)\b/i.test(target)) {
      return {
        tier: 3,
        sensitiveReason: /\b(pay|buy|checkout)\b/i.test(target) ? "payment" : "destructive",
        detail: "host destructive or payment control",
      };
    }
    if (L1_HOST.has(action) || action === "batch") {
      return { tier: 1, sensitiveReason: null, detail: "host reversible local" };
    }
    return { tier: 1, sensitiveReason: null, detail: "host action" };
  }

  if (tool === "ConnectorCall") {
    const action = String(args.action ?? "");
    if (CONNECTOR_READ.test(action))
      return { tier: 0, sensitiveReason: null, detail: "connector read" };
    if (CONNECTOR_WRITE.test(action) || action === "DeleteEvent" || action === "DeleteRecord") {
      if (/Delete/i.test(action)) {
        return { tier: 3, sensitiveReason: "destructive", detail: "connector delete" };
      }
      return { tier: 2, sensitiveReason: null, detail: "connector write" };
    }
    return { tier: 2, sensitiveReason: null, detail: "connector call" };
  }

  if (tool === "Computer" || tool.startsWith("Browser")) {
    const action = String(args.action ?? tool.replace(/^Browser/, "").toLowerCase());
    const siteTier = tierForAction(action, String(args.query ?? args.element ?? args.text ?? ""));
    if (siteTier === "payments") {
      return { tier: 3, sensitiveReason: "payment", detail: "browser payment action" };
    }
    if (siteTier === "submit" || args.submit === true) {
      return { tier: 2, sensitiveReason: null, detail: "browser submit" };
    }
    if (
      observation.url &&
      needsWatchMode(observation.url) &&
      (action === "type" || action === "click")
    ) {
      return { tier: 2, sensitiveReason: null, detail: "watch-mode domain" };
    }
    if (L0_TOOLS.has(tool) || action === "screenshot" || action === "extract") {
      return { tier: 0, sensitiveReason: null, detail: "browser read-only" };
    }
    return { tier: 1, sensitiveReason: null, detail: "browser local action" };
  }

  if (L3_TOOLS.has(tool)) {
    return {
      tier: 3,
      sensitiveReason: tool === "SecureHandoff" ? "password" : "destructive",
      detail: `${tool} is L3`,
    };
  }
  if (L2_TOOLS.has(tool)) return { tier: 2, sensitiveReason: null, detail: `${tool} is L2` };
  if (L0_TOOLS.has(tool)) return { tier: 0, sensitiveReason: null, detail: `${tool} is L0` };
  if (L1_TOOLS.has(tool)) return { tier: 1, sensitiveReason: null, detail: `${tool} is L1` };

  const declared = observation.permissionLevel;
  if (declared === 0 || declared === 1 || declared === 2 || declared === 3) {
    return {
      tier: declared,
      sensitiveReason: declared === 3 ? "password" : null,
      detail: "catalog level",
    };
  }
  return { tier: 2, sensitiveReason: null, detail: "unknown tool defaults to L2" };
}

function autoReviewHit(
  tool: string,
  policy: ApprovalPolicy | undefined,
): "require" | "always_allow" | null {
  if (!policy) return null;
  const matching = policy.autoReviewRules.filter((rule) => {
    try {
      return new RegExp(rule.actionPattern).test(tool);
    } catch {
      return false;
    }
  });
  if (matching.some((rule) => rule.mode === "require")) return "require";
  if (matching.some((rule) => rule.mode === "always_allow")) return "always_allow";
  return null;
}

/**
 * decideToolPolicy(tool, args, observation) -> allow | confirm | pause | deny
 */
export function decideToolPolicy(
  tool: string,
  args: Record<string, unknown> = {},
  observation: PolicyObservation = {},
  context: PolicyContext = {},
): PolicyDecision {
  if (tool === "HostComputer" && (args.action === "batch" || args.actions !== undefined)) {
    const steps = args.actions;
    if (!Array.isArray(steps) || !steps.length || steps.length > HOST_BATCH_LIMIT ||
      (args.action !== undefined && args.action !== "batch") ||
      steps.some((step) => !step || typeof step !== "object" || Array.isArray(step) ||
        typeof step.action !== "string" || step.action === "batch" || step.actions !== undefined)) {
      return { decision: "deny", tier: 1, reason: "Invalid host batch.", sensitiveReason: null,
        skipScreenshot: true, cacheable: false };
    }
    // A scoped grant on one child never authorizes another child. Apply the
    // envelope's policy as well, so a rule denying batches still takes priority.
    const priority = { allow: 0, confirm: 1, pause: 2, deny: 3 };
    const clock = { ...context, now: context.now ?? Date.now() };
    const decisions = [{ action: "batch" }, ...steps].map((step) =>
      decideSingleToolPolicy(tool, step, observation, clock));
    const strictest = decisions.reduce((a,b) => priority[a.decision] > priority[b.decision] ||
      (a.decision === b.decision && a.tier >= b.tier) ? a : b);
    return { ...strictest, cacheable: false, skipScreenshot: decisions.some(d => d.skipScreenshot) };
  }
  return decideSingleToolPolicy(tool, args, observation, context);
}

function decideSingleToolPolicy(
  tool: string,
  args: Record<string, unknown>,
  observation: PolicyObservation,
  context: PolicyContext,
): PolicyDecision {
  const classified = classifyToolTier(tool, args, observation);
  const tier = classified.tier;
  const now = context.now ?? Date.now();
  const rules = [
    ...(context.rules ?? []),
    ...(context.approvalPolicy?.policyRules ?? []),
    ...(context.approvalPolicy?.rules ?? []),
  ].filter((rule) => ruleAlive(rule, now));
  const mode = context.executionMode ?? "sandbox";
  const sensitive = detectSensitiveSurface({
    ...observation,
    action: String(args.action ?? observation.action ?? tool),
    text: typeof args.text === "string" ? args.text : observation.text,
    command: typeof args.command === "string" ? args.command : observation.command,
    submit: args.submit === true,
    elementName:
      (typeof args.element === "string" ? args.element : undefined) ?? observation.elementName,
  });

  const matched = rules.filter((rule) => ruleMatches(rule, tool, args, observation, tier));
  const denyRule = matched.find((rule) => rule.effect === "deny");
  if (denyRule) {
    return {
      decision: "deny",
      tier,
      reason: "Denied by a user policy rule.",
      sensitiveReason: classified.sensitiveReason,
      skipScreenshot: sensitive.skipScreenshot,
      cacheable: false,
      ...ruleBounds(denyRule),
    };
  }

  if (tool === "HostComputer" && context.executionMode === "sandbox") {
    return {
      decision: "deny",
      tier,
      reason: "Sandbox mode does not control the user's real PC.",
      sensitiveReason: classified.sensitiveReason,
      skipScreenshot: true,
      cacheable: false,
    };
  }

  if (tool === "HostComputer" && (context.hostControlEnabled === false || context.localMachineAccess === "never")) {
    return {
      decision: "deny", tier, reason: "This computer has not granted host control.",
      sensitiveReason: classified.sensitiveReason, skipScreenshot: true, cacheable: false,
    };
  }

  if (tier === 3) {
    return {
      decision: "pause",
      tier,
      reason: classified.detail || "L3 actions always pause for the user.",
      sensitiveReason: classified.sensitiveReason ?? sensitive.reason ?? "destructive",
      skipScreenshot: true,
      cacheable: false,
    };
  }

  const allowRule = matched.find((rule) => rule.effect === "allow");
  const review = autoReviewHit(tool, context.approvalPolicy);
  if (review === "require") {
    return {
      decision: "confirm",
      tier: Math.max(tier, 2) as PolicyTier,
      reason: "Auto Review requires approval.",
      sensitiveReason: classified.sensitiveReason,
      skipScreenshot: sensitive.skipScreenshot,
      cacheable: false,
    };
  }

  if (tier === 0 || allowRule || review === "always_allow") {
    return {
      decision: "allow",
      tier,
      reason: allowRule ? "Allowed by a user policy rule." : classified.detail,
      sensitiveReason: null,
      skipScreenshot: false,
      cacheable: tier <= 1,
      ...(allowRule ? ruleBounds(allowRule) : {}),
    };
  }

  if (tier === 1) {
    if (tool === "HostComputer" && mode === "protected_pc" && context.localMachineAccess === "always_confirm") {
      return {
        decision: "confirm",
        tier,
        reason: "Protected PC localMachineAccess is always_confirm.",
        sensitiveReason: null,
        skipScreenshot: false,
        cacheable: false,
      };
    }
    return {
      decision: "allow",
      tier,
      reason: classified.detail,
      sensitiveReason: null,
      skipScreenshot: false,
      cacheable: true,
    };
  }

  return {
    decision: "confirm",
    tier,
    reason: classified.detail || "L2 actions require approval.",
    sensitiveReason: classified.sensitiveReason,
    skipScreenshot: sensitive.skipScreenshot,
    cacheable: false,
  };
}

export function policyPermissionLevel(decision: PolicyDecision): 0 | 1 | 2 | 3 {
  if (decision.decision === "allow") return 0;
  if (decision.decision === "confirm") return 2;
  if (decision.decision === "pause") return 3;
  return 2;
}
