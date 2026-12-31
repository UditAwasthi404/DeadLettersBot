import { type Ref, useId, useRef } from "react";
import type { ComposerSurface } from "../../composer-suggest.ts";
import { MousePointer2, Pause, Play, Square, User } from "../../design/icons/index.ts";
import { useDisclosure } from "../../design/motion.ts";
import { destinationLabel } from "./destination.ts";
import "./ownership.css";

/** Matches ControlOwner in the shared execution types. */
export type WorkingStripOwner = "bot" | "user" | "handoff" | "none";

export type WorkingStripProps = {
  ref?: Ref<HTMLElement>;
  destination: ComposerSurface;
  /** Plain-language current action, such as "Reading invoice INV-085". */
  action?: string;
  /** Acknowledged control owner. "user" and "handoff" show that the user has control. */
  owner?: WorkingStripOwner;
  /** Explicit pause while the bot still owns the run. */
  paused?: boolean;
  /** Pause or takeover was requested and the helper has not confirmed release. */
  pausing?: boolean;
  /** Keeps Resume visible but blocked, for example while the helper is disconnected. */
  resumeBlockedReason?: string;
  /** Compact live model timing. Omitted when no token has arrived yet. */
  metrics?: string;
  onPause: () => void;
  onTakeOver: () => void;
  onResume: () => void;
  onStop: () => void;
};

/** Folds the strip in and out, holding its last state while it leaves. */
export function WorkingStripSlot({ open, ...props }: WorkingStripProps & { open: boolean }) {
  const body = useDisclosure<HTMLElement>(open);
  const last = useRef(props);
  if (open) last.current = props;
  return body.mounted ? <WorkingStrip {...last.current} ref={body.ref} /> : null;
}

export function WorkingStrip({
  ref,
  destination,
  action,
  owner = "bot",
  paused = false,
  pausing = false,
  resumeBlockedReason,
  metrics,
  onPause,
  onTakeOver,
  onResume,
  onStop,
}: WorkingStripProps) {
  const blockedId = useId();
  const place = destinationLabel(destination);
  const userInControl = owner === "user" || owner === "handoff";
  const held = userInControl || paused || owner === "none";
  const state = pausing ? "pausing" : userInControl ? "user" : held ? "paused" : "working";
  const status =
    state === "user"
      ? "You have control · Automation paused"
      : state === "pausing"
        ? `${place} · Pausing…`
        : state === "paused"
          ? `${place} · Automation paused`
          : `${place} · ${action?.trim() || "Working…"}`;
  const blocked = resumeBlockedReason?.trim() || "";

  return (
    <section
      ref={ref}
      className="dlb-working-strip"
      data-testid="working-strip"
      data-state={state}
      aria-label="Task control"
    >
      <div className="dlb-working-copy">
        {state === "user" ? (
          <User size={14} aria-hidden="true" />
        ) : state === "working" ? (
          <span className="dlb-working-dot" aria-hidden="true" />
        ) : (
          <Pause size={14} aria-hidden="true" />
        )}
        <output className="dlb-working-status" aria-live="polite">
          {status}
        </output>
        {state === "user" ? <span className="dlb-working-place">{place}</span> : null}
        {metrics ? <span className="dlb-working-metrics">{metrics}</span> : null}
      </div>
      <div className="dlb-working-actions">
        {state === "working" ? (
          <button type="button" className="dlb-host-button" onClick={onPause}>
            <Pause size={14} aria-hidden="true" />
            Pause
          </button>
        ) : null}
        {state === "user" || state === "paused" ? (
          <button
            type="button"
            className="dlb-host-button is-accent"
            aria-disabled={blocked ? true : undefined}
            aria-describedby={blocked ? blockedId : undefined}
            title={blocked || undefined}
            onClick={() => {
              if (!blocked) onResume();
            }}
          >
            <Play size={14} aria-hidden="true" />
            Resume
          </button>
        ) : null}
        {state === "working" || state === "paused" ? (
          <button type="button" className="dlb-host-button" onClick={onTakeOver}>
            <MousePointer2 size={14} aria-hidden="true" />
            Take over
          </button>
        ) : null}
        <button type="button" className="dlb-host-button is-stop" onClick={onStop}>
          <Square size={12} fill="currentColor" aria-hidden="true" />
          Stop
        </button>
      </div>
      {blocked && (state === "user" || state === "paused") ? (
        <p id={blockedId} className="dlb-working-blocked">
          {blocked}
        </p>
      ) : null}
    </section>
  );
}
