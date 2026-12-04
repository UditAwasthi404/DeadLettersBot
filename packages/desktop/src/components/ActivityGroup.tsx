import { Check, ChevronRight, Mountain } from "lucide-react";
import { useEffect, useState } from "react";
import { type TranscriptItem, activityHeadline, summarizeToolContent } from "../chat-transcript.ts";

type ActivityGroupProps = {
  steps: readonly TranscriptItem[];
  showRaw?: boolean;
};

export function ActivityGroup({ steps, showRaw = false }: ActivityGroupProps) {
  const [open, setOpen] = useState(false);
  const [raw, setRaw] = useState(showRaw);
  const [popped, setPopped] = useState(false);
  const headline = activityHeadline(steps);
  const modality = [...steps].reverse().find((step) => step.modality)?.modality;
  const completed = steps.some((step) => / result$/.test(step.toolName ?? ""));

  useEffect(() => {
    if (!completed) return;
    setPopped(true);
    const timer = window.setTimeout(() => setPopped(false), 420);
    return () => window.clearTimeout(timer);
  }, [completed, steps.length]);

  return (
    <article className={`message activity-row${popped ? " is-pop" : ""}${completed ? " is-complete" : ""}`}>
      <button
        type="button"
        className="activity-summary"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Mountain size={12} aria-hidden="true" className="activity-contour-glyph" />
        <ChevronRight size={14} aria-hidden="true" className={open ? "is-open" : ""} />
        <span>{headline}</span>
        {modality ? <span className="activity-modality">{modality}</span> : null}
        {completed ? <Check size={12} aria-hidden="true" className="activity-check" /> : null}
      </button>
      {open && (
        <div className="activity-body">
          <ol>
            {steps.map((step) => (
              <li key={step.id}>
                <span>{summarizeToolContent(step.toolName, step.content)}</span>
                {step.thumbnail && /^[A-Za-z0-9+/=]+$/.test(step.thumbnail) ? (
                  <img
                    className="activity-shot"
                    alt=""
                    src={`data:image/jpeg;base64,${step.thumbnail}`}
                  />
                ) : null}
                {raw && <pre>{step.content}</pre>}
              </li>
            ))}
          </ol>
          <button type="button" className="activity-raw" onClick={() => setRaw((value) => !value)}>
            {raw ? "Hide details" : "Details"}
          </button>
        </div>
      )}
    </article>
  );
}
