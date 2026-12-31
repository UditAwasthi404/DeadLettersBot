import type { Ref } from "react";
import { RunPerfPanel } from "../../components/RunPerfPanel.tsx";
import type { ClientRunRecord } from "../../run-timing.ts";

export type StepWaterfall = {
  capture_ms?: number;
  uia_ms?: number;
  ttft_ms?: number;
  exec_ms?: number;
  grounding?: string;
};

export type RouteTelemetry = {
  selectedProviderId?: string;
  skipped?: string[];
  reasons?: string[];
};

export type GroundingTelemetry = {
  tier?: string;
  marks?: string[];
  cdpAttached?: boolean;
};

type ProTelemetryPanelProps = {
  ref?: Ref<HTMLDivElement>;
  route: RouteTelemetry | null;
  waterfall: StepWaterfall | null;
  grounding: GroundingTelemetry | null;
  live: ClientRunRecord | null;
  history: readonly ClientRunRecord[];
  policyRules: unknown;
  onExportTrace: () => void;
};

function ms(value: number | undefined): string {
  return typeof value === "number" ? `${Math.round(value)} ms` : "—";
}

export function ProTelemetryPanel({
  ref,
  route,
  waterfall,
  grounding,
  live,
  history,
  policyRules,
  onExportTrace,
}: ProTelemetryPanelProps) {
  const rules = Array.isArray(policyRules) ? policyRules : [];
  return (
    <div ref={ref} className="dlb-pro-panel" data-testid="pro-telemetry">
      <article className="dlb-settings-group">
        <h3>Decision Router</h3>
        <p className="dlb-settings-hint">Last selected provider and why others were skipped.</p>
        <p>
          {route?.selectedProviderId
            ? `Selected ${route.selectedProviderId}`
            : "No route recorded yet."}
        </p>
        {route?.skipped?.length ? <p>Skipped: {route.skipped.join(", ")}</p> : null}
        {route?.reasons?.length ? <p>Reasons: {route.reasons.join(", ")}</p> : null}
      </article>
      <article className="dlb-settings-group">
        <h3>Latency waterfall</h3>
        <p className="dlb-settings-hint">
          Last host step, split into capture, UIA, first token, and execute.
        </p>
        <div className="dlb-waterfall">
          <div>
            <span>capture_ms</span>
            <span>{ms(waterfall?.capture_ms)}</span>
          </div>
          <div>
            <span>uia_ms</span>
            <span>{ms(waterfall?.uia_ms)}</span>
          </div>
          <div>
            <span>ttft_ms</span>
            <span>{ms(waterfall?.ttft_ms)}</span>
          </div>
          <div>
            <span>exec_ms</span>
            <span>{ms(waterfall?.exec_ms)}</span>
          </div>
        </div>
        <RunPerfPanel live={live} history={history} />
      </article>
      <article className="dlb-settings-group">
        <h3>Grounding inspector</h3>
        <p>
          {grounding?.tier ? `Resolved by ${grounding.tier}` : "No grounding sample yet."}
          {grounding?.cdpAttached ? " · CDP attached" : ""}
        </p>
        {grounding?.marks?.length ? <p>Marks: {grounding.marks.join(", ")}</p> : null}
      </article>
      <article className="dlb-settings-group">
        <h3>Policy gateway</h3>
        <p className="dlb-settings-hint">L0–L3 allow and deny rules from the host policy store.</p>
        {rules.length ? (
          <ul>
            {rules.map((rule) => {
              const label = typeof rule === "string" ? rule : JSON.stringify(rule);
              return <li key={label}>{label}</li>;
            })}
          </ul>
        ) : (
          <p>No custom policy rules.</p>
        )}
        <button type="button" className="composer-mode" onClick={onExportTrace}>
          Export .dlbtrace.zip
        </button>
      </article>
    </div>
  );
}
