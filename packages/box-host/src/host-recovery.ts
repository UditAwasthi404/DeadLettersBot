/**
 * Bounded recovery for On-PC actions.
 * Off unless AGENTOS_HOST_RECOVERY=1. A refusal never replays the same input.
 */

export type HostRecoveryKind =
  | "none"
  | "refusal"
  | "stale"
  | "unmatched"
  | "unconfirmed"
  | "policy";

export interface HostRecoveryDecision {
  kind: HostRecoveryKind;
  invalidateQueue: boolean;
  reconcile: boolean;
  refreshOnce: boolean;
  retry: boolean;
  stop: boolean;
  reason: string;
}

const NONE: HostRecoveryDecision = {
  kind: "none",
  invalidateQueue: false,
  reconcile: false,
  refreshOnce: false,
  retry: false,
  stop: false,
  reason: "",
};

export function hostRecoveryEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.AGENTOS_HOST_RECOVERY === "1";
}

function rowOf(result: unknown): Record<string, unknown> {
  return result && typeof result === "object" ? (result as Record<string, unknown>) : {};
}

function textOf(row: Record<string, unknown>): string {
  return `${String(row.error ?? "")} ${String(row.summary ?? "")} ${String(row.reason ?? "")}`.toLowerCase();
}

/** Classify one host result. Unknown writes must be inspected before any retry. */
export function classifyHostRecovery(
  args: Record<string, unknown>,
  result: unknown,
): HostRecoveryDecision {
  const row = rowOf(result);
  const text = textOf(row);
  const action = String(args.action ?? "");
  const write = !["screenshot", "elements", "windows", "wait"].includes(action);

  if (row.policyDenied === true || row.approvalDenied === true || /policy|not allowed|permission/.test(text)) {
    return {
      kind: "policy",
      invalidateQueue: true,
      reconcile: false,
      refreshOnce: false,
      retry: false,
      stop: true,
      reason: "policy denial",
    };
  }
  if (row.paused === true || row.stopped === true || row.sensitiveGatePaused === true) {
    return {
      kind: "refusal",
      invalidateQueue: true,
      reconcile: false,
      refreshOnce: false,
      retry: false,
      stop: true,
      reason: "paused or stopped",
    };
  }
  if (row.stale === true || row.lostAck === true || /stale observation|observation changed/.test(text)) {
    return {
      kind: "stale",
      invalidateQueue: true,
      reconcile: write,
      refreshOnce: true,
      retry: false,
      stop: false,
      reason: "stale observation",
    };
  }
  if (
    row.inputIssued === false &&
    (row.ok === false || /no control|not found|unmatched|ambiguous|disabled/.test(text))
  ) {
    return {
      kind: "unmatched",
      invalidateQueue: true,
      reconcile: false,
      refreshOnce: true,
      retry: false,
      stop: false,
      reason: "target was not matched",
    };
  }
  if (write && (row.verified === false || row.uncertain === true || /unknown|unconfirmed/.test(text))) {
    return {
      kind: "unconfirmed",
      invalidateQueue: true,
      reconcile: true,
      refreshOnce: true,
      retry: false,
      stop: false,
      reason: "write was not confirmed",
    };
  }
  if (row.ok === false || row.forceReplan === true) {
    return {
      kind: "refusal",
      invalidateQueue: true,
      reconcile: write && row.inputIssued !== false,
      refreshOnce: true,
      retry: false,
      stop: false,
      reason: "action refused",
    };
  }
  return NONE;
}

export interface HostRefreshBudget {
  used: boolean;
}

/** One refresh, then replan. A second miss stops instead of looping. */
export function nextRecoveryStep(
  decision: HostRecoveryDecision,
  budget: HostRefreshBudget,
): HostRecoveryDecision {
  if (decision.kind === "none" || decision.stop || !decision.refreshOnce) return decision;
  if (budget.used) {
    return { ...decision, refreshOnce: false, stop: true, reason: `${decision.reason}; refresh already used` };
  }
  budget.used = true;
  return decision;
}
