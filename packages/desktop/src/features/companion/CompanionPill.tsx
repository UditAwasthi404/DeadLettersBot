import { LiveKitty } from "../../pet/LiveKitty.tsx";
import type { PetMood } from "../../pet/types.ts";
import { Mic, Pause, Play, Square } from "../../design/icons/index.ts";
import "../../design/night-mail-companion.css";
import { useCompanionNightMail } from "./companion-night-mail.ts";

export type CompanionPillState = {
  mood?: PetMood;
  narration: string;
  running: boolean;
  paused: boolean;
  listening?: boolean;
  interim?: string;
};

type CompanionPillProps = {
  state: CompanionPillState;
  onPause: () => void;
  onResume: () => void;
  onTakeOver: () => void;
  onStop: () => void;
  onToggleVoice?: () => void;
  onVoiceHoldStart?: () => void;
  onVoiceHoldEnd?: () => void;
};

export function CompanionPill({
  state,
  onPause,
  onResume,
  onTakeOver,
  onStop,
  onToggleVoice,
  onVoiceHoldStart,
  onVoiceHoldEnd,
}: CompanionPillProps) {
  const nightMail = useCompanionNightMail();
  const line = state.listening && state.interim ? state.interim : state.narration || "Ready";
  return (
    <div
      className={`dlb-companion-pill${state.running ? " is-live" : ""}${state.paused ? " is-paused" : ""}`}
      data-testid="companion-pill"
      data-night-mail-swatch={nightMail ?? undefined}
    >
      <span className="companion-kitty">
        <LiveKitty
          size={65}
          mood={state.listening ? "listening" : state.paused ? "attention" : state.mood ?? (state.running ? "working" : "idle")}
        />
      </span>
      <output className="dlb-companion-line" aria-live="polite">
        {line}
      </output>
      {onToggleVoice ? (
        <button
          type="button"
          className={`dlb-companion-icon${state.listening ? " is-listening" : ""}`}
          aria-label={state.listening ? "Stop voice input" : "Push to talk"}
          aria-pressed={Boolean(state.listening)}
          onPointerDown={onVoiceHoldStart}
          onPointerUp={onVoiceHoldEnd}
          onPointerLeave={onVoiceHoldEnd}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onToggleVoice();
            }
          }}
        >
          <Mic size={14} aria-hidden="true" />
        </button>
      ) : null}
      {state.running ? (
        <>
          <button
            type="button"
            className="dlb-companion-text"
            onClick={state.paused ? onResume : onPause}
          >
            {state.paused ? (
              <>
                <Play size={12} aria-hidden="true" />
                Resume
              </>
            ) : (
              <>
                <Pause size={12} aria-hidden="true" />
                Pause
              </>
            )}
          </button>
          <button type="button" className="dlb-companion-text" onClick={onTakeOver}>
            Take Over
          </button>
          <button type="button" className="dlb-companion-stop" aria-label="Stop" onClick={onStop}>
            <Square size={11} aria-hidden="true" />
            Stop
          </button>
        </>
      ) : null}
    </div>
  );
}
