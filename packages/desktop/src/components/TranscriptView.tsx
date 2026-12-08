import { type RefObject, useLayoutEffect, useMemo, useRef } from "react";
import { groupTranscript, windowRange } from "../chat-transcript.ts";
import { ActivityGroup } from "./ActivityGroup.tsx";
import { ChatMessage, type ChatMessageData } from "./ChatMessage.tsx";
import { LiveActivity } from "./LiveActivity.tsx";

/** Approximate row height for virtualization (summary line is shorter than capsules). */
const ROW_HEIGHT = 56;
const WINDOW_AFTER = 48;

type TranscriptViewProps = {
  items: readonly ChatMessageData[];
  scrollRef: RefObject<HTMLDivElement | null>;
  stickToBottom: boolean;
  botName: string;
  /** Live progress label while the agent turn is running. */
  workingLabel?: string;
  /** Active run id — keeps the open turn in live mode. */
  activeRunId?: string;
  /** Optional duration for the finished turn summary. */
  turnDurationMs?: number;
  /** When the run was cancelled / errored. */
  turnStopped?: boolean;
  onDecide: (item: ChatMessageData, decision: "allow_once" | "always_allow" | "deny") => void;
  onError: (error: unknown) => void;
};

export function TranscriptView({
  items,
  scrollRef,
  stickToBottom,
  botName,
  workingLabel,
  activeRunId,
  turnDurationMs,
  turnStopped,
  onDecide,
  onError,
}: TranscriptViewProps) {
  const rows = useMemo(
    () =>
      groupTranscript(items, {
        activeRunId: activeRunId || undefined,
        liveLabel: workingLabel,
        durationMs: turnDurationMs,
        stopped: turnStopped,
      }),
    [items, activeRunId, workingLabel, turnDurationMs, turnStopped],
  );
  const paddingRef = useRef(0);
  const range =
    rows.length >= WINDOW_AFTER && stickToBottom
      ? windowRange(rows.length + (activeRunId ? 1 : 0), 0, 720, ROW_HEIGHT, 6, true)
      : null;

  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    if (!range && paddingRef.current) {
      node.scrollTop += paddingRef.current;
      paddingRef.current = 0;
      return;
    }
    paddingRef.current = range?.paddingTop ?? 0;
  }, [range, scrollRef]);

  const start = range?.start ?? 0;
  const end = range?.end ?? rows.length;
  const visible = rows.slice(start, Math.min(end, rows.length));
  const hasLiveRow = rows.some((row) => row.kind === "activity" && row.status === "live");

  return (
    <>
      {range && range.paddingTop > 0 && (
        <div className="transcript-spacer" style={{ height: range.paddingTop }} />
      )}
      {visible.map((row, index) => {
        if (row.kind === "activity") {
          if (row.status === "live") {
            return (
              <LiveActivity
                key={row.id}
                label={workingLabel || row.label || "Thinking…"}
                stepCount={row.stepCount}
              />
            );
          }
          return (
            <ActivityGroup
              key={row.id}
              steps={row.steps}
              status={row.status}
              durationMs={row.durationMs}
            />
          );
        }
        return (
          <ChatMessage
            key={row.item.id}
            item={row.item}
            index={start + index}
            botName={botName}
            onDecide={onDecide}
            onError={onError}
          />
        );
      })}
      {activeRunId && !hasLiveRow ? (
        <LiveActivity label={workingLabel || "Thinking…"} stepCount={0} />
      ) : null}
      {range && range.paddingBottom > 0 && (
        <div className="transcript-spacer" style={{ height: range.paddingBottom }} />
      )}
    </>
  );
}
