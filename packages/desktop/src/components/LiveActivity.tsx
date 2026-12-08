import { useEffect, useRef, useState } from "react";
import { nextDebouncedLabel } from "../chat-transcript.ts";

type LiveActivityProps = {
  label: string;
  stepCount?: number;
};

const MIN_LABEL_MS = 600;

/**
 * One live progress bubble: current step label with soft crossfade, shimmer, and
 * a pulsing lavender dot. Debounces fast label bursts (≥600ms on screen).
 */
export function LiveActivity({ label, stepCount = 0 }: LiveActivityProps) {
  const [shown, setShown] = useState(() => label.trim() || "Thinking…");
  const [fadeKey, setFadeKey] = useState(0);
  const shownRef = useRef(shown);
  const shownAt = useRef(Date.now());
  const pendingRef = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    shownRef.current = shown;
  }, [shown]);

  useEffect(() => {
    const next = label.trim() || "Thinking…";

    const apply = (candidate: string) => {
      const result = nextDebouncedLabel({
        shown: shownRef.current,
        pending: candidate,
        shownAt: shownAt.current,
        minMs: MIN_LABEL_MS,
      });
      if (result.waitMs > 0) {
        pendingRef.current = candidate;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          timer.current = null;
          apply(pendingRef.current || candidate);
        }, result.waitMs);
        return;
      }
      pendingRef.current = null;
      if (result.shown !== shownRef.current) {
        shownRef.current = result.shown;
        shownAt.current = result.shownAt;
        setShown(result.shown);
        setFadeKey((key) => key + 1);
      }
    };

    apply(next);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [label]);

  return (
    <output className="live-activity" role="status" aria-live="polite">
      <i className="live-activity-dot" aria-hidden="true" />
      <span className="live-activity-label-wrap">
        <span key={fadeKey} className="live-activity-label live-activity-label-enter">
          <span className="live-activity-shimmer">{shown}</span>
        </span>
      </span>
      {stepCount > 0 ? (
        <span className="live-activity-count" aria-hidden="true">
          · {stepCount} step{stepCount === 1 ? "" : "s"}
        </span>
      ) : null}
    </output>
  );
}
