import { useEffect, useRef } from "react";
import { CheckCircle2, TriangleAlert, X } from "../../design/icons/index.ts";
import { usePresence, useRetained } from "../../design/motion.ts";

export type ToastKind = "error" | "success";

export type ToastHostAction = {
  label: string;
  onClick: () => void;
};

type ToastProps = {
  kind: ToastKind;
  message: string;
  action?: ToastHostAction;
  closing?: boolean;
  onDismiss: () => void;
};

const LIFETIME_MS: Record<ToastKind, number> = { error: 8000, success: 3500 };
const ICONS = { error: TriangleAlert, success: CheckCircle2 } as const;

function Toast({ kind, message, action, closing = false, onDismiss }: ToastProps) {
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const lifeMs = action ? 5000 : LIFETIME_MS[kind];
  useEffect(() => {
    if (closing) return;
    const timer = window.setTimeout(() => dismissRef.current(), lifeMs);
    return () => window.clearTimeout(timer);
  }, [lifeMs, closing]);
  const Icon = ICONS[kind];
  return (
    <div
      className={`toast toast--${kind}`}
      role={kind === "error" ? "alert" : "status"}
      data-testid="toast"
      data-closing={closing ? "" : undefined}
    >
      <span className="toast-icon" aria-hidden="true">
        <Icon size={14} />
      </span>
      <span className="toast-message">{message}</span>
      {action ? (
        <button type="button" className="toast-action" onClick={action.onClick}>
          {action.label}
        </button>
      ) : null}
      <button type="button" className="toast-dismiss" aria-label="Dismiss" onClick={onDismiss}>
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  );
}

export function ToastHost({
  error,
  notice,
  noticeAction,
  onDismissError,
  onDismissNotice,
}: {
  error: string;
  notice: string;
  noticeAction?: ToastHostAction;
  onDismissError: () => void;
  onDismissNotice: () => void;
}) {
  const errorShown = usePresence(Boolean(error));
  const noticeShown = usePresence(Boolean(notice));
  const errorText = useRetained(error);
  const noticeText = useRetained(notice);
  const lastAction = useRef(noticeAction);
  if (notice) lastAction.current = noticeAction;
  if (!errorShown.mounted && !noticeShown.mounted) return null;
  return (
    <div className="toast-viewport dlb-toast-host" data-testid="toast-host">
      {errorShown.mounted ? (
        <Toast
          key={`error:${errorText}`}
          kind="error"
          message={errorText}
          closing={errorShown.closing}
          onDismiss={onDismissError}
        />
      ) : null}
      {noticeShown.mounted ? (
        <Toast
          key={`notice:${noticeText}`}
          kind="success"
          message={noticeText}
          action={lastAction.current}
          closing={noticeShown.closing}
          onDismiss={onDismissNotice}
        />
      ) : null}
    </div>
  );
}

export function ToastStack(props: {
  error: string;
  notice: string;
  onDismissError: () => void;
  onDismissNotice: () => void;
}) {
  return <ToastHost {...props} />;
}
