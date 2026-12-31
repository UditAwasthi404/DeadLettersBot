type HandoffBarProps = {
  active: boolean;
  safeToShutdown?: boolean;
  onContinueCloud: () => void;
  onContinueLocal: () => void;
  onPause: () => void;
  onCancel: () => void;
};

/** Manual transfer controls. Auto transfer stays off unless the task policy allows it. */
export function HandoffBar({
  active,
  safeToShutdown = false,
  onContinueCloud,
  onContinueLocal,
  onPause,
  onCancel,
}: HandoffBarProps) {
  if (!active) return null;
  return (
    <div className="dlb-handoff-bar" role="group" aria-label="Task transfer">
      <button type="button" onClick={onContinueCloud}>
        Continue in Cloud
      </button>
      <button type="button" onClick={onContinueLocal}>
        Continue Locally
      </button>
      <button type="button" onClick={onPause}>
        Pause
      </button>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
      {safeToShutdown ? <p>Safe to shut down. The destination owns this task.</p> : null}
    </div>
  );
}
