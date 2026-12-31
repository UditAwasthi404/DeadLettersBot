import { UpdateBanner } from "../../UpdateBanner.tsx";
import { ThemeToggle } from "../../components/ThemeToggle.tsx";
import type { ClientRunRecord } from "../../run-timing.ts";
import { ExecutionModeSwitch } from "../host/ExecutionModeSwitch.tsx";
import type { ExecutionMode } from "../host/execution-mode.ts";
import { NightMailSettings } from "../night-mail/NightMailSettings.tsx";
import { useNightMail } from "../night-mail/use-night-mail.ts";
import { LookPicker } from "../obsidian/LookPicker.tsx";
import { useEffect, useMemo, useState } from "react";
import { useDisclosure } from "../../design/motion.ts";
import { WorkspaceSettings, type WorkspaceSettingsProps } from "./WorkspaceSettings.tsx";
import { providerSetupView } from "./provider-setup.ts";
import { WhisperDownloadPanel } from "../voice/WhisperDownloadPanel.tsx";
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
  colabBaseURL?: string;
  colabModel?: string;
  colabApiKey?: string;
  colabKeySet?: boolean;
  colabEffort?: string;
  colabTestStatus?: string;
  onColabBaseURL?: (value: string) => void;
  onColabModel?: (value: string) => void;
  onColabApiKey?: (value: string) => void;
  onColabEffort?: (value: string) => void;
  onTestColab?: () => void;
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
  /** Defaults to whether the shell started Night Mail. */
  nightMail?: boolean;
  /** Workspace pages, bots, message search and connection. */
  workspace?: WorkspaceSettingsProps;
};

function ProviderSetupNote(props: {
  providerId: string;
  model: string;
  keyDraft: string;
  ollamaDetected: boolean;
  live: SettingsDrawerProps["live"];
}) {
  const step = props.live?.steps?.at(-1)?.models?.[0];
  const view = providerSetupView({
    providerId: props.providerId,
    model: props.model,
    keyDraft: props.keyDraft,
    ollamaDetected: props.ollamaDetected,
    effectiveProviderId: step?.resolvedProviderId ?? step?.providerId,
    effectiveModel: step?.resolvedModel ?? step?.model,
    fallbackReason: step?.fallbackReason,
  });
  return (
    <p className="dlb-settings-hint" data-testid="provider-readiness">
      Requested {view.requested}. Effective {view.effective}. {view.reason}.
    </p>
  );
}

export function SettingsDrawer(props: SettingsDrawerProps) {
  const nightMail = useNightMail();
  const showNightMail = props.nightMail ?? nightMail.ready;
  const [query, setQuery] = useState("");
  const focusNonce = props.workspace?.focus?.nonce ?? 0;
  useEffect(() => {
    if (focusNonce) setQuery("");
  }, [focusNonce]);
  const needle = query.trim().toLowerCase();
  const proBody = useDisclosure(Boolean(props.pro));
  const visible = useMemo(() => {
    if (!needle) return null;
    return needle;
  }, [needle]);
  const showGroup = (text: string) => !visible || text.toLowerCase().includes(visible);
  return (
    <section
      className={`messages memory-view settings-view dlb-settings-drawer${props.workspace ? " has-workspace" : ""}`}
      data-testid="settings-drawer"
      data-filtering={needle ? "" : undefined}
    >
      <header>
        <h2>Settings</h2>
        <p className="dlb-settings-hint">
          {props.workspace
            ? "Your tools, bots, and preferences in one place."
            : "Everyday controls. Turn on Pro for developer instruments."}
        </p>
        <input
          className="dlb-settings-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search settings"
          aria-label="Search settings"
        />
      </header>

      {props.workspace ? (
        <WorkspaceSettings {...props.workspace} filter={needle} placement="top" />
      ) : null}

      {showGroup("model provider api key ollama colab") ? (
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
                {provider === "colab-fast" ? "Colab Fast" : provider}
              </option>
            ))}
          </select>
        </label>
        {props.providerId === "colab-fast" ? (
          <>
            <label>
              Base URL
              <input
                aria-label="Colab Fast base URL"
                value={props.colabBaseURL ?? ""}
                onChange={(event) => props.onColabBaseURL?.(event.target.value)}
                placeholder="https://….trycloudflare.com/v1"
                autoComplete="off"
              />
            </label>
            <label>
              Model id
              <input
                aria-label="Colab Fast model id"
                value={props.colabModel ?? ""}
                onChange={(event) => props.onColabModel?.(event.target.value)}
                placeholder="RadixArk/Qwen4-35B-A3B-NVFP4"
              />
            </label>
            <label>
              API key
              <input
                aria-label="Colab Fast API key"
                type="password"
                value={props.colabApiKey ?? ""}
                onChange={(event) => props.onColabApiKey?.(event.target.value)}
                placeholder={props.colabKeySet ? "Key saved. Paste a new session key to replace it." : "Paste the session key"}
                autoComplete="off"
              />
            </label>
            <label>
              Reasoning effort
              <select
                aria-label="Colab Fast reasoning effort"
                value={props.colabEffort ?? "none"}
                onChange={(event) => props.onColabEffort?.(event.target.value)}
              >
                <option value="none">Off</option>
                <option value="low">Low</option>
                <option value="high">High</option>
                <option value="xhigh">Extra high</option>
              </select>
            </label>
            <button type="button" onClick={() => props.onTestColab?.()}>
              Test Connection
            </button>
            {props.colabTestStatus ? <p className="dlb-settings-hint">{props.colabTestStatus}</p> : null}
          </>
        ) : (
          <>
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
          </>
        )}
        <button type="button" onClick={props.onSaveModel}>
          Save model
        </button>
        <ProviderSetupNote
          providerId={props.providerId}
          model={props.model}
          keyDraft={props.apiKey}
          ollamaDetected={props.ollamaDetected}
          live={props.live}
        />
      </article>
      ) : null}

      {showGroup("voice whisper download dictation speech") ? <WhisperDownloadPanel /> : null}

      {showGroup("pc control safety sandbox protected approvals permissions ask") ? (
      <article className="dlb-settings-group" data-settings-group="pc">
        <h3>PC Control &amp; Safety</h3>
        <p className="dlb-settings-hint">
          Sandbox keeps work in the VM. Protected PC lets the master bot use this computer. Press
          Esc to stop a run immediately.
        </p>
        <ExecutionModeSwitch mode={props.executionMode} onChange={props.onExecutionMode} />
        <label>
          Ask before acting
          <select
            aria-label="Ask before acting"
            value={String(props.safetyTier)}
            onChange={(event) => props.onSafetyTier(Number(event.target.value))}
          >
            <option value="0">Full control</option>
            <option value="1">Ask once</option>
            <option value="2">Ask each time</option>
            <option value="3">Hand over</option>
          </select>
        </label>
      </article>
      ) : null}

      {showGroup("appearance companion theme look obsidian frosted night mail") ? (
      <article className="dlb-settings-group" data-settings-group="appearance">
        <h3>Appearance &amp; Companion</h3>
        <LookPicker />
        <ThemeToggle withLabel />
        <label className="skill-approval-toggle">
          <input
            type="checkbox"
            checked={props.companionEnabled}
            onChange={(event) => props.onCompanionEnabled(event.target.checked)}
          />
          Show the companion
        </label>
        {showNightMail ? <NightMailSettings /> : null}
      </article>
      ) : null}

      {props.workspace ? (
        <WorkspaceSettings {...props.workspace} filter={needle} placement="bottom" />
      ) : null}

      {showGroup("updates about version") ? (
      <article className="dlb-settings-group" data-settings-group="updates">
        <h3>Updates &amp; About</h3>
        <p>DeadLettersBot {props.versionLabel}</p>
        <UpdateBanner ready={props.updateReady} onRestart={props.onRestartUpdate} />
        {!props.updateReady ? (
          <p className="dlb-settings-hint">You are on the current build.</p>
        ) : null}
      </article>
      ) : null}

      {proBody.mounted ? (
        <ProTelemetryPanel
          ref={proBody.ref}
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
