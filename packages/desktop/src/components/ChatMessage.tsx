import { Button } from "@radix-ui/themes";
import { Check, Copy, CornerUpLeft, ShieldAlert, Wrench } from "lucide-react";
import * as React from "react";
import AssistantMarkdown from "../AssistantMarkdown.tsx";
import { AgentAvatar } from "./AgentAvatar.tsx";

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
  endTurn?: boolean;
  createdAt?: string;
  nonce?: string;
  durationMs?: number;
};

type ChatMessageProps = {
  item: ChatMessageData;
  index: number;
  botName: string;
  /** True while this reply is still being written for the active run. */
  streaming?: boolean;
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

function formatMessageTime(iso?: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function ChatMessageView({
  item,
  index,
  botName,
  streaming = false,
  onDecide,
  onError,
}: ChatMessageProps) {
  const [expanded, setExpanded] = React.useState(false);
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const [clamped, setClamped] = React.useState(false);

  React.useLayoutEffect(() => {
    if (item.role !== "user" || expanded) {
      setClamped(false);
      return;
    }
    const node = contentRef.current;
    if (!node) return;
    const lineHeight = Number.parseFloat(getComputedStyle(node).lineHeight) || 20;
    setClamped(node.scrollHeight > lineHeight * 8 + 4);
  }, [item.content, item.role, expanded]);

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
            {awaitingApproval ? <span className="tool-approval-badge">Needs you</span> : null}
          </summary>
          {awaitingApproval && (
            <p className="tool-approval-note">
              This agent is paused until you allow or deny the action.
            </p>
          )}
          <pre className="tool-payload">{item.content}</pre>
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
  const timeLabel = formatMessageTime(item.createdAt);
  return (
    <article
      className={`message ${item.role}${streaming ? " is-streaming" : ""}`}
      style={{ "--stagger": index } as React.CSSProperties}
    >
      <div className="message-bubble">
        <div className="message-label">
          <AgentAvatar kind={assistant ? "agent" : "user"} name={botName} size="sm" />
          <span>{assistant ? botName : "You"}</span>
          {assistant && <CopyButton text={item.content} />}
        </div>
        <div
          ref={contentRef}
          className={`message-content${assistant ? " markdown-content" : ""}${
            !assistant && clamped && !expanded ? " is-clamped" : ""
          }`}
        >
          {assistant ? (
            <AssistantMarkdown content={item.content} onError={onError} />
          ) : (
            item.content
          )}
        </div>
        {!assistant && clamped && !expanded ? (
          <button type="button" className="message-show-more" onClick={() => setExpanded(true)}>
            Show more
          </button>
        ) : null}
        {timeLabel ? <time className="message-time">{timeLabel}</time> : null}
        {assistant && (
          <div className="message-actions">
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
          </div>
        )}
      </div>
    </article>
  );
}

export const ChatMessage = React.memo(ChatMessageView);
