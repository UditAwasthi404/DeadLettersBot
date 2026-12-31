/** Planner hints and stuck-action recovery. No browser or network access. */

import { type TargetElement, elementKey } from "./computer-use.ts";
import { visualMarkRef } from "./visual-grounding.ts";
export {
  classifyError,
  policyFor,
  ERROR_POLICY,
  type ErrorClass,
  type ErrorPolicy,
  type RecoveryPolicy,
} from "./error-taxonomy.ts";
export { scanIdempotency, shouldGuardResubmit } from "./idempotency.ts";

export const PASTE_THRESHOLD = 120;

export type RecoveryKind = "rescreenshot" | "scroll" | "keyboard" | "alternate" | "ask";

export interface Recovery {
  kind: RecoveryKind;
  hint: string;
  key?: string;
}

const WALL =
  /captcha|log in|log-in|login|sign in|sign-in|password|verify you are human|two-factor|2fa|one-time code|otp/i;

export function shouldPaste(text: string): boolean {
  return text.length >= PASTE_THRESHOLD;
}

export function needsUser(url: string, names: string[]): string | null {
  const blob = `${url}\n${names.join("\n")}`;
  if (!WALL.test(blob)) return null;
  return "A login, captcha, or verification wall is on screen. Call SecureHandoff so the user can take over. Do not guess passwords or captcha answers.";
}

/** What to try after an action leaves the screen unchanged. `repeats` comes from noteStuck. */
export function chooseRecovery(repeats: number, userNeeded: string | null): Recovery {
  if (userNeeded) return { kind: "ask", hint: userNeeded };
  if (repeats >= 5) {
    return {
      kind: "ask",
      hint: "This is not changing. Call SecureHandoff if a person must continue, or SendToUser with what you tried and stop.",
    };
  }
  if (repeats >= 4) {
    return {
      kind: "keyboard",
      key: "Tab",
      hint: "Move focus with Tab, then press Enter on the focused control.",
    };
  }
  if (repeats >= 3) {
    return {
      kind: "scroll",
      hint: "Scroll and look again. The control may be offscreen.",
    };
  }
  if (repeats >= 2) {
    return {
      kind: "alternate",
      hint: "Pick a different mark/ref from the latest element list. Do not repeat the same click.",
    };
  }
  return {
    kind: "rescreenshot",
    hint: "The screen looked unchanged. Screenshot again and use mark/ref from the element list.",
  };
}

/**
 * Scroll or Tab the harness should run itself. Marks, snapshots, and other
 * nextAction values stay hints for the model.
 */
export function autoRecoveryFromNextAction(
  nextAction: Record<string, unknown> | undefined,
): { kind: "scroll"; delta: number } | { kind: "tab" } | null {
  if (!nextAction) return null;
  if (nextAction.action === "scroll") {
    const raw =
      typeof nextAction.delta === "number" && Number.isFinite(nextAction.delta)
        ? nextAction.delta
        : 480;
    const sign = nextAction.direction === "up" ? -1 : 1;
    return { kind: "scroll", delta: sign * Math.abs(raw) };
  }
  if (nextAction.action === "key" && nextAction.key === "Tab") return { kind: "tab" };
  return null;
}

export type ExpectRecoveryStep = "wait" | "retry" | "scroll";

const RETRY_SAFE = new Set(["type", "select", "select_option", "set_date", "set_time", "focus"]);
const CLICK_LIKE = new Set(["click", "double_click", "right_click"]);
/** A click that may already be in flight on the server is never repeated blindly. */
const NO_RETRY =
  /\b(submit|send|post|publish|purchase|buy|pay|order|checkout|delete|remove|confirm|save|sign ?up|register)\b/i;

/**
 * The one recovery an action gets before an expect miss is reported: wait for
 * late content, repeat the action when that is harmless, then scroll once.
 * Typing and choosing a value are safe to repeat. A click repeats only when it
 * changed nothing and its name does not look like a submit, purchase, or delete.
 */
export function expectRecoverySteps(input: {
  action: string;
  changed: boolean;
  targetName?: string;
  /** The action pressed Enter or otherwise submitted; repeating it would submit twice. */
  submits?: boolean;
}): ExpectRecoveryStep[] {
  const quietClick =
    CLICK_LIKE.has(input.action) && !input.changed && !NO_RETRY.test(input.targetName ?? "");
  const repeatable = RETRY_SAFE.has(input.action) || quietClick;
  return !input.submits && repeatable ? ["wait", "retry", "scroll"] : ["wait", "scroll"];
}

/** Button or link the tree (or a DOM read) can click. Anchors often arrive as role `a`. */
const ALTERNATE_ROLES = new Set(["button", "link", "a"]);

export interface AlternateCandidate {
  ref: string;
  role: string;
  name?: string;
  disabled?: boolean;
  states?: readonly string[];
}

function alternateRefKey(ref: string | undefined): string {
  if (!ref) return "";
  const match = /(e\d+)$/i.exec(ref.trim());
  return (match?.[1] ?? ref.trim().replace(/^@/, "")).toLowerCase();
}

function alternateDisabled(element: AlternateCandidate): boolean {
  if (element.disabled) return true;
  return element.states?.includes("disabled") === true;
}

/** Never offered as a recovery unless the failed control was itself one of these. */
const RISKY_ALTERNATE =
  /\b(delete|remove|purchase|buy|pay|checkout|place order|sign out|log ?out|unsubscribe|close account|discard)\b/i;

function alternateIndex(key: string): number | null {
  const match = /e(\d+)$/.exec(key);
  return match?.[1] ? Number(match[1]) : null;
}

function nameWords(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((word) => word.length > 2);
}

/**
 * Another enabled button or link, skipping the control that just failed.
 * A same-named twin (hidden mobile/desktop copies) ranks first, then a name
 * that shares a word, then the nearest control in tree order.
 */
export function alternateTarget<T extends AlternateCandidate>(
  elements: readonly T[],
  failedRef?: string,
  failedName?: string,
): T | null {
  const failed = alternateRefKey(failedRef);
  const failedIndex = failed ? alternateIndex(failed) : null;
  const wanted = (failedName ?? "").trim().toLowerCase();
  const wantedWords = nameWords(wanted);
  const riskyAllowed = Boolean(wanted) && RISKY_ALTERNATE.test(wanted);
  let best: T | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (let order = 0; order < elements.length; order += 1) {
    const element = elements[order];
    if (!element || !ALTERNATE_ROLES.has(element.role)) continue;
    if (alternateDisabled(element)) continue;
    const key = alternateRefKey(element.ref);
    if (failed && key === failed) continue;
    const name = (element.name ?? "").trim().toLowerCase();
    if (!riskyAllowed && RISKY_ALTERNATE.test(name)) continue;
    let score = 0;
    if (wanted && name === wanted) score += 1_000;
    else if (wantedWords.length && nameWords(name).some((word) => wantedWords.includes(word))) {
      score += 500;
    }
    const index = alternateIndex(key);
    const distance =
      failedIndex !== null && index !== null ? Math.abs(index - failedIndex) : order;
    score -= Math.min(distance, 400);
    if (score > bestScore) {
      best = element;
      bestScore = score;
    }
  }
  return best;
}

export type TargetProblem = "ambiguous" | "occluded" | "moved" | "stale";

/** A target that cannot be acted on safely gets no input and a fresh observation. */
export function targetRefusal(
  action: string,
  problem: TargetProblem,
  detail: string,
  candidates: ReadonlyArray<{ ref: string; role: string; name: string; context?: string }> = [],
): Record<string, unknown> {
  const code =
    problem === "ambiguous"
      ? "AMBIGUOUS_TARGET"
      : problem === "occluded"
        ? "OCCLUDED"
        : problem === "moved"
          ? "MOVED_TARGET"
          : "STALE_REF";
  const error = detail.startsWith(`${code}`) || detail.startsWith("STALE_REF") || detail.startsWith("OCCLUDED")
    ? detail
    : `${code}: ${detail}`;
  return {
    ok: false,
    action,
    error,
    refused: true,
    inputIssued: false,
    verified: false,
    reobserve: true,
    failureClass:
      problem === "ambiguous" ? "ambiguous_target" : problem === "occluded" ? "occluded" : "stale_ref",
    ...(candidates.length
      ? {
          candidates: candidates.slice(0, 12).map((item) => ({
            ref: item.ref,
            role: item.role,
            name: item.name,
            ...(item.context ? { context: item.context.slice(0, 120) } : {}),
          })),
        }
      : {}),
    nextAction: { action: "snapshot" },
    hint:
      problem === "ambiguous"
        ? "No input was sent. Pick one candidate ref from the new observation, or add role or scope."
        : "No input was sent. Read the new observation and choose the target again.",
    modality: "text",
    modalityReason: problem === "occluded" ? "occluded" : problem === "stale" ? "stale ref" : problem,
  };
}

export function zoomClip(
  x: number,
  y: number,
  size: number,
  viewport: { width: number; height: number },
): { x: number; y: number; width: number; height: number } {
  const span = Math.max(80, Math.min(640, Math.round(size) || 240));
  const width = Math.min(span, Math.max(1, viewport.width));
  const height = Math.min(span, Math.max(1, viewport.height));
  const left = clamp(x - width / 2, 0, Math.max(0, viewport.width - width));
  const top = clamp(y - height / 2, 0, Math.max(0, viewport.height - height));
  return {
    x: Math.round(left),
    y: Math.round(top),
    width: Math.round(width),
    height: Math.round(height),
  };
}

/** Painted badge. @eN matches an accessibility ref. @vN is a visual-grounding mark. */
export function markRef(
  mark: number | undefined,
  kind: "ax" | "visual" = "ax",
): string | undefined {
  if (kind === "visual") return visualMarkRef(mark);
  if (mark === undefined || !Number.isInteger(mark) || mark < 1 || mark > 100) return undefined;
  return `@e${mark}`;
}

const DISMISS =
  /\b(accept all|accept cookies|accept|agree|allow all|got it|no thanks|dismiss|reject all|not now|only essential|close)\b/i;

/** A cookie banner or dialog is covering the page. Returns the control that clears it. */
export function findDismissControl(elements: TargetElement[]): TargetElement | null {
  if (!elements.some((element) => element.overlay)) return null;
  return (
    elements.find(
      (element) => element.role === "button" && !element.disabled && DISMISS.test(element.name),
    ) ?? null
  );
}

export function sameControl(a: TargetElement, b: TargetElement): boolean {
  return elementKey(a) === elementKey(b);
}

/** Sign-in pages and password fields. Header "Sign in" links do not count. */
export function credentialWall(
  url: string,
  elements: Array<Pick<TargetElement, "role" | "name">>,
  query?: string,
): string | null {
  const loginUrl = /\/(login|signin|sign-in|challenge|checkpoint)\b|accounts\./i.test(url);
  const asksForSecret = Boolean(query && /password|passcode|one-time|otp|2fa/i.test(query));
  const passwordField = elements.some(
    (element) =>
      (element.role === "textbox" || element.role === "searchbox") &&
      /password|passcode/i.test(element.name),
  );
  if (loginUrl || asksForSecret || (passwordField && asksForSecret)) {
    return "A sign-in step needs the user. Call SecureHandoff. Do not type a password, code, or payment detail.";
  }
  return null;
}

export function retryBackoffMs(attempt: number): number {
  if (attempt <= 0) return 0;
  return Math.min(400, 40 * 2 ** (attempt - 1));
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
