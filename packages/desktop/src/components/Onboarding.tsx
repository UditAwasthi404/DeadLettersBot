import { useEffect, useRef } from "react";
import { Link2, ListChecks, Search, Sparkles } from "../design/icons/index.ts";
import { WELCOME_SUGGESTIONS } from "./Welcome.tsx";

const ICONS = [Sparkles, Link2, ListChecks, Search] as const;

export function Onboarding({
  step,
  gatewayLabel,
  connected,
  agentName,
  busy,
  onAgentName,
  onContinue,
  onCreateAgent,
  onPickTask,
  onSkip,
}: {
  step: 1 | 2 | 3;
  gatewayLabel: string;
  connected: boolean;
  agentName: string;
  busy: boolean;
  onAgentName: (value: string) => void;
  onContinue: () => void;
  onCreateAgent: () => void;
  onPickTask: (prompt: string) => void;
  onSkip: () => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const target =
      step === 2
        ? panel.querySelector<HTMLElement>("input")
        : step === 3
          ? panel.querySelector<HTMLElement>(".onboarding-tasks button")
          : panel.querySelector<HTMLElement>(".is-primary");
    target?.focus();
  }, [step]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = Array.from(
        panel.querySelectorAll<HTMLElement>("button, input, textarea, a[href]"),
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
  }, [step]);

  return (
    <section
      ref={panelRef}
      className="onboarding"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
    >
      <p className="onboarding-step">Step {step} of 3</p>
      {step === 1 ? (
        <>
          <h2 id="onboarding-title">Connect the runtime</h2>
          <p>
            Chats, tools, and files go through the gateway on this computer. You’re{" "}
            {connected ? "connected" : "not connected"} to {gatewayLabel}.
          </p>
          <div className="onboarding-actions">
            <button type="button" className="is-primary" disabled={busy} onClick={onContinue}>
              {connected ? "Continue" : "Retry connection"}
            </button>
          </div>
        </>
      ) : null}
      {step === 2 ? (
        <>
          <h2 id="onboarding-title">Name your agent</h2>
          <p>This is who you’ll talk to. You can add more agents later.</p>
          <label className="onboarding-field">
            Agent name
            <input
              value={agentName}
              maxLength={80}
              autoFocus
              onChange={(event) => onAgentName(event.target.value)}
            />
          </label>
          <div className="onboarding-actions">
            <button type="button" className="is-primary" disabled={busy || !agentName.trim()} onClick={onCreateAgent}>
              {busy ? "Creating…" : "Create agent"}
            </button>
          </div>
        </>
      ) : null}
      {step === 3 ? (
        <>
          <h2 id="onboarding-title">Try a first task</h2>
          <p>Pick one to send now. You can stop the run from the composer.</p>
          <div className="onboarding-tasks">
            {WELCOME_SUGGESTIONS.map(({ label }, index) => {
              const Icon = ICONS[index] ?? Sparkles;
              return (
                <button key={label} type="button" disabled={busy} onClick={() => onPickTask(label)}>
                  <Icon size={14} aria-hidden="true" />
                  {label}
                </button>
              );
            })}
          </div>
        </>
      ) : null}
      <button type="button" className="onboarding-skip" onClick={onSkip}>
        Skip for now
      </button>
    </section>
  );
}
