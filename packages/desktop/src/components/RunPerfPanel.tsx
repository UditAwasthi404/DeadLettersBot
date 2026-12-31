import { useState } from "react";
import { useDisclosure } from "../design/motion.ts";
import { type ClientRunRecord, formatDuration, perfPanelEnabled } from "../run-timing.ts";

type RunPerfPanelProps = {
  live: ClientRunRecord | null;
  history: readonly ClientRunRecord[];
};

export function RunPerfPanel({ live, history }: RunPerfPanelProps) {
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const shown = live ?? history[history.length - 1] ?? null;
  const body = useDisclosure(open && shown !== null);
  if (hidden || !perfPanelEnabled()) return null;
  const label = shown ? `${shown.status} · ${formatDuration(shown.totalMs)}` : "No run yet";

  return (
    <aside className={`run-perf${open ? " is-open" : ""}`} aria-label="Run timing">
      <button type="button" className="run-perf-toggle" onClick={() => setOpen((value) => !value)}>
        {label}
      </button>
      {body.mounted && shown ? (
        <div className="run-perf-body" ref={body.ref}>
          <p className="run-perf-prompt">{shown.promptPreview || "Empty prompt"}</p>
          <dl>
            <div>
              <dt>Ack</dt>
              <dd>{formatDuration(shown.ackMs)}</dd>
            </div>
            <div>
              <dt>First token</dt>
              <dd>{formatDuration(shown.timeToFirstTokenMs)}</dd>
            </div>
            <div>
              <dt>Model calls</dt>
              <dd>{shown.modelCallCount}</dd>
            </div>
            <div>
              <dt>Browser boot</dt>
              <dd>{formatDuration(shown.browserColdStartMs)}</dd>
            </div>
            <div>
              <dt>Total</dt>
              <dd>{formatDuration(shown.totalMs)}</dd>
            </div>
            <div>
              <dt>Cost</dt>
              <dd>unknown</dd>
            </div>
          </dl>
          {shown.steps.length > 0 ? (
            <ol>
              {shown.steps.map((step, index) => (
                <li key={`${step.tool}-${index}`}>
                  {step.tool} · {formatDuration(step.durationMs)}
                  {step.browserEnsureMs != null
                    ? ` · boot ${formatDuration(step.browserEnsureMs)}`
                    : ""}
                  {step.models?.[0]?.resolvedModel || step.models?.[0]?.model
                    ? ` · ${step.models[0].resolvedProviderId ?? step.models[0].providerId ?? "model"} ${step.models[0].resolvedModel ?? step.models[0].model}`
                    : ""}
                  {step.models?.[0]?.requestedModel &&
                  step.models[0].requestedModel !== (step.models[0].resolvedModel ?? step.models[0].model)
                    ? ` · asked ${step.models[0].requestedModel}`
                    : ""}
                  {step.models?.[0]?.fallbackReason ? ` · ${step.models[0].fallbackReason}` : ""}
                </li>
              ))}
            </ol>
          ) : (
            <p className="run-perf-empty">No tool steps yet.</p>
          )}
          <p className="run-perf-source">
            {shown.source === "server" ? "Gateway timings" : "This window's clock"} ·{" "}
            {history.length} saved
          </p>
          <button
            type="button"
            className="run-perf-hide"
            onClick={() => {
              try {
                localStorage.setItem("agentos:perf", "0");
              } catch {
                // ignore
              }
              setHidden(true);
            }}
          >
            Hide timing
          </button>
        </div>
      ) : null}
    </aside>
  );
}
