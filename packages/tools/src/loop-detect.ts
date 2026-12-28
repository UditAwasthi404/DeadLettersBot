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

export interface OscillationSample {
  fingerprint: string;
  action: string;
  /** What the fingerprint measures. Samples of different kinds are never compared. */
  kind?: string;
}

export interface OscillationState {
  window: OscillationSample[];
}

export interface OscillationVerdict {
  state: OscillationState;
  oscillating: boolean;
  noProgress: boolean;
  force: LoopForce;
  reason: string | null;
}

const OSCILLATION_WINDOW = 8;

export function emptyOscillation(): OscillationState {
  return { window: [] };
}

/**
 * Sliding window of (screen fingerprint, action) pairs.
 * A-B-A-B cycles and "no net progress" (screen returns to a prior fingerprint) force a replan.
 */
export function noteOscillation(
  state: OscillationState,
  sample: OscillationSample,
): OscillationVerdict {
  const fingerprint = sample.fingerprint.trim();
  const action = sample.action.trim();
  const kind = sample.kind;
  const current: OscillationSample = { fingerprint, action, ...(kind ? { kind } : {}) };
  const window = [...state.window, current].slice(-OSCILLATION_WINDOW);
  const next = { window };
  const comparable = kind ? window.filter((row) => row.kind === kind) : window;
  if (comparable.length >= 4) {
    const a = comparable[comparable.length - 4];
    const b = comparable[comparable.length - 3];
    const c = comparable[comparable.length - 2];
    const d = comparable[comparable.length - 1];
    if (
      a &&
      b &&
      c &&
      d &&
      a.fingerprint &&
      b.fingerprint &&
      a.fingerprint !== b.fingerprint &&
      a.fingerprint === c.fingerprint &&
      b.fingerprint === d.fingerprint &&
      a.action === c.action &&
      b.action === d.action
    ) {
      return {
        state: next,
        oscillating: true,
        noProgress: true,
        force: "replan",
        reason: "Oscillation detected (A-B-A-B screen/action cycle). Replan from a fresh snapshot.",
      };
    }
  }
  if (comparable.length >= 3 && fingerprint) {
    const prior = comparable.slice(0, -1).filter((row) => row.fingerprint);
    const lastSeen = prior.findLastIndex((row) => row.fingerprint === fingerprint);
    // Only a real return counts: the screen must have left this state and come back.
    const returned = lastSeen >= 0 && lastSeen < prior.length - 1;
    if (returned) {
      return {
        state: next,
        oscillating: false,
        noProgress: true,
        force: "replan",
        reason:
          "No net progress: the screen returned to a prior state. Replan instead of repeating the same loop.",
      };
    }
  }
  return {
    state: next,
    oscillating: false,
    noProgress: false,
    force: "none",
    reason: null,
  };
}
