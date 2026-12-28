import { ListChecks, Pause, Play, Square } from "../design/icons/index.ts";

export function InspectorRunCard({
  running,
  paused,
  title,
  meta,
  onStop,
  onTogglePause,
  onSaveRoutine,
  onSaveSkill,
  onScheduleDaily,
  onHideSuggestions,
}: {
  running: boolean;
  paused: boolean;
  title: string;
  meta: string;
  onStop: () => void;
  onTogglePause: () => void;
  onSaveRoutine?: () => void;
  onSaveSkill?: () => void;
  onScheduleDaily?: () => void;
  onHideSuggestions?: () => void;
}) {
  const suggestions = !running && (onSaveRoutine || onSaveSkill);
  return (
    <>
      <section className="sp-agent-section">
        <div className="sp-agent-label">{running ? "This run" : "Last run"}</div>
        <div className="sp-agent-card inspector-run">
          <p className="inspector-run-title">{title}</p>
          <p className="inspector-run-meta" aria-live="polite">
            {meta}
          </p>
          {running ? (
            <div className="inspector-run-actions">
              <button type="button" onClick={onTogglePause}>
                {paused ? (
                  <Play size={14} aria-hidden="true" />
                ) : (
                  <Pause size={14} aria-hidden="true" />
                )}
                {paused ? "Resume" : "Pause"}
              </button>
              <button type="button" onClick={onStop}>
                <Square size={12} aria-hidden="true" />
                Stop
              </button>
            </div>
          ) : null}
        </div>
      </section>
      {suggestions ? (
        <section className="sp-agent-section">
          <div className="sp-agent-label">
            Suggested
            {onHideSuggestions ? (
              <button type="button" onClick={onHideSuggestions}>
                Hide
              </button>
            ) : null}
          </div>
          <div className="sp-agent-card inspector-run-actions">
            {onSaveSkill ? (
              <button type="button" onClick={onSaveSkill}>
                Save as Skill
              </button>
            ) : null}
            {onSaveRoutine ? (
              <button type="button" onClick={onSaveRoutine}>
                <ListChecks size={14} aria-hidden="true" />
                Save as routine
              </button>
            ) : null}
            {onScheduleDaily ? (
              <button type="button" onClick={onScheduleDaily}>
                Schedule daily
              </button>
            ) : null}
          </div>
        </section>
      ) : null}
    </>
  );
}
