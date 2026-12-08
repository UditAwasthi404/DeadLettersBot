/**
 * C5 — Harden loop/stall detection.
 * Hash (url, a11y digest, action); on 3 identical repeats force replan / handoff.
 * Complements noteStuck (2nd identical no-op) with a stronger loop gate.
 */

import { digestA11y, loopKey } from "./run-telemetry.ts";

export type LoopForce = "none" | "replan" | "handoff";

export interface LoopState {
  key: string;
  repeats: number;
}

export interface LoopVerdict {
  state: LoopState;
  /** True when this is the 2nd+ identical (url, digest, action) observation. */
  looping: boolean;
  /** After 3 identical repeats → replan; after 5 → handoff. */
  force: LoopForce;
  key: string;
}

export function emptyLoop(): LoopState {
  return { key: "", repeats: 0 };
}

export function noteLoop(
  state: LoopState,
  input: { url: string; a11yOutline: string; actionSig: string },
): LoopVerdict {
  const digest = digestA11y(input.a11yOutline);
  const key = loopKey(input.url, digest, input.actionSig);
  if (state.key === key && key !== "") {
    const repeats = state.repeats + 1;
    const force: LoopForce = repeats >= 5 ? "handoff" : repeats >= 3 ? "replan" : "none";
    return {
      state: { key, repeats },
      looping: repeats >= 1,
      force,
      key,
    };
  }
  return {
    state: { key, repeats: 0 },
    looping: false,
    force: "none",
    key,
  };
}

/** Hint text the runner / Computer result can surface. */
export function loopForceHint(force: LoopForce): string | null {
  if (force === "replan") {
    return "Loop detected (same url + a11y + action ×3). Replan from a fresh snapshot; do not repeat the same action.";
  }
  if (force === "handoff") {
    return "Loop detected (×5). Call SecureHandoff or SendToUser with what you tried and stop.";
  }
  return null;
}
