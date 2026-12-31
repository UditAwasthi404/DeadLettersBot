import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { riseIn, useAutoHeight } from "./design/motion.ts";
import type { ExecutionMode } from "./features/host/execution-mode.ts";
import {
  type KeyProbeResult,
  type OllamaDetectResult,
  detectOllama,
  detectProviderFromKey,
  persistProbe,
  readOnboardingStep,
  trimApiKey,
  writeOnboardingStep,
} from "./features/onboarding/model-probe.ts";
import {
  type TestRunState,
  advanceTestRun,
  initialTestRun,
  pauseTestRun,
  resumeTestRun,
  startTestRun,
  stopTestRun,
  takeOverTestRun,
} from "./features/onboarding/test-run.ts";
import { OnboardingAppearance } from "./features/onboarding/OnboardingAppearance.tsx";

export type OnboardingBrain = {
  mode: "local" | "cloud";
  provider: string;
  model: string;
  apiKey?: string;
  baseUrl?: string;
};

export type OnboardingProps = {
  dockerAvailable?: boolean;
  gatewayHint?: string;
  detectLocal?: () => Promise<OllamaDetectResult>;
  probeKey?: (key: string, provider: string) => Promise<KeyProbeResult>;
  onBrainReady?: (brain: OnboardingBrain) => Promise<void> | void;
  onSafetyReady?: (choice: { mode: ExecutionMode; allowControl: boolean }) => Promise<void> | void;
  onSkip: (step: 1 | 2 | 3) => void;
  onComplete: () => void;
};

export function Onboarding({
  dockerAvailable = false,
  gatewayHint,
  detectLocal = detectOllama,
  probeKey,
  onBrainReady,
  onSafetyReady,
  onSkip,
  onComplete,
}: OnboardingProps) {
  const panelRef = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<1 | 2 | 3>(() => readOnboardingStep());
  const [busy, setBusy] = useState(false);
  const [ollama, setOllama] = useState<OllamaDetectResult | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [provider, setProvider] = useState("");
  const [showLocalUrl, setShowLocalUrl] = useState(false);
  const [localUrl, setLocalUrl] = useState("http://127.0.0.1:1234/v1");
  const [brainError, setBrainError] = useState("");
  const [mode, setMode] = useState<ExecutionMode>("protected_pc");
  const [allowControl, setAllowControl] = useState(false);
  const [escDemo, setEscDemo] = useState<"idle" | "waiting" | "stopped">("idle");
  const [test, setTest] = useState<TestRunState>(initialTestRun);
  const sandbox = mode === "sandbox";

  useEffect(() => {
    writeOnboardingStep(step);
  }, [step]);

  const attachPanel = useAutoHeight(
    `${step}:${mode}:${escDemo}:${test.phase}:${showLocalUrl}:${Boolean(brainError)}`,
    panelRef,
  );
  const shownStep = useRef(step);
  useLayoutEffect(() => {
    const direction = Math.sign(step - shownStep.current);
    shownStep.current = step;
    if (!direction || !panelRef.current) return;
    Array.from(panelRef.current.children).forEach((child, index) => {
      riseIn(child, { x: 18 * direction, y: 0, duration: 360, delay: Math.min(index, 5) * 25 });
    });
  }, [step]);

  useEffect(() => {
    let active = true;
    void detectLocal().then((result) => {
      if (active) setOllama(result);
    });
    return () => {
      active = false;
    };
  }, [detectLocal]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-focus when Ollama detection reveals the primary action.
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const target =
      step === 1
        ? panel.querySelector<HTMLElement>(".is-primary, input")
        : panel.querySelector<HTMLElement>(".is-primary, button");
    target?.focus();
  }, [ollama, step]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (step === 2 && escDemo === "waiting") {
          event.preventDefault();
          setEscDemo("stopped");
          return;
        }
        if (step === 3 && (test.phase === "running" || test.phase === "paused")) {
          event.preventDefault();
          setTest((current) => stopTestRun(current));
        }
        return;
      }
      if (event.key !== "Tab") return;
      const items = Array.from(
        panel.querySelectorAll<HTMLElement>("button, input, textarea, select, a[href]"),
      ).filter((item) => !item.hasAttribute("disabled"));
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    panel.addEventListener("keydown", onKeyDown);
    return () => panel.removeEventListener("keydown", onKeyDown);
  }, [escDemo, step, test.phase]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: narration changes must restart the step timer.
  useEffect(() => {
    if (step !== 3 || test.phase !== "running") return;
    const timer = window.setTimeout(() => {
      setTest((current) => advanceTestRun(current, sandbox));
    }, 700);
    return () => window.clearTimeout(timer);
  }, [sandbox, step, test.narration, test.phase]);

  async function acceptLocal() {
    if (!ollama?.ok) return;
    setBusy(true);
    setBrainError("");
    try {
      const brain = { mode: "local" as const, provider: "ollama", model: ollama.model };
      persistProbe(brain);
      await onBrainReady?.(brain);
      setStep(2);
    } catch (err) {
      setBrainError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function acceptKey() {
    const key = trimApiKey(apiKey);
    const chosen = provider || detectProviderFromKey(key);
    setBusy(true);
    setBrainError("");
    try {
      const probe = probeKey
        ? await probeKey(key, chosen)
        : window.agentOS.onboarding?.probeKey
          ? ((await window.agentOS.onboarding.probeKey(key, chosen)) as KeyProbeResult)
          : ({
              ok: false,
              errorClass: "unknown",
              message: "Could not check that key.",
            } as KeyProbeResult);
      if (!probe.ok) {
        setBrainError(probe.message);
        return;
      }
      const brain = {
        mode: "cloud" as const,
        provider: probe.provider,
        model: probe.model,
        apiKey: key,
      };
      persistProbe(brain);
      await onBrainReady?.(brain);
      setStep(2);
    } catch (err) {
      setBrainError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function acceptLocalServer() {
    setBusy(true);
    setBrainError("");
    try {
      const brain = {
        mode: "local" as const,
        provider: "openai-compatible",
        model: "local",
        baseUrl: localUrl.trim(),
      };
      persistProbe(brain);
      await onBrainReady?.(brain);
      setStep(2);
    } catch (err) {
      setBrainError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function continueSafety() {
    if (mode === "protected_pc" && !allowControl) return;
    if (mode === "sandbox" && !dockerAvailable) return;
    if (escDemo !== "stopped") return;
    setBusy(true);
    try {
      await onSafetyReady?.({ mode, allowControl });
      setStep(3);
    } finally {
      setBusy(false);
    }
  }

  const canContinueSafety =
    escDemo === "stopped" && (mode === "sandbox" ? dockerAvailable : allowControl) && !busy;

  return (
    <dialog
      open
      ref={attachPanel}
      className="onboarding dlb-onboarding"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      onCancel={(event) => event.preventDefault()}
    >
      <p className="onboarding-step">Step {step} of 3</p>

      {step === 1 ? (
        <>
          <h2 id="onboarding-title">Connect a brain</h2>
          <p>
            DeadLettersBot needs a model to plan each step. A local model stays on this PC. A cloud
            key is stored on this PC.
          </p>
          {ollama?.ok ? (
            <div className="dlb-soft-card">
              <p className="dlb-kicker">Local model found</p>
              <p>{ollama.model}</p>
              <button
                type="button"
                className="is-primary"
                disabled={busy}
                onClick={() => void acceptLocal()}
              >
                Use this model
              </button>
            </div>
          ) : (
            <>
              <p className="onboarding-quiet">
                {ollama && !ollama.ok && ollama.reason === "no_model"
                  ? "Ollama is running, but no model is installed."
                  : "No local model detected."}
              </p>
              <label className="onboarding-field">
                API key
                <input
                  aria-label="API key"
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  onChange={(event) => {
                    const next = event.target.value;
                    setApiKey(next);
                    const guessed = detectProviderFromKey(next);
                    if (guessed) setProvider(guessed);
                  }}
                />
              </label>
              <label className="onboarding-field">
                Provider
                <select
                  aria-label="Provider"
                  value={provider}
                  onChange={(event) => setProvider(event.target.value)}
                >
                  <option value="">Detect from key</option>
                  <option value="openai">OpenAI</option>
                  <option value="anthropic">Anthropic</option>
                  <option value="xai">xAI</option>
                  <option value="google">Google</option>
                </select>
              </label>
              <div className="onboarding-actions">
                <button
                  type="button"
                  className="is-primary"
                  disabled={busy || !trimApiKey(apiKey)}
                  onClick={() => void acceptKey()}
                >
                  {busy ? "Checking…" : "Use this key"}
                </button>
              </div>
            </>
          )}
          <button
            type="button"
            className="onboarding-skip"
            onClick={() => setShowLocalUrl((value) => !value)}
          >
            I have a local server
          </button>
          {showLocalUrl ? (
            <label className="onboarding-field">
              Base URL
              <input
                aria-label="Local server URL"
                value={localUrl}
                onChange={(event) => setLocalUrl(event.target.value)}
              />
              <button type="button" disabled={busy} onClick={() => void acceptLocalServer()}>
                Use this server
              </button>
            </label>
          ) : null}
          {brainError ? (
            <p className="onboarding-error" role="alert">
              {brainError}
            </p>
          ) : null}
          {gatewayHint ? <p className="onboarding-quiet">{gatewayHint}</p> : null}
          <OnboardingAppearance />
        </>
      ) : null}

      {step === 2 ? (
        <>
          <h2 id="onboarding-title">Choose safety mode</h2>
          <p>Two ways to work. You can change this later.</p>
          <div className="dlb-choice-grid">
            <button
              type="button"
              className={`dlb-soft-card dlb-choice${mode === "protected_pc" ? " is-selected" : ""}`}
              aria-pressed={mode === "protected_pc"}
              onClick={() => setMode("protected_pc")}
            >
              <strong>Protected PC</strong>
              <span>
                The agent can move the mouse and type here. Risky actions still pause for you.
              </span>
            </button>
            <button
              type="button"
              className={`dlb-soft-card dlb-choice${mode === "sandbox" ? " is-selected" : ""}`}
              aria-pressed={mode === "sandbox"}
              disabled={!dockerAvailable}
              onClick={() => setMode("sandbox")}
            >
              <strong>Sandbox VM</strong>
              <span>
                {dockerAvailable
                  ? "The agent works in an isolated desktop. Your mouse stays yours."
                  : "Sandbox needs Docker Desktop."}
              </span>
            </button>
          </div>
          <ul className="dlb-safety-notes">
            <li>Passwords, 2FA, and payments pause automatically.</li>
            <li>
              Press <kbd>Esc</kbd> to stop immediately.
            </li>
          </ul>
          {mode === "protected_pc" ? (
            <label className="dlb-toggle-row">
              <input
                type="checkbox"
                checked={allowControl}
                onChange={(event) => setAllowControl(event.target.checked)}
              />
              Allow control of this PC
            </label>
          ) : null}
          <div className="dlb-soft-card dlb-esc-demo">
            {escDemo === "idle" ? (
              <>
                <p>Press Esc. The agent must stop immediately.</p>
                <button type="button" onClick={() => setEscDemo("waiting")}>
                  Try the stop key
                </button>
              </>
            ) : null}
            {escDemo === "waiting" ? <p>Trying the stop key. Press Esc.</p> : null}
            {escDemo === "stopped" ? <p>Stopped.</p> : null}
          </div>
          <div className="onboarding-actions">
            <button type="button" onClick={() => setStep(1)}>
              Back
            </button>
            <button
              type="button"
              className="is-primary"
              disabled={!canContinueSafety}
              onClick={() => void continueSafety()}
            >
              Continue
            </button>
          </div>
        </>
      ) : null}

      {step === 3 ? (
        <>
          <h2 id="onboarding-title">Live test run</h2>
          <p>
            This task is safe. It {sandbox ? "opens a sandbox page" : "opens Notepad"}, types one
            line, and stops. You can press Esc at any time.
          </p>
          {test.phase === "idle" ? (
            <div className="onboarding-actions">
              <button
                type="button"
                className="is-primary"
                onClick={() => setTest(startTestRun(sandbox))}
              >
                Run the test
              </button>
              <button type="button" onClick={() => onSkip(3)}>
                Skip test run
              </button>
            </div>
          ) : (
            <div className="dlb-soft-card dlb-test-run" data-testid="onboarding-test-run">
              <p className="dlb-live-line">
                <span className="dlb-live-dot" aria-hidden="true" />
                <span aria-live="polite">{test.narration}</span>
              </p>
              <div className="onboarding-actions">
                {test.phase === "running" ? (
                  <button type="button" onClick={() => setTest((current) => pauseTestRun(current))}>
                    Pause
                  </button>
                ) : null}
                {test.phase === "running" || test.phase === "paused" ? (
                  <button
                    type="button"
                    onClick={() => setTest((current) => takeOverTestRun(current))}
                  >
                    Take Over
                  </button>
                ) : null}
                {test.phase === "paused" || test.phase === "takeover" ? (
                  <button
                    type="button"
                    className="is-primary"
                    onClick={() => setTest((current) => resumeTestRun(current, sandbox))}
                  >
                    Resume
                  </button>
                ) : null}
                {test.phase === "stopped" ? (
                  <button
                    type="button"
                    className="is-primary"
                    onClick={() => setTest(startTestRun(sandbox))}
                  >
                    Run the test
                  </button>
                ) : null}
                {test.phase === "done" ? (
                  <button type="button" className="is-primary" onClick={onComplete}>
                    Open workspace
                  </button>
                ) : null}
              </div>
            </div>
          )}
          <div className="onboarding-actions">
            <button type="button" onClick={() => setStep(2)}>
              Back
            </button>
          </div>
        </>
      ) : null}

      {step !== 3 || test.phase === "idle" ? (
        <button type="button" className="onboarding-skip" onClick={() => onSkip(step)}>
          Skip for now
        </button>
      ) : null}
    </dialog>
  );
}
