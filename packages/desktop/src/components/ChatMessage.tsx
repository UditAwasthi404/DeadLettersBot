import { AgentAvatar } from "./AgentAvatar.tsx";
import { Button } from "@radix-ui/themes";
import { Check, Copy, CornerUpLeft, ListChecks, RefreshCw, ShieldAlert, Wrench } from "../design/icons/index.ts";
import * as React from "react";
import { flushSync } from "react-dom";
import AssistantMarkdown from "../AssistantMarkdown.tsx";
import {
  linkCitations,
  readReaction,
  toggleReaction,
  writeReaction,
  type MessageSource,
  type Reaction,
} from "../message-actions.ts";
import { motionEnabled, useHeightTween } from "../design/motion.ts";
import { messageLinks, openInBrowser, webUrl } from "../links.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { LinkActions, LinkedText } from "./ExternalLink.tsx";

export type ChatFileData = {
  name: string;
  path: string;
  sizeBytes: number;
  mimeType: string;
  attachmentId: string;
};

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
  /** Downloadable workspace file promoted from WriteFile/AppendFile. */
  file?: ChatFileData;
};

type ChatMessageProps = {
  item: ChatMessageData;
  index: number;
  botName: string;
  /** First assistant message in a run of replies. */
  mood?: import("../pet/types.ts").PetMood;
  heading?: boolean;
  streaming?: boolean;
  onEdit?: (item: ChatMessageData) => void;
  onRetry?: () => void;
  onRoutine?: () => void;
  sources?: readonly MessageSource[];
  canOpenSteps?: boolean;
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

const messageTimeFormat = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
});

function formatMessageTime(iso?: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return messageTimeFormat.format(date);
}

const COLLAPSE_LINES = 12;

function ChatMessageView({
  item,
  index,
  botName,
  mood,
  heading = false,
  streaming = false,
  onEdit,
  onRetry,
  onRoutine,
  sources,
  canOpenSteps = false,
  onDecide,
  onError,
}: ChatMessageProps) {
  const [expanded, setExpanded] = React.useState(false);
  const [reaction, setReaction] = React.useState<Reaction | null>(() => readReaction(item.id));
  const [activeSource, setActiveSource] = React.useState<number | null>(null);

  function chooseReaction(next: Reaction) {
    const value = toggleReaction(reaction, next);
    setReaction(value);
    writeReaction(item.id, value);
  }
  const links = React.useMemo(() => {
    if (item.role === "tool") return [];
    const sourced = new Set((sources ?? []).map((source) => webUrl(source.url)));
    return messageLinks(item.content ?? "").filter((url) => !sourced.has(url));
  }, [item.content, item.role, sources]);
  const { ref: contentRef, capture: captureHeight } = useHeightTween(expanded);
  const [clamped, setClamped] = React.useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: remeasure when the text changes.
  React.useLayoutEffect(() => {
    if (item.role !== "user") {
      setClamped(false);
      return;
    }
    const node = contentRef.current;
    if (!node || expanded) return;
    const measure = () => {
      const lineHeight = Number.parseFloat(getComputedStyle(node).lineHeight) || 20;
      return node.scrollHeight > lineHeight * COLLAPSE_LINES + 4;
    };
    if (!motionEnabled() || typeof ResizeObserver === "undefined") {
      setClamped(measure());
      return;
    }
    // Measure once layout is ready, still before the frame is painted.
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      const next = measure();
      flushSync(() => setClamped(next));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [item.content, item.role, expanded]);

  function toggleExpanded(next: boolean) {
    captureHeight();
    setExpanded(next);
  }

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
          <pre className="tool-payload">
            <LinkedText text={item.content} onError={onError} />
          </pre>
          {item.approval && (
            <ApprovalCard
              action={item.content}
              description="This agent is paused until you allow or deny the action."
              permissionLevel={item.approval.permissionLevel}
              onAllow={() => onDecide(item, "allow_once")}
              onDeny={() => onDecide(item, "deny")}
            />
          )}
        </details>
      </article>
    );
  }

  const assistant = item.role === "assistant";
  const timeLabel = formatMessageTime(item.createdAt);
  return (
    <article
      data-message-id={item.id}
      className={`message ${item.role}${heading ? " is-heading" : ""}${streaming ? " is-streaming" : ""}`}
      style={{ "--stagger": index } as React.CSSProperties}
    >
      {assistant && heading ? (
        <div className="message-label">
          <AgentAvatar name={botName} size="sm" mood={mood} />
          <span>{botName}</span>
        </div>
      ) : null}
      <div className="message-bubble">
        {assistant && sources && sources.length > 0 ? (
          <div className="message-sources">
            {sources.map((source, sourceIndex) => (
                <button
                  key={source.url}
                  type="button"
                  className={`source-chip${activeSource === sourceIndex + 1 ? " is-active" : ""}`}
                  title={source.title}
                  aria-label={`Source ${sourceIndex + 1}: ${source.title || source.host}`}
                  onMouseEnter={() => setActiveSource(sourceIndex + 1)}
                  onMouseLeave={() => setActiveSource(null)}
                  onFocus={() => setActiveSource(sourceIndex + 1)}
                  onBlur={() => setActiveSource(null)}
                  onClick={() => openSource(source.url, onError)}
                >
                <span>{sourceIndex + 1}</span>
                {source.host}
              </button>
            ))}
          </div>
        ) : null}
        <div
          ref={contentRef}
          className={`message-content${assistant ? " markdown-content" : ""}${
            !assistant && clamped && !expanded ? " is-clamped" : ""
          }`}
        >
          {assistant ? (
            <AssistantMarkdown
              content={linkCitations(item.content, sources?.length ?? 0)}
              onError={onError}
              activeSource={activeSource}
              onSourceHover={setActiveSource}
              onOpenSource={(index) => {
                const source = sources?.[index - 1];
                if (source) openSource(source.url, onError);
              }}
            />
          ) : (
            <LinkedText text={item.content} onError={onError} />
          )}
        </div>
        {!assistant && clamped && !expanded ? (
          <button
            type="button"
            className="message-show-more"
            aria-expanded={false}
            onClick={() => toggleExpanded(true)}
          >
            Show more
          </button>
        ) : null}
        {!assistant && expanded ? (
          <button
            type="button"
            className="message-show-more"
            aria-expanded={true}
            onClick={() => toggleExpanded(false)}
          >
            Show less
          </button>
        ) : null}
        {streaming ? null : <LinkActions links={links} onError={onError} />}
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
            {!assistant && onEdit ? (
              <button
                type="button"
                className="message-edit"
                aria-label="Edit and resend"
                title="Edit and resend"
                onClick={() => onEdit(item)}
              >
                Edit
              </button>
            ) : null}
            <CopyButton text={item.content} compact />
            {onRetry ? (
              <button type="button" className="message-action" aria-label="Retry" title="Retry" onClick={onRetry}>
                <RefreshCw size={14} aria-hidden="true" />
              </button>
            ) : null}
            {assistant && canOpenSteps ? (
              <button
                type="button"
                className="message-action"
                aria-label="Open steps"
                title="Open steps"
                onClick={(event) => openNearbySteps(event.currentTarget)}
              >
                Steps
              </button>
            ) : null}
            {onRoutine ? (
              <button type="button" className="message-action" aria-label="Turn into routine" title="Turn into routine" onClick={onRoutine}>
                <ListChecks size={14} aria-hidden="true" />
              </button>
            ) : null}
            {assistant ? (
              <>
                <button
                  type="button"
                  className={`message-action${reaction === "up" ? " is-on" : ""}`}
                  aria-pressed={reaction === "up"}
                  aria-label="Helpful"
                  title="Helpful"
                  onClick={() => chooseReaction("up")}
                >
                  Helpful
                </button>
                <button
                  type="button"
                  className={`message-action${reaction === "down" ? " is-on" : ""}`}
                  aria-pressed={reaction === "down"}
                  aria-label="Not helpful"
                  title="Not helpful"
                  onClick={() => chooseReaction("down")}
                >
                  Not helpful
                </button>
              </>
            ) : null}
          </div>
      </div>
      {timeLabel ? <time className="message-time">{timeLabel}</time> : null}
    </article>
  );
}

export const ChatMessage = React.memo(ChatMessageView);

function openSource(url: string, onError: (error: unknown) => void) {
  if (!webUrl(url)) return;
  openInBrowser(url).catch(onError);
}

function openNearbySteps(anchor: HTMLElement) {
  const article = anchor.closest("article");
  let node = article?.previousElementSibling ?? null;
  while (node) {
    if (node.classList.contains("activity-row")) {
      const button = node.querySelector<HTMLButtonElement>(".activity-summary");
      if (button?.getAttribute("aria-expanded") === "false") button.click();
      node.scrollIntoView({ block: "nearest", behavior: motionEnabled() ? "smooth" : "auto" });
      return;
    }
    if (node.classList.contains("user")) return;
    node = node.previousElementSibling;
  }
}
