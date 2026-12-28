import { Mic, Pause, Play, Square } from "../../design/icons/index.ts";

export type CompanionPillState = {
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
  const line = state.listening && state.interim ? state.interim : state.narration || "Ready";
  return (
    <div
      className={`dlb-companion-pill${state.running ? " is-live" : ""}${state.paused ? " is-paused" : ""}`}
      data-testid="companion-pill"
    >
      <span className={`dlb-live-dot${state.running && !state.paused ? "" : " is-idle"}`} />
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
