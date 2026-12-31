import { memo, useState } from "react";
import {
  type ActivityStatus,
  type TranscriptItem,
  activitySummaryLabel,
  summarizeToolContent,
} from "../chat-transcript.ts";
import { ChevronRight } from "../design/icons/index.ts";
import { useDisclosure, useHeightTween } from "../design/motion.ts";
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
  const body = useDisclosure(open);
  const list = useHeightTween<HTMLOListElement>(raw);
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
      {body.mounted && (
        <div className="activity-body" ref={body.ref}>
          <ol ref={list.ref}>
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
          <button
            type="button"
            className="activity-raw"
            onClick={() => {
              list.capture();
              setRaw((value) => !value);
            }}
          >
            {raw ? "Hide technical details" : "Technical details"}
          </button>
        </div>
      )}
    </article>
  );
}

function sameActivity(prev: ActivityGroupProps, next: ActivityGroupProps): boolean {
  const { steps: before, ...prevRest } = prev;
  const { steps: after, ...nextRest } = next;
  if (before.length !== after.length || before.some((step, i) => step !== after[i])) return false;
  const keys = new Set([...Object.keys(prevRest), ...Object.keys(nextRest)]) as Set<
    keyof typeof prevRest
  >;
  for (const key of keys) if (prevRest[key] !== nextRest[key]) return false;
  return true;
}

export const ActivityGroup = memo(ActivityGroupView, sameActivity);
