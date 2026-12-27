/**
 * E2 — Model router: validation/extraction/summary → cheap; planning/recovery → frontier.
 * Config via bot inferenceSettings + env.
 */

export type RouteKind =
  | "validate"
  | "extract"
  | "summary"
  | "intent"
  | "plan"
  | "recover"
  | "act"
  | "ground"
  | "verify";

export interface RouteTarget {
  kind: RouteKind;
  tier: "cheap" | "frontier";
  providerId?: string;
  model?: string;
}

export interface RouterConfig {
  cheapProviderId?: string;
  cheapModel?: string;
  frontierProviderId?: string;
  frontierModel?: string;
}

const CHEAP: ReadonlySet<RouteKind> = new Set(["validate", "extract", "summary", "intent", "act"]);

export function defaultRouterConfig(): RouterConfig {
  return {
    cheapProviderId: process.env.AGENTOS_CHEAP_PROVIDER?.trim() || undefined,
    cheapModel: process.env.AGENTOS_CHEAP_MODEL?.trim() || undefined,
    frontierProviderId: process.env.AGENTOS_FRONTIER_PROVIDER?.trim() || undefined,
    frontierModel: process.env.AGENTOS_FRONTIER_MODEL?.trim() || undefined,
  };
}

/** Merge bot.inferenceSettings-style fields with env defaults. */
export function routerConfigFromInference(settings?: {
  providerId?: string;
  model?: string;
  cheapProviderId?: string;
  cheapModel?: string;
}): RouterConfig {
  const base = defaultRouterConfig();
  return {
    cheapProviderId: settings?.cheapProviderId ?? base.cheapProviderId,
    cheapModel: settings?.cheapModel ?? base.cheapModel,
    frontierProviderId: settings?.providerId ?? base.frontierProviderId,
    frontierModel: settings?.model ?? base.frontierModel,
  };
}

export function routeModel(
  kind: RouteKind,
  config: RouterConfig = defaultRouterConfig(),
): RouteTarget {
  const tier = CHEAP.has(kind) ? "cheap" : "frontier";
  if (tier === "cheap") {
    return {
      kind,
      tier,
      providerId: config.cheapProviderId ?? config.frontierProviderId,
      model: config.cheapModel ?? config.frontierModel,
    };
  }
  return {
    kind,
    tier,
    providerId: config.frontierProviderId ?? config.cheapProviderId,
    model: config.frontierModel ?? config.cheapModel,
  };
}

export function isCheapKind(kind: RouteKind): boolean {
  return CHEAP.has(kind);
}

export interface System1CallRecord {
  toolName: string;
  actionSummary: string;
  ok: boolean;
  verified?: boolean;
  blockedSignature?: boolean;
  forceReplan?: boolean;
  askUser?: boolean;
  error?: string;
}

export interface DualModelControllerState {
  lastTier: "system1" | "system2" | null;
  lastItemKey: string;
  needsRecovery: boolean;
  recoveryReason: string;
  lastFailedCall: string | null;
  itemStrikes: Map<string, number>;
  pinnedSystem2Items: Set<string>;
  system1History: System1CallRecord[];
}

export function createDualModelState(): DualModelControllerState {
  return {
    lastTier: null,
    lastItemKey: "default",
    needsRecovery: false,
    recoveryReason: "",
    lastFailedCall: null,
    itemStrikes: new Map(),
    pinnedSystem2Items: new Set(),
    system1History: [],
  };
}

export interface DualModelSelectInput {
  stepIndex: number;
  hasExecutor: boolean;
  dualModelEnabled?: boolean;
  hasActivePlan: boolean;
  activeItemKey: string;
  redirectedThisStep?: boolean;
  verifierHeldLastStep?: boolean;
}

export interface DualModelDecision {
  tier: "system1" | "system2";
  reason: string;
  handoffNote: string | null;
  pinnedItem: boolean;
}

export function formatSystem1Handoff(
  activeItemKey: string,
  history: readonly System1CallRecord[],
  lastFailedCall: string | null,
): string {
  const lines = [
    "[System 1 Handoff]",
    `Active checklist item: ${activeItemKey}`,
    `Routine executor steps completed before escalation (${history.length}):`,
    ...history.map((entry, idx) => {
      const status = !entry.ok
        ? `ERROR(${entry.error ?? "failed"})`
        : entry.verified === false
          ? "UNVERIFIED"
          : entry.blockedSignature
            ? "BLOCKED_REPEAT"
            : "OK";
      return `${idx + 1}. ${entry.toolName} ${entry.actionSummary} -> ${status}`;
    }),
  ];
  if (lastFailedCall) {
    lines.push(
      `Failed action — DO NOT repeat verbatim; inspect the current screenshot/tree and choose an alternate target or recovery step: ${lastFailedCall}`,
    );
  }
  return lines.join("\n");
}

export function selectDualModelTier(
  state: DualModelControllerState,
  input: DualModelSelectInput,
): DualModelDecision {
  const enabled = input.dualModelEnabled ?? process.env.AGENTOS_DUAL_MODEL !== "0";
  const itemKey = input.activeItemKey.trim() || "default";
  state.lastItemKey = itemKey;
  const pinnedItem = state.pinnedSystem2Items.has(itemKey);

  let tier: "system1" | "system2" = "system1";
  let reason = "routine planned step";

  if (!enabled || !input.hasExecutor) {
    tier = "system2";
    reason = "dual-model disabled or executor unavailable";
  } else if (input.stepIndex === 0) {
    tier = "system2";
    reason = "initial frontier planning step";
  } else if (input.redirectedThisStep) {
    tier = "system2";
    reason = "mid-run user redirect";
  } else if (input.verifierHeldLastStep) {
    tier = "system2";
    reason = "completion verifier hold";
  } else if (state.needsRecovery) {
    tier = "system2";
    reason = state.recoveryReason || "step failure recovery";
  } else if (pinnedItem) {
    tier = "system2";
    reason = "2-strike checklist hysteresis lock";
  } else if (!input.hasActivePlan) {
    tier = "system2";
    reason = "no active plan or checklist";
  }

  let handoffNote: string | null = null;
  if (state.lastTier === "system1" && tier === "system2" && state.system1History.length > 0) {
    handoffNote = formatSystem1Handoff(itemKey, state.system1History, state.lastFailedCall);
    state.system1History = [];
    state.lastFailedCall = null;
  }

  if (tier === "system2") {
    state.needsRecovery = false;
    state.recoveryReason = "";
  }
  state.lastTier = tier;

  return { tier, reason, handoffNote, pinnedItem };
}

export function noteDualModelStepOutcome(
  state: DualModelControllerState,
  input: {
    activeItemKey: string;
    calls: readonly System1CallRecord[];
    verifierHeld?: boolean;
  },
): void {
  const itemKey = input.activeItemKey.trim() || "default";
  if (state.lastTier === "system1" && input.calls.length > 0) {
    state.system1History.push(...input.calls);
    if (state.system1History.length > 10) {
      state.system1History.splice(0, state.system1History.length - 10);
    }
  }

  const anomaly = input.calls.find(
    (call) =>
      !call.ok ||
      call.verified === false ||
      call.blockedSignature === true ||
      call.forceReplan === true ||
      call.askUser === true,
  );

  if (anomaly || input.verifierHeld) {
    const desc = anomaly
      ? `${anomaly.toolName} ${anomaly.actionSummary}${anomaly.error ? ` (${anomaly.error})` : anomaly.verified === false ? " (verified=false)" : ""}`
      : "SendToUser held by completion verifier";
    state.needsRecovery = true;
    state.recoveryReason = anomaly
      ? anomaly.blockedSignature
        ? "blocked repeated signature"
        : anomaly.forceReplan
          ? "loop detector forceReplan"
          : anomaly.verified === false
            ? "unverified action outcome"
            : "tool error"
      : "completion verifier hold";
    state.lastFailedCall = desc;

    if (state.lastTier === "system1") {
      const strikes = (state.itemStrikes.get(itemKey) ?? 0) + 1;
      state.itemStrikes.set(itemKey, strikes);
      if (strikes >= 2) {
        state.pinnedSystem2Items.add(itemKey);
      }
    }
  } else {
    state.needsRecovery = false;
    state.recoveryReason = "";
    if (state.lastTier === "system2") {
      state.system1History = [];
      state.lastFailedCall = null;
    }
  }
}
