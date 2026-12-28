import { memo, useEffect, useState } from "react";
import {
  type ActivityStatus,
  type TranscriptItem,
  activitySummaryLabel,
  summarizeToolContent,
} from "../chat-transcript.ts";
import { ChevronRight } from "../design/icons/index.ts";
import { messageLinks, stepLink } from "../links.ts";
import { LinkedText, OpenLinkButton } from "./ExternalLink.tsx";

type ActivityGroupProps = {
  steps: readonly TranscriptItem[];
  status?: ActivityStatus;
  durationMs?: number;
  /** When true, play the exit animation then unmount parent handles removal. */
  exiting?: boolean;
  showRaw?: boolean;
  defaultOpen?: boolean;
};

function ActivityGroupView({
  steps,
  status = "done",
  durationMs,
  exiting = false,
  showRaw = false,
  defaultOpen = false,
}: ActivityGroupProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [raw, setRaw] = useState(showRaw);
  const summary = activitySummaryLabel(steps, status === "live" ? "done" : status, durationMs);

  if (status === "live") return null;

  return (
    <article
      className={`message activity-row activity-summary-row is-${status}${exiting ? " is-exiting" : ""}${open ? " is-open" : ""}`}
    >
      <button
        type="button"
        className="activity-summary"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="activity-title">{summary}</span>
        <ChevronRight size={14} aria-hidden="true" className={open ? "is-open" : ""} />
      </button>
      {open && (
        <div className="activity-body">
          <ol>
            {steps.map((step) => {
              const link =
                step.role === "assistant"
                  ? messageLinks(step.content)[0]
                  : stepLink(step.toolName, step.content);
              return (
                <li
                  key={step.id}
                  className={
                    [
                      step.role === "tool" ? "is-tool" : "is-note",
                      /"error"\s*:|did not finish|timed out|blocked/i.test(step.content)
                        ? "is-failed"
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" ") || undefined
                  }
                >
                  <span>
                    {step.role === "assistant"
                      ? step.content.trim().slice(0, 120)
                      : summarizeToolContent(step.toolName, step.content)}
                  </span>
                  {link ? <OpenLinkButton url={link} /> : null}
                  {step.thumbnail && /^[A-Za-z0-9+/=]+$/.test(step.thumbnail) ? (
                    <img
                      className="activity-shot"
                      alt=""
                      src={`data:image/jpeg;base64,${step.thumbnail}`}
                    />
                  ) : null}
                  {raw && step.role === "tool" && (
                    <pre>
                      <LinkedText text={step.content} />
                    </pre>
                  )}
                </li>
              );
            })}
          </ol>
          <button type="button" className="activity-raw" onClick={() => setRaw((value) => !value)}>
            {raw ? "Hide details" : "Details"}
          </button>
        </div>
      )}
    </article>
  );
}

export const ActivityGroup = memo(ActivityGroupView);

/** Hook helper for exit animation timing (fade ~180ms). */
export function useActivityExit(visible: boolean, onGone?: () => void): boolean {
  const [exiting, setExiting] = useState(false);
  useEffect(() => {
    if (visible) {
      setExiting(false);
      return;
    }
    setExiting(true);
    const timer = window.setTimeout(() => onGone?.(), 180);
    return () => window.clearTimeout(timer);
  }, [visible, onGone]);
  return exiting;
}
