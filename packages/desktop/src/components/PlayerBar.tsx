import { Pause, Play, Settings, Square, MousePointer2 } from "lucide-react";
import { AgentAvatar } from "./AgentAvatar.tsx";

type PlayerBarProps = {
  botName: string;
  taskTitle: string;
  running: boolean;
  paused: boolean;
  progress: number | null;
  modelLabel: string;
  onPauseToggle?: () => void;
  onStop?: () => void;
  onTakeOver?: () => void;
  onSettings?: () => void;
};

export function PlayerBar({
  botName,
  taskTitle,
  running,
  paused,
  progress,
  modelLabel,
  onPauseToggle,
  onStop,
  onTakeOver,
  onSettings,
}: PlayerBarProps) {
  const pct = progress == null ? 0 : Math.max(0, Math.min(100, progress));
  return (
    <footer className="sp-player" aria-label="Task player">
      <div className="sp-player-left">
        <AgentAvatar name={botName} size="sm" />
        <div className="min-w-0">
          <div className="sp-player-title">{running ? taskTitle || "Working…" : "Ready"}</div>
          <div className="sp-player-sub">{botName}</div>
        </div>
      </div>
      <div className="sp-player-center">
        <div className="sp-player-controls">
          <button
            type="button"
            className="sp-icon-btn"
            aria-label={paused ? "Resume" : "Pause"}
            disabled={!running || !onPauseToggle}
            onClick={onPauseToggle}
          >
            {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="sp-icon-btn"
            aria-label="Stop"
            disabled={!running || !onStop}
            onClick={onStop}
          >
            <Square size={14} fill="currentColor" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="sp-icon-btn"
            aria-label="Take over"
            disabled={!onTakeOver}
            onClick={onTakeOver}
          >
            <MousePointer2 size={16} aria-hidden="true" />
          </button>
        </div>
        <div
          className="sp-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
          style={{ ["--progress" as string]: `${pct}%` }}
        >
          <span style={{ width: `${pct}%` }} />
        </div>
      </div>
      <div className="sp-player-right" style={{ justifyContent: "flex-end" }}>
        <span className="sp-player-sub">{modelLabel}</span>
        <button
          type="button"
          className="sp-icon-btn"
          aria-label="Settings"
          onClick={onSettings}
        >
          <Settings size={16} aria-hidden="true" />
        </button>
      </div>
    </footer>
  );
}
