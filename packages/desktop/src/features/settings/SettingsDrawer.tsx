import { UpdateBanner } from "../../UpdateBanner.tsx";
import { ThemeToggle } from "../../components/ThemeToggle.tsx";
import type { ClientRunRecord } from "../../run-timing.ts";
import { ExecutionModeSwitch } from "../host/ExecutionModeSwitch.tsx";
import type { ExecutionMode } from "../host/execution-mode.ts";
import {
  type GroundingTelemetry,
  ProTelemetryPanel,
  type RouteTelemetry,
  type StepWaterfall,
} from "./ProTelemetryPanel.tsx";

export type SettingsDrawerProps = {
  pro: boolean;
  onProChange: (enabled: boolean) => void;
  providers: string[];
  providerId: string;
  model: string;
  apiKey: string;
  ollamaDetected: boolean;
  onProviderId: (value: string) => void;
  onModel: (value: string) => void;
  onApiKey: (value: string) => void;
  onSaveModel: () => void;
  executionMode: ExecutionMode;
  onExecutionMode: (mode: ExecutionMode) => void;
  safetyTier: number;
  onSafetyTier: (level: number) => void;
  companionEnabled: boolean;
  onCompanionEnabled: (enabled: boolean) => void;
  updateReady: boolean;
  onRestartUpdate: () => void;
  versionLabel: string;
  route: RouteTelemetry | null;
  waterfall: StepWaterfall | null;
  grounding: GroundingTelemetry | null;
  live: ClientRunRecord | null;
  history: readonly ClientRunRecord[];
  policyRules: unknown;
  onExportTrace: () => void;
};

export function SettingsDrawer(props: SettingsDrawerProps) {
  return (
    <section
      className="messages memory-view settings-view dlb-settings-drawer"
      data-testid="settings-drawer"
    >
      <header>
        <h2>Settings</h2>
        <p className="dlb-settings-hint">
          Everyday controls. Turn on Pro for developer instruments.
        </p>
      </header>

      <article className="dlb-settings-group" data-settings-group="model">
        <h3>Model &amp; Provider</h3>
        <p className="dlb-settings-hint">
          {props.ollamaDetected
            ? "Using local Ollama"
            : "Paste one API key, or start Ollama on this computer."}
        </p>
        <label>
          Provider
          <select
            aria-label="Provider"
            value={props.providerId}
            onChange={(event) => props.onProviderId(event.target.value)}
          >
            <option value="">{props.ollamaDetected ? "Ollama" : "Account default"}</option>
            {props.providers.map((provider) => (
              <option key={provider} value={provider}>
                {provider}
              </option>
            ))}
          </select>
        </label>
        <label>
          Model
          <input
            aria-label="Model"
            value={props.model}
            onChange={(event) => props.onModel(event.target.value)}
            placeholder="Use provider default"
          />
        </label>
        {!props.ollamaDetected ? (
          <label>
            API key
            <input
              aria-label="API key"
              type="password"
              value={props.apiKey}
              onChange={(event) => props.onApiKey(event.target.value)}
              placeholder="Paste one key"
              autoComplete="off"
            />
          </label>
        ) : null}
        <button type="button" onClick={props.onSaveModel}>
          Save model
        </button>
      </article>

      <article className="dlb-settings-group" data-settings-group="pc">
        <h3>PC Control &amp; Safety</h3>
        <p className="dlb-settings-hint">
          Sandbox keeps work in the VM. Protected PC lets the master bot use this computer. Press
          Esc to stop a run immediately.
        </p>
        <ExecutionModeSwitch mode={props.executionMode} onChange={props.onExecutionMode} />
        <label>
          Safety tier
          <select
            aria-label="Safety tier"
            value={String(props.safetyTier)}
            onChange={(event) => props.onSafetyTier(Number(event.target.value))}
          >
            <option value="0">L0 Read-only</option>
            <option value="1">L1 Reversible local</option>
            <option value="2">L2 Confirm side effects</option>
            <option value="3">L3 Always pause</option>
          </select>
        </label>
      </article>

      <article className="dlb-settings-group" data-settings-group="appearance">
        <h3>Appearance &amp; Companion</h3>
        <ThemeToggle withLabel />
        <label className="skill-approval-toggle">
          <input
            type="checkbox"
            checked={props.companionEnabled}
            onChange={(event) => props.onCompanionEnabled(event.target.checked)}
          />
          Show the companion
        </label>
      </article>

      <article className="dlb-settings-group" data-settings-group="updates">
        <h3>Updates &amp; About</h3>
        <p>DeadLettersBot {props.versionLabel}</p>
        <UpdateBanner ready={props.updateReady} onRestart={props.onRestartUpdate} />
        {!props.updateReady ? (
          <p className="dlb-settings-hint">You are on the current build.</p>
        ) : null}
      </article>

      {props.pro ? (
        <ProTelemetryPanel
          route={props.route}
          waterfall={props.waterfall}
          grounding={props.grounding}
          live={props.live}
          history={props.history}
          policyRules={props.policyRules}
          onExportTrace={props.onExportTrace}
        />
      ) : null}

      <div className="dlb-pro-toggle">
        <span>Pro</span>
        <button
          type="button"
          role="switch"
          aria-checked={props.pro}
          aria-label="Pro"
          onClick={() => props.onProChange(!props.pro)}
        >
          {props.pro ? "On" : "Off"}
        </button>
      </div>
    </section>
  );
}
