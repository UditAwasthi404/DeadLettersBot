import { useEffect, useRef, type KeyboardEvent } from "react";

export function OfflineBanner() {
  return (
    <p className="offline-banner" role="status">
      Not connected to the runtime. Send stays off until the gateway answers.
    </p>
  );
}

export function TurnErrorCard({
  message,
  onRetry,
  onDismiss,
}: {
  message: string;
  onRetry?: () => void;
  onDismiss: () => void;
}) {
  const summary = message.trim() || "The run didn't finish.";
  const long = summary.length > 140;
  const retryRef = useRef<HTMLButtonElement>(null);
  const dismissRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    (retryRef.current ?? dismissRef.current)?.focus();
  }, [message]);

  function returnToComposer() {
    queueMicrotask(() => {
      document
        .querySelector<HTMLTextAreaElement>(".composer textarea, .composer .rt-TextAreaInput")
        ?.focus();
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onDismiss();
    returnToComposer();
  }

  return (
    <article className="turn-error" role="alert" onKeyDown={onKeyDown}>
      <strong>Couldn’t finish this step</strong>
      <p>{long ? `${summary.slice(0, 140).trimEnd()}…` : summary}</p>
      {long ? (
        <details>
          <summary>Details</summary>
          <p>{summary}</p>
        </details>
      ) : null}
      <div className="turn-error-actions">
        {onRetry ? (
          <button
            ref={retryRef}
            type="button"
            className="is-primary"
            onClick={() => {
              onRetry?.();
              returnToComposer();
            }}
          >
            Retry
          </button>
        ) : null}
        <button
          ref={dismissRef}
          type="button"
          onClick={() => {
            onDismiss();
            returnToComposer();
          }}
        >
          Dismiss
        </button>
      </div>
    </article>
  );
}
