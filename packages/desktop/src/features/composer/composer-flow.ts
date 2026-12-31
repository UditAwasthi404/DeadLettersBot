/** Pure helpers for the composer typing flow. */

export type TextEdit = {
  index: number;
  inserted: string;
  removed: string;
};

/** Where `next` differs from `prev`, as one replaced span. */
export function textEdit(prev: string, next: string): TextEdit {
  let index = 0;
  const limit = Math.min(prev.length, next.length);
  while (index < limit && prev[index] === next[index]) index += 1;
  let prevEnd = prev.length;
  let nextEnd = next.length;
  while (prevEnd > index && nextEnd > index && prev[prevEnd - 1] === next[nextEnd - 1]) {
    prevEnd -= 1;
    nextEnd -= 1;
  }
  return {
    index,
    inserted: next.slice(index, nextEnd),
    removed: prev.slice(index, prevEnd),
  };
}

/** Frame-rate independent ease toward a target. `tauMs` is the time to close most of the gap. */
export function follow(current: number, target: number, dtMs: number, tauMs = 18): number {
  if (!(dtMs > 0) || tauMs <= 0) return target;
  const alpha = 1 - Math.exp(-dtMs / tauMs);
  return current + (target - current) * alpha;
}

/** Extra caret width while it is still catching up, so the bar stretches like liquid. */
export function caretStretch(distancePx: number): number {
  return Math.min(9, Math.abs(distancePx) * 0.32);
}

export function flowMotionEnabled(): boolean {
  if (typeof window === "undefined") return false;
  return !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
}

/** Short inserts flow in. Pastes and replacements snap, so the field never lags the value. */
export function shouldFlowInsert(edit: TextEdit): boolean {
  return edit.removed.length === 0 && edit.inserted.length > 0 && edit.inserted.length <= 8;
}
