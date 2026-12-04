/**
 * Real agent-activity pulse for Contour motion.
 * Intensity comes from recent tool/token/nav/type events — no fake timers.
 */

export type ActivityKind = "tool" | "token" | "navigate" | "type" | "screenshot";

export type ActivityPulse = {
  /** 0 idle → 1 busy */
  intensity: number;
  /** Events per second over the trailing window */
  hz: number;
  lastKind: ActivityKind | null;
  updatedAt: number;
};

type Listener = (pulse: ActivityPulse) => void;

const WINDOW_MS = 2000;
const listeners = new Set<Listener>();
const stamps: number[] = [];
let lastKind: ActivityKind | null = null;
let raf = 0;
let hidden = typeof document !== "undefined" && document.visibilityState === "hidden";

function trim(now: number) {
  while (stamps.length && now - (stamps[0] ?? 0) > WINDOW_MS) stamps.shift();
}

function compute(now: number): ActivityPulse {
  trim(now);
  const hz = stamps.length / (WINDOW_MS / 1000);
  return {
    intensity: Math.min(1, hz / 8),
    hz,
    lastKind,
    updatedAt: now,
  };
}

function emit() {
  if (hidden) return;
  const pulse = compute(performance.now());
  for (const listener of listeners) listener(pulse);
  // Keep emitting while the window still has recent events so intensity decays.
  if (stamps.length && !raf) {
    raf = requestAnimationFrame(() => {
      raf = 0;
      emit();
    });
  }
}

export function recordActivity(kind: ActivityKind, count = 1): void {
  if (hidden) return;
  const now = performance.now();
  lastKind = kind;
  for (let i = 0; i < count; i += 1) stamps.push(now);
  trim(now);
  emit();
}

export function getActivityPulse(): ActivityPulse {
  return compute(performance.now());
}

export function subscribeActivityPulse(listener: Listener): () => void {
  listeners.add(listener);
  listener(getActivityPulse());
  return () => listeners.delete(listener);
}

export function setActivityPulseHidden(next: boolean): void {
  hidden = next;
  if (!hidden) emit();
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    setActivityPulseHidden(document.visibilityState === "hidden");
  });
}
