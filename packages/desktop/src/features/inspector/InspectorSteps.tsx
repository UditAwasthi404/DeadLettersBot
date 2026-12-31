import { type Ref, useId, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Clock,
  LoaderCircle,
  Minus,
  ShieldCheck,
} from "../../design/icons/index.ts";
import { useDisclosure } from "../../design/motion.ts";
import { evidenceStatus, evidenceUnavailableReason } from "../host/evidence.ts";
import {
  type InspectorStep,
  type InspectorStepState,
  formatSnapshotTime,
  jpegDataUrl,
} from "./inspector-model.ts";

export type InspectorPro = {
  provider?: string;
  fallback?: readonly string[];
  latencyMs?: number | null;
  cost?: string;
};

const STATE_LABEL: Record<InspectorStepState, string> = {
  pending: "Pending",
  running: "Running",
  done: "Done",
  failed: "Failed",
  skipped: "Skipped",
  awaiting: "Awaiting you",
};

function StateIcon({ state }: { state: InspectorStepState }) {
  if (state === "done") return <CheckCircle2 size={14} aria-hidden="true" />;
  if (state === "failed") return <AlertTriangle size={14} aria-hidden="true" />;
  if (state === "running") return <LoaderCircle size={14} aria-hidden="true" />;
  if (state === "awaiting") return <Clock size={14} aria-hidden="true" />;
  if (state === "skipped") return <Minus size={14} aria-hidden="true" />;
  return <Circle size={14} aria-hidden="true" />;
}

function StepDisclosure({ step, id, open }: { step: InspectorStep; id: string; open: boolean }) {
  const body = useDisclosure(open);
  return body.mounted ? <StepDetail step={step} id={id} ref={body.ref} /> : null;
}

function StepDetail({
  step,
  id,
  ref,
}: {
  step: InspectorStep;
  id: string;
  ref?: Ref<HTMLDivElement>;
}) {
  const evidence = step.evidence;
  const status = evidence ? evidenceStatus(evidence) : "unavailable";
  const image = status === "available" ? jpegDataUrl(step.image) : null;
  const row = status === "available" ? evidence?.row : undefined;
  const verification = step.verification ?? "unverified";
  const verificationLabel =
    verification === "verified"
      ? "Verified"
      : verification === "failed"
        ? "Failed"
        : "Not verified";

  return (
    <div ref={ref} id={id} className="inspector-step-detail" data-testid="inspector-step-detail">
      <dl>
        <div>
          <dt>Evidence</dt>
          <dd>
            {status !== "available" ? (
              evidence ? (
                evidenceUnavailableReason(evidence, status)
              ) : (
                "No evidence was recorded."
              )
            ) : row?.withheld ? (
              "This evidence is withheld."
            ) : (
              <>
                {row ? (
                  <ul className="inspector-evidence-row">
                    {row.cells.map((cell) => (
                      <li key={cell.header}>
                        <span>{cell.header}</span> {cell.redacted ? "Redacted" : cell.value}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {image ? (
                  <img
                    className="inspector-snapshot"
                    src={image}
                    alt={`Evidence for ${step.title}`}
                  />
                ) : null}
                {!row && !image ? <span className="night-mail-mono">{evidence?.id}</span> : null}
              </>
            )}
          </dd>
        </div>
        <div>
          <dt>Verification</dt>
          <dd className={`inspector-verification is-${verification}`}>
            <ShieldCheck size={14} aria-hidden="true" />
            {verificationLabel}
            {step.verificationNote ? <span> · {step.verificationNote}</span> : null}
          </dd>
        </div>
        {step.at ? (
          <div>
            <dt>Time</dt>
            <dd className="night-mail-mono">{formatSnapshotTime(step.at)}</dd>
          </div>
        ) : null}
      </dl>
    </div>
  );
}

function ProDetails({ pro }: { pro: InspectorPro }) {
  return (
    <details className="inspector-pro" data-testid="inspector-pro">
      <summary>Provider, latency and cost</summary>
      <dl>
        <div>
          <dt>Provider</dt>
          <dd className="night-mail-mono">{pro.provider || "Not recorded"}</dd>
        </div>
        <div>
          <dt>Fallback</dt>
          <dd className="night-mail-mono">
            {pro.fallback?.length ? pro.fallback.join(", ") : "None"}
          </dd>
        </div>
        <div>
          <dt>Latency</dt>
          <dd className="night-mail-mono">
            {typeof pro.latencyMs === "number" ? `${Math.round(pro.latencyMs)} ms` : "Not recorded"}
          </dd>
        </div>
        <div>
          <dt>Cost</dt>
          <dd className="night-mail-mono">{pro.cost || "Not recorded"}</dd>
        </div>
      </dl>
    </details>
  );
}

export function InspectorSteps({
  steps,
  pro,
  signal,
}: {
  steps: readonly InspectorStep[];
  pro?: InspectorPro;
  signal?: boolean;
}) {
  const id = useId();
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <section className="inspector-steps" aria-label="Steps">
      {steps.length ? (
        <ol className="inspector-step-list">
          {steps.map((step) => {
            const open = selected === step.id;
            const detailId = `${id}-${step.id}`;
            return (
              <li
                key={step.id}
                className={`inspector-step is-${step.state}${signal && step.state === "running" ? " has-signal" : ""}`}
                aria-current={step.state === "running" ? "step" : undefined}
              >
                <button
                  type="button"
                  className="inspector-step-button"
                  aria-expanded={open}
                  aria-controls={open ? detailId : undefined}
                  onClick={() => setSelected(open ? null : step.id)}
                >
                  <span className="inspector-step-icon">
                    <StateIcon state={step.state} />
                  </span>
                  <span className="inspector-step-title">{step.title}</span>
                  <span className="inspector-step-state">
                    {STATE_LABEL[step.state]}
                    {typeof step.durationMs === "number" ? (
                      <span className="night-mail-mono"> {Math.round(step.durationMs)} ms</span>
                    ) : null}
                  </span>
                </button>
                <StepDisclosure step={step} id={detailId} open={open} />
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="inspector-empty">Steps appear here once a task starts.</p>
      )}
      {pro ? <ProDetails pro={pro} /> : null}
    </section>
  );
}
