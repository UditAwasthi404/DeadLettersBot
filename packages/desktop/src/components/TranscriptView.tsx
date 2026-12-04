import { type RefObject, useLayoutEffect, useMemo, useRef } from "react";
import { type TranscriptItem, groupTranscript, windowRange } from "../chat-transcript.ts";
import { ActivityGroup } from "./ActivityGroup.tsx";
import { ChatMessage, type ChatMessageData } from "./ChatMessage.tsx";

const ROW_HEIGHT = 72;
const WINDOW_AFTER = 48;

type TranscriptViewProps = {
  items: readonly ChatMessageData[];
  scrollRef: RefObject<HTMLDivElement | null>;
  stickToBottom: boolean;
  botName: string;
  workingLabel?: string;
  onDecide: (item: ChatMessageData, decision: "allow_once" | "always_allow" | "deny") => void;
  onError: (error: unknown) => void;
};

export function TranscriptView({
  items,
  scrollRef,
  stickToBottom,
  botName,
  workingLabel,
  onDecide,
  onError,
}: TranscriptViewProps) {
  const rows = useMemo(() => groupTranscript(items), [items]);
  const paddingRef = useRef(0);
  const range =
    rows.length >= WINDOW_AFTER && stickToBottom
      ? windowRange(rows.length, 0, 720, ROW_HEIGHT, 6, true)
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
  const visible = rows.slice(start, end);
  return (
    <>
      {range && range.paddingTop > 0 && (
        <div className="transcript-spacer" style={{ height: range.paddingTop }} />
      )}
      {visible.map((row, index) => {
        if (row.kind === "activity") {
          return <ActivityGroup key={row.id} steps={row.steps} />;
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
      {workingLabel && (
        <output className="working-row">
          <span className="working-blobs" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <i className="working-dot" />
          {workingLabel}
        </output>
      )}
      {range && range.paddingBottom > 0 && (
        <div className="transcript-spacer" style={{ height: range.paddingBottom }} />
      )}
    </>
  );
}
