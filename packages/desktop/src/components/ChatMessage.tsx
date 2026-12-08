import { Button } from "@radix-ui/themes";
import {
  Check,
  Copy,
  CornerUpLeft,
  MoreHorizontal,
  ShieldAlert,
  Smile,
  Wrench,
} from "lucide-react";
import * as React from "react";
import { AgentAvatar } from "./AgentAvatar.tsx";

const AssistantMarkdown = React.lazy(() => import("../AssistantMarkdown.tsx"));

export type ChatMessageData = {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  toolName?: string;
  approval?: { actionId: string; permissionLevel: number };
  /** Base64 JPEG from the computer action, already size-capped by the runner. */
  thumbnail?: string;
  modality?: "text" | "screenshot";
  runId?: string;
};

type ChatMessageProps = {
  item: ChatMessageData;
  index: number;
  botName: string;
  onDecide: (item: ChatMessageData, decision: "allow_once" | "always_allow" | "deny") => void;
  onError: (error: unknown) => void;
};

function CopyButton({ text, compact = false }: { text: string; compact?: boolean }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <Button
      type="button"
      className={`copy-button${copied ? " is-copied" : ""}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        } catch {
          // Clipboard access can be denied; leave the label unchanged.
        }
      }}
    >
      {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
      {compact ? (
        <span className="sr-only">{copied ? "Copied" : "Copy"}</span>
      ) : copied ? (
        "Copied"
      ) : (
        "Copy"
      )}
    </Button>
  );
}

function ChatMessageView({ item, index, botName, onDecide, onError }: ChatMessageProps) {
  if (item.role === "tool") {
    const awaitingApproval = item.approval !== undefined;
    return (
      <article
        className={`message tool${awaitingApproval ? " tool--approval" : ""}`}
        style={{ "--stagger": index } as React.CSSProperties}
      >
        <details open={awaitingApproval}>
          <summary>
            {awaitingApproval ? (
              <ShieldAlert size={13} aria-hidden="true" />
            ) : (
              <Wrench size={13} aria-hidden="true" />
            )}
            {item.toolName}
          </summary>
          {awaitingApproval && (
            <p className="tool-approval-note">Review this request before the agent continues.</p>
          )}
          <pre>{item.content}</pre>
          {item.approval && (
            <div className="approval-actions">
              <Button
                type="button"
                className="primary"
                onClick={() => onDecide(item, "allow_once")}
              >
                Allow once
              </Button>
              <Button type="button" onClick={() => onDecide(item, "always_allow")}>
                Always allow
              </Button>
              <Button type="button" className="deny" onClick={() => onDecide(item, "deny")}>
                Deny
              </Button>
            </div>
          )}
        </details>
      </article>
    );
  }

  const assistant = item.role === "assistant";
  return (
    <article
      className={`message ${item.role}`}
      style={{ "--stagger": index } as React.CSSProperties}
    >
      <div className="message-bubble">
        <div className="message-label">
          <AgentAvatar kind={assistant ? "agent" : "user"} name={botName} size="sm" />
          <span>{assistant ? botName : "You"}</span>
          {assistant && <CopyButton text={item.content} />}
        </div>
        <div className={`message-content${assistant ? " markdown-content" : ""}`}>
          {assistant ? (
            <React.Suspense fallback={<span className="markdown-loading">Formatting reply…</span>}>
              <AssistantMarkdown content={item.content} onError={onError} />
            </React.Suspense>
          ) : (
            item.content
          )}
        </div>
        {assistant && (
          <div className="message-actions">
            <button type="button" aria-label="React" title="React">
              <Smile size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Reply"
              title="Reply"
              onClick={() => {
                const field = document.querySelector<HTMLTextAreaElement>(
                  ".composer textarea, .composer .rt-TextAreaInput",
                );
                field?.focus();
              }}
            >
              <CornerUpLeft size={14} aria-hidden="true" />
            </button>
            <CopyButton text={item.content} compact />
            <button type="button" aria-label="More" title="More">
              <MoreHorizontal size={14} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

export const ChatMessage = React.memo(ChatMessageView, (prev, next) => {
  return (
    prev.item.id === next.item.id &&
    prev.item.role === next.item.role &&
    prev.item.content === next.item.content &&
    prev.item.toolName === next.item.toolName &&
    prev.item.approval?.actionId === next.item.approval?.actionId &&
    prev.botName === next.botName
  );
});
