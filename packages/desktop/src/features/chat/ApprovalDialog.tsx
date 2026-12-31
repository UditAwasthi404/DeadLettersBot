import { Dialog } from "@radix-ui/themes";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/Button.tsx";
import { ShieldAlert } from "../../design/icons/index.ts";
import { useRetained } from "../../design/motion.ts";
import {
  type ApprovalDecision,
  type ApprovalPrompt,
  HANDOFF_APPROVAL_ID,
  promptFor,
} from "./approval-prompt.ts";

/** Ignores an Allow click that was meant for whatever sat under the popup. */
export const APPROVAL_ARM_MS = 500;

export type PendingApproval = {
  id: string;
  content: string;
  approval?: { actionId: string; permissionLevel: number; prompt?: ApprovalPrompt };
};

export type ApprovalDialogProps<T extends PendingApproval> = {
  item: T | null;
  botName: string;
  /** Other requests waiting behind this one. */
  queued?: number;
  armMs?: number;
  onDecide: (item: T, decision: ApprovalDecision) => void | Promise<void>;
  onStop?: (item: T) => void;
  /** Leaves the request open in the conversation. */
  onDismiss: (item: T) => void;
};

export function ApprovalDialog<T extends PendingApproval>({
  item,
  botName,
  queued = 0,
  armMs = APPROVAL_ARM_MS,
  onDecide,
  onStop,
  onDismiss,
}: ApprovalDialogProps<T>) {
  const shown = useRetained(item);
  const contentRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState("");
  const [armed, setArmed] = useState("");
  const id = item?.id ?? "";
  /** True once the user has moved through this request with Tab. */
  const tabbed = useRef(false);
  const latest = useRef({ item, onDismiss });
  latest.current = { item, onDismiss };

  useEffect(() => {
    if (!id) return;
    tabbed.current = false;
    // A request that follows another reuses this dialog, so focus may still sit on a button.
    contentRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Tab") tabbed.current = true;
      if (event.key !== "Escape") return;
      // The app-wide Escape shortcut would otherwise pause the run.
      event.preventDefault();
      event.stopPropagation();
      const current = latest.current.item;
      if (current && current.approval?.actionId !== HANDOFF_APPROVAL_ID)
        latest.current.onDismiss(current);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [id]);

  useEffect(() => {
    if (!id) return;
    setBusy("");
    if (armMs <= 0) {
      setArmed(id);
      return;
    }
    setArmed("");
    const timer = window.setTimeout(() => setArmed(id), armMs);
    return () => window.clearTimeout(timer);
  }, [id, armMs]);

  const prompt = shown ? promptFor(shown) : null;
  const sending = Boolean(id) && busy === id;
  // The gateway can only continue or cancel these, so the choice stays on screen.
  const stopOnly = shown?.approval?.actionId === HANDOFF_APPROVAL_ID;

  async function choose(decision: ApprovalDecision) {
    if (!item || sending) return;
    if (decision !== "deny" && armMs > 0 && armed !== item.id) return;
    setBusy(item.id);
    try {
      await onDecide(item, decision);
    } finally {
      setBusy((current) => (current === item.id ? "" : current));
    }
  }

  return (
    <Dialog.Root
      open={item !== null}
      onOpenChange={(open) => {
        if (!open && item && !stopOnly) onDismiss(item);
      }}
    >
      {shown && prompt ? (
        <Dialog.Content
          ref={contentRef}
          className="approval-dialog"
          maxWidth="500px"
          aria-busy={sending || undefined}
          onOpenAutoFocus={(event) => {
            // Keep focus off the buttons so a stray keystroke cannot approve.
            event.preventDefault();
            contentRef.current?.focus();
          }}
          onPointerDownOutside={(event) => event.preventDefault()}
        >
          <div className="approval-dialog-head">
            <span className="approval-dialog-icon" aria-hidden="true">
              <ShieldAlert size={20} />
            </span>
            <div>
              <Dialog.Title>Approval needed</Dialog.Title>
              <Dialog.Description size="2">
                {botName} is waiting for your permission.
              </Dialog.Description>
            </div>
          </div>
          <div className="approval-dialog-body">
            {prompt.scope ? <span className="approval-dialog-scope">{prompt.scope}</span> : null}
            <p className="approval-dialog-action">{prompt.title}</p>
            {prompt.detail ? <pre className="approval-dialog-detail">{prompt.detail}</pre> : null}
          </div>
          {queued > 0 ? (
            <p className="approval-dialog-queued">
              {queued === 1 ? "1 more request is waiting." : `${queued} more requests are waiting.`}
            </p>
          ) : null}
          <div className="approval-dialog-actions">
            {onStop && !stopOnly ? (
              <Button
                variant="ghost"
                className="approval-dialog-stop"
                disabled={sending}
                onClick={() => item && onStop(item)}
              >
                Stop task
              </Button>
            ) : null}
            <Button variant="secondary" disabled={sending} onClick={() => void choose("deny")}>
              {stopOnly ? "Stop task" : "Deny"}
            </Button>
            <Button
              loading={sending}
              onKeyDown={(event) => {
                // Showing a hidden window can drop focus here while the user is typing.
                if (
                  (event.key === "Enter" || event.key === " ") &&
                  (event.repeat || !tabbed.current)
                )
                  event.preventDefault();
              }}
              onClick={() => void choose("allow_once")}
            >
              Allow
            </Button>
          </div>
        </Dialog.Content>
      ) : null}
    </Dialog.Root>
  );
}
