/**
 * Speculative 2–4 action micro-batches for the Windows fast lane.
 * Each action after the first carries a precondition; a mismatch aborts early.
 */

export const HOST_SPECULATIVE_BATCH_LIMIT = 4;

export interface MicroBatchPrecondition {
  expectWindow?: string;
  expectElement?: string;
  expectDigest?: string;
}

export interface MicroBatchStep {
  action: string;
  element?: string;
  text?: string;
  key?: string;
  submit?: boolean;
  mark?: number;
  ms?: number;
  query?: string;
  expectWindow?: string;
  expectElement?: string;
  expectDigest?: string;
}

export interface MicroBatchState {
  frontWindow: string;
  focusedElement?: string;
  digest?: string;
  elements?: readonly string[];
}

const DETERMINISTIC = new Set(["focus", "click", "type", "key", "wait", "elements", "screenshot"]);
const RISKY =
  /\b(delete|remove|erase|pay|buy|purchase|checkout|send|post|publish|share|submit|password|install)\b/i;

export function isDeterministicMicroStep(step: MicroBatchStep): boolean {
  if (!DETERMINISTIC.has(step.action)) return false;
  const hay = `${step.element ?? ""} ${step.text ?? ""} ${step.key ?? ""}`;
  return !RISKY.test(hay);
}

export function planSpeculativeBatch(
  steps: readonly MicroBatchStep[],
  state: MicroBatchState,
): MicroBatchStep[] | null {
  if (steps.length < 2 || steps.length > HOST_SPECULATIVE_BATCH_LIMIT) return null;
  if (!steps.every(isDeterministicMicroStep)) return null;
  return steps.map((step, index) => {
    if (index === 0) return { ...step };
    return {
      ...step,
      expectWindow: step.expectWindow ?? state.frontWindow,
      ...(step.expectElement || state.focusedElement
        ? { expectElement: step.expectElement ?? state.focusedElement }
        : {}),
      ...(step.expectDigest || state.digest
        ? { expectDigest: step.expectDigest ?? state.digest }
        : {}),
    };
  });
}

/** Common deterministic pairs the fast lane can emit without a model call. */
export function speculativeBatchForIntent(
  kind: "focus-type-enter" | "click-wait-read",
  input: {
    windowId?: string;
    element?: string;
    text?: string;
    frontWindow: string;
    digest?: string;
  },
): MicroBatchStep[] | null {
  if (kind === "focus-type-enter") {
    if (!input.element || !input.text) return null;
    return planSpeculativeBatch(
      [
        ...(input.windowId ? [{ action: "focus", element: input.windowId }] : []),
        { action: "click", element: input.element },
        { action: "type", element: input.element, text: input.text, submit: true },
        { action: "key", key: "enter" },
      ].slice(0, HOST_SPECULATIVE_BATCH_LIMIT),
      { frontWindow: input.frontWindow, focusedElement: input.element, digest: input.digest },
    );
  }
  if (!input.element) return null;
  return planSpeculativeBatch(
    [
      { action: "click", element: input.element },
      { action: "wait", ms: 300 },
      { action: "elements", query: input.element },
    ],
    { frontWindow: input.frontWindow, digest: input.digest },
  );
}

export function checkMicroBatchPrecondition(
  step: MicroBatchStep,
  state: MicroBatchState,
): string | null {
  if (step.expectWindow && state.frontWindow && step.expectWindow !== state.frontWindow) {
    return `precondition failed: expected window "${step.expectWindow}", now "${state.frontWindow}"`;
  }
  if (step.expectElement) {
    const focused = (state.focusedElement ?? "").toLowerCase();
    const names = (state.elements ?? []).map((name) => name.toLowerCase());
    const wanted = step.expectElement.toLowerCase();
    if (focused && focused !== wanted && !names.includes(wanted)) {
      return `precondition failed: expected control "${step.expectElement}"`;
    }
    if (!focused && names.length && !names.includes(wanted)) {
      return `precondition failed: expected control "${step.expectElement}"`;
    }
  }
  if (step.expectDigest && state.digest && !state.digest.startsWith(step.expectDigest)) {
    return "precondition failed: UIA/DOM digest changed";
  }
  return null;
}

export function abortMicroBatchOnFocusChange(input: {
  expectedWindow: string;
  currentWindow: string;
  expectedFocus?: string;
  currentFocus?: string;
}): string | null {
  if (input.expectedWindow && input.currentWindow && input.expectedWindow !== input.currentWindow) {
    return `unexpected window change: "${input.expectedWindow}" -> "${input.currentWindow}"`;
  }
  if (
    input.expectedFocus &&
    input.currentFocus &&
    input.expectedFocus.toLowerCase() !== input.currentFocus.toLowerCase()
  ) {
    return `unexpected focus change: "${input.expectedFocus}" -> "${input.currentFocus}"`;
  }
  return null;
}
