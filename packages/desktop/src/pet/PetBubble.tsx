import type { PetNotice } from "./types";

interface PetBubbleProps {
  notice: PetNotice;
  queuedCount: number;
  onOpen: () => void;
  onApprove: () => void;
  onDeny: () => void;
  onTakeover: () => void;
  onDismiss: () => void;
}

export function PetBubble({
  notice,
  queuedCount,
  onOpen,
  onApprove,
  onDeny,
  onTakeover,
  onDismiss,
}: PetBubbleProps) {
  return (
    <section className={`pet-bubble pet-bubble--${notice.kind}`} aria-live="polite">
      <header className="pet-bubble-heading">
        <span className="pet-bubble-mark" aria-hidden="true">
          ✦
        </span>
        <strong>{notice.title}</strong>
        {queuedCount > 0 && <span className="pet-queue-count">+{queuedCount}</span>}
        <button
          type="button"
          className="pet-close"
          aria-label="Dismiss notification"
          onClick={onDismiss}
        >
          ×
        </button>
      </header>
      <p>{notice.summary}</p>
      <div className="pet-bubble-actions">
        {notice.kind === "confirmation" ? (
          <>
            <button type="button" className="pet-action pet-action--primary" onClick={onApprove}>
              Approve
            </button>
            <button type="button" className="pet-action" onClick={onDeny}>
              Deny
            </button>
          </>
        ) : notice.takeover ? (
          <button type="button" className="pet-action pet-action--primary" onClick={onTakeover}>
            Take over
          </button>
        ) : notice.kind === "input" ? (
          <button type="button" className="pet-action pet-action--primary" onClick={onOpen}>
            Open
          </button>
        ) : (
          <button type="button" className="pet-action pet-action--primary" onClick={onOpen}>
            Open
          </button>
        )}
        {(notice.kind === "info" || notice.kind === "input") && (
          <button type="button" className="pet-action pet-action--quiet" onClick={onDismiss}>
            Dismiss
          </button>
        )}
      </div>
      {notice.kind === "confirmation" && (
        <span className="pet-confirmation-note">The agent is waiting for your decision.</span>
      )}
    </section>
  );
}
