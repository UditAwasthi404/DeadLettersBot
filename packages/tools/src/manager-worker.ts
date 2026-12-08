/**
 * B1 — Manager owns checklist; Worker executes current item only.
 * After each item Manager rewrites remaining from latest observation.
 * Only Validator (B2) may tick items to completed.
 */

import { validateSubgoal, type ValidatorInput, type ValidatorResult } from "./validator.ts";

export type ChecklistState = "pending" | "running" | "completed" | "failed";

export interface ChecklistItem {
  title: string;
  state: ChecklistState;
}

export interface ManagerState {
  goal: string;
  items: ChecklistItem[];
  /** Index of the current running item, or -1. */
  current: number;
}

export function createManager(goal: string, steps: readonly string[]): ManagerState {
  const items = steps
    .map((s) => s.replace(/^\s*(?:\d+[\).\]]\s*|[-*]\s+)/, "").trim())
    .filter(Boolean)
    .slice(0, 12)
    .map((title) => ({ title, state: "pending" as const }));
  return { goal: goal.trim().slice(0, 400), items, current: -1 };
}

/** Worker focus: only the current checklist item title. */
export function workerFocus(state: ManagerState): string | null {
  const item = state.items[state.current];
  if (!item || item.state === "completed" || item.state === "failed") return null;
  return item.title;
}

/** Start the next pending item (Manager assigns work). */
export function assignNext(state: ManagerState): ManagerState {
  const items = state.items.map((it) =>
    it.state === "running" ? { ...it, state: "pending" as const } : it,
  );
  const idx = items.findIndex((it) => it.state === "pending");
  if (idx < 0) return { ...state, items, current: -1 };
  items[idx] = { ...items[idx]!, state: "running" };
  return { ...state, items, current: idx };
}

/**
 * Apply Validator result. Only DONE ticks the running item completed.
 * Manager then rewrites remaining titles from observation hints when provided.
 */
export function applyValidator(
  state: ManagerState,
  result: ValidatorResult,
  opts?: { rewriteRemaining?: string[] },
): ManagerState {
  if (state.current < 0 || state.current >= state.items.length) return state;
  const items = state.items.map((it) => ({ ...it }));
  const cur = items[state.current]!;
  if (result.tickChecklist && result.verdict === "DONE") {
    items[state.current] = { ...cur, state: "completed" };
  } else if (result.verdict === "BLOCKED") {
    items[state.current] = { ...cur, state: "failed" };
  }
  // else NOT_DONE: keep running / pending so Worker retries

  let next: ManagerState = { ...state, items };
  if (opts?.rewriteRemaining?.length) {
    next = rewriteRemaining(next, opts.rewriteRemaining);
  }
  if (result.tickChecklist && result.verdict === "DONE") {
    next = assignNext(next);
  }
  return next;
}

/** Manager rewrites unfinished items from latest observation / plan. */
export function rewriteRemaining(state: ManagerState, lines: readonly string[]): ManagerState {
  const done = state.items.filter((it) => it.state === "completed");
  const fresh = lines
    .map((s) => s.replace(/^\s*(?:\d+[\).\]]\s*|[-*]\s+)/, "").trim())
    .filter(Boolean)
    .slice(0, 12)
    .map((title) => ({ title, state: "pending" as ChecklistState }));
  const items = [...done, ...fresh];
  const running = items.findIndex((it) => it.state === "pending");
  if (running >= 0) items[running] = { ...items[running]!, state: "running" };
  return { ...state, items, current: running };
}

export function checklistFrames(
  state: ManagerState,
): Array<{ title: string; state: ChecklistState }> {
  return state.items.map((it) => ({ title: it.title, state: it.state }));
}

/** End-to-end: validate worker step then update Manager (only DONE ticks). */
export function managerAfterWorker(
  state: ManagerState,
  input: Omit<ValidatorInput, "subgoal"> & { subgoal?: string },
  rewriteRemainingLines?: string[],
): { state: ManagerState; validation: ValidatorResult } {
  const subgoal = input.subgoal ?? workerFocus(state) ?? state.goal;
  const validation = validateSubgoal({ ...input, subgoal });
  const next = applyValidator(state, validation, {
    rewriteRemaining: rewriteRemainingLines,
  });
  return { state: next, validation };
}
