/**
 * Short typed On-PC plans. Off unless AGENTOS_HOST_SHORT_PLANS=1.
 * At most four low-risk actions. Submissions and irreversible steps stay single.
 */

export const SHORT_PLAN_LIMIT = 4;

const LOW_RISK = new Set(["launch", "focus", "click", "type", "scroll", "wait", "key", "windows", "elements", "screenshot"]);

export function shortPlansEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.AGENTOS_HOST_SHORT_PLANS === "1";
}

export function lowRiskHostAction(args: Record<string, unknown>): boolean {
  const action = String(args.action ?? "");
  if (!LOW_RISK.has(action)) return false;
  if (args.submit === true) return false;
  if (action === "key" && /^(enter|return|delete|backspace)$/i.test(String(args.key ?? ""))) return false;
  if (action === "run") return false;
  if (typeof args.text === "string" && args.text.length > 200) return false;
  return true;
}

/** Read a model reply and accept its actions only when the short-plan flag is on. */
export function parseLanePlan(raw: string): Record<string, unknown>[] | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return parseShortPlan(JSON.parse(raw.slice(start, end + 1)));
  } catch {
    return null;
  }
}

/** Accept a plan only when every step is a low-risk host action. */
export function parseShortPlan(raw: unknown): Record<string, unknown>[] | null {
  if (!shortPlansEnabled()) return null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const actions = (raw as { actions?: unknown }).actions;
  if (!Array.isArray(actions) || actions.length < 2 || actions.length > SHORT_PLAN_LIMIT) return null;
  const steps: Record<string, unknown>[] = [];
  for (const item of actions) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const args = item as Record<string, unknown>;
    if (!lowRiskHostAction(args)) return null;
    steps.push(args);
  }
  return steps;
}

export interface PlanGate {
  stopped: boolean;
  revision: number;
  expectedRevision: number;
  targetPresent: boolean;
  permissionOk: boolean;
  previousVerified: boolean;
}

/** Each queued action is released only while the gate still holds. */
export function releaseNextPlanStep(queue: Record<string, unknown>[], gate: PlanGate): Record<string, unknown> | null {
  if (gate.stopped || gate.revision !== gate.expectedRevision || !gate.permissionOk) {
    queue.length = 0;
    return null;
  }
  if (!gate.previousVerified || !gate.targetPresent) {
    queue.length = 0;
    return null;
  }
  return queue.shift() ?? null;
}
