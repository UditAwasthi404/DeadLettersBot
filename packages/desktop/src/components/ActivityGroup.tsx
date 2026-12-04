import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { type TranscriptItem, activityHeadline, summarizeToolContent } from "../chat-transcript.ts";

type ActivityGroupProps = {
  steps: readonly TranscriptItem[];
  showRaw?: boolean;
};

export function ActivityGroup({ steps, showRaw = false }: ActivityGroupProps) {
  const [open, setOpen] = useState(false);
  const [raw, setRaw] = useState(showRaw);
  const headline = activityHeadline(steps);
  const modality = [...steps].reverse().find((step) => step.modality)?.modality;
  return (
    <article className="message activity-row">
      <button
        type="button"
        className="activity-summary"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronRight size={14} aria-hidden="true" className={open ? "is-open" : ""} />
        <span className="activity-title">{headline}</span>
        {modality ? <span className="activity-modality">{modality}</span> : null}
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
