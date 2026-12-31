/** Brings the chat window forward when an agent is waiting on the user's permission. */

export interface AttentionWindow {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  isVisible(): boolean;
  isFocused(): boolean;
  isAlwaysOnTop(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  moveTop(): void;
  setAlwaysOnTop(flag: boolean): void;
  flashFrame(flag: boolean): void;
}

export const RAISE_HOLD_MS = 400;
/** Handoffs have no action id of their own. */
export const HANDOFF_ACTION_ID = "handoff";
/** Matches the gateway's five-minute approval wait. */
export const APPROVAL_WAIT_MS = 5 * 60_000;

type Timer = (run: () => void, ms: number) => unknown;

const later: Timer = (run, ms) => {
  const timer = setTimeout(run, ms);
  timer.unref?.();
  return timer;
};

/** Restore, show and focus a window, even when another app is in front. */
export function raiseWindow(win: AttentionWindow | null | undefined, schedule: Timer = later) {
  if (!win || win.isDestroyed()) return false;
  if (win.isVisible() && !win.isMinimized() && win.isFocused()) return true;
  if (win.isMinimized()) win.restore();
  win.show();
  // Windows may refuse focus to a background app, so lift the window above the others briefly.
  if (!win.isAlwaysOnTop()) {
    win.setAlwaysOnTop(true);
    schedule(() => {
      if (win.isDestroyed()) return;
      win.setAlwaysOnTop(false);
      if (!win.isFocused() && win.isVisible() && !win.isMinimized()) win.flashFrame(true);
    }, RAISE_HOLD_MS);
  }
  win.moveTop();
  win.focus();
  return true;
}

type FrameLike = { type?: unknown; runId?: unknown; actionId?: unknown };

export type ApprovalSignal =
  | { kind: "ask"; key: string; runId: string }
  | { kind: "answered"; key: string; runId: string }
  | { kind: "ended"; runId: string }
  | null;

export function approvalKey(runId: string, actionId: string): string {
  return `${runId}:${actionId}`;
}

function ids(frame: unknown): { type: string; runId: string; actionId: string } {
  const row = (frame && typeof frame === "object" ? frame : {}) as FrameLike;
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  return { type: text(row.type), runId: text(row.runId), actionId: text(row.actionId) };
}

/** Reads a frame the gateway sent. */
export function incomingApprovalSignal(frame: unknown): ApprovalSignal {
  const { type, runId, actionId } = ids(frame);
  if (!runId) return null;
  if (type === "needsApproval" && actionId)
    return { kind: "ask", key: approvalKey(runId, actionId), runId };
  // The strictest permission tier arrives as a handoff.
  if (type === "secureHandoff")
    return { kind: "ask", key: approvalKey(runId, HANDOFF_ACTION_ID), runId };
  // Tools run one at a time, so later tool traffic means the wait is over.
  if (type === "toolEnd" || type === "toolStart" || type === "settled" || type === "error")
    return { kind: "ended", runId };
  return null;
}

/** Reads a frame the user sent. */
export function outgoingApprovalSignal(frame: unknown): ApprovalSignal {
  const { type, runId, actionId } = ids(frame);
  if (!runId) return null;
  if (type === "approve" && actionId)
    return { kind: "answered", key: approvalKey(runId, actionId), runId };
  if (type === "returnToBot")
    return { kind: "answered", key: approvalKey(runId, HANDOFF_ACTION_ID), runId };
  if (type === "interrupt" || type === "pause") return { kind: "ended", runId };
  return null;
}
