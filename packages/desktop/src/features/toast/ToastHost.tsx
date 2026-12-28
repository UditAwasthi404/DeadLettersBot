import { useEffect, useRef } from "react";
import { CheckCircle2, TriangleAlert, X } from "../../design/icons/index.ts";

export type ToastKind = "error" | "success";

export type ToastHostAction = {
  label: string;
  onClick: () => void;
};

type ToastProps = {
  kind: ToastKind;
  message: string;
  action?: ToastHostAction;
  onDismiss: () => void;
};

const LIFETIME_MS: Record<ToastKind, number> = { error: 8000, success: 3500 };
const ICONS = { error: TriangleAlert, success: CheckCircle2 } as const;

function Toast({ kind, message, action, onDismiss }: ToastProps) {
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const lifeMs = action ? 5000 : LIFETIME_MS[kind];
  useEffect(() => {
    const timer = window.setTimeout(() => dismissRef.current(), lifeMs);
    return () => window.clearTimeout(timer);
  }, [lifeMs]);
  const Icon = ICONS[kind];
  return (
    <div
      className={`toast toast--${kind}`}
      role={kind === "error" ? "alert" : "status"}
      data-testid="toast"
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
  if (!error && !notice) return null;
  return (
    <div className="toast-viewport dlb-toast-host" data-testid="toast-host">
      {error ? (
        <Toast key={`error:${error}`} kind="error" message={error} onDismiss={onDismissError} />
      ) : null}
      {notice ? (
        <Toast
          key={`notice:${notice}`}
          kind="success"
          message={notice}
          action={noticeAction}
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
