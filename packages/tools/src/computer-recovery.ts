/** Planner hints and stuck-action recovery. No browser or network access. */

import { type TargetElement, elementKey } from "./computer-use.ts";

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

export function alternateTarget(
  elements: TargetElement[],
  failedRef?: string,
): TargetElement | null {
  return (
    elements.find(
      (element) => element.role === "button" && !element.disabled && element.ref !== failedRef,
    ) ?? null
  );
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

/** The painted badge @eN is the same id as the accessibility-tree ref. */
export function markRef(mark: number | undefined): string | undefined {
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
