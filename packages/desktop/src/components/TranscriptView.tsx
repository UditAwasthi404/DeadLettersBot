import { type RefObject, useLayoutEffect, useMemo, useRef, useState } from "react";
import { groupTranscript, windowRange } from "../chat-transcript.ts";
import { ActivityGroup, useActivityExit } from "./ActivityGroup.tsx";
import { ChatMessage, type ChatMessageData } from "./ChatMessage.tsx";
import { FileCard } from "./FileCard.tsx";
import { LiveActivity } from "./LiveActivity.tsx";

/** Only window very long transcripts; under this, render every row. */
const VIRTUALIZE_AFTER = 200;
const ROW_HEIGHT = 72;

type TranscriptViewProps = {
  items: readonly ChatMessageData[];
  scrollRef: RefObject<HTMLDivElement | null>;
  stickToBottom: boolean;
  botName: string;
  botId: string;
  baseUrl: string;
  token: string;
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
  botId,
  baseUrl,
  token,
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
  const hasLiveRow = rows.some((row) => row.kind === "activity" && row.status === "live");
  const showFallbackLive = Boolean(activeRunId) && !hasLiveRow;
  const liveVisible = hasLiveRow || showFallbackLive;
  const liveExiting = useActivityExit(liveVisible);
  const [goneLive, setGoneLive] = useState(false);
  const prevLive = useRef(liveVisible);

  useLayoutEffect(() => {
    if (liveVisible) {
      setGoneLive(false);
      prevLive.current = true;
      return;
    }
    if (prevLive.current && !liveVisible) {
      const timer = window.setTimeout(() => setGoneLive(true), 180);
      prevLive.current = false;
      return () => window.clearTimeout(timer);
    }
    prevLive.current = false;
  }, [liveVisible]);

  const range =
    rows.length >= VIRTUALIZE_AFTER && stickToBottom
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
  const visible = rows.slice(start, Math.min(end, rows.length));

  return (
    <>
      {range && range.paddingTop > 0 && (
        <div className="transcript-spacer" style={{ height: range.paddingTop }} />
      )}
      {visible.map((row, index) => {
        if (row.kind === "activity") {
          if (row.status === "live") {
            if (goneLive && !liveVisible) return null;
            return (
              <LiveActivity
                key={row.id}
                label={workingLabel || row.label || "Thinking…"}
                stepCount={row.stepCount}
                exiting={liveExiting || (!liveVisible && !goneLive)}
              />
            );
          }
          const duration =
            row.durationMs ??
            row.steps.find((step) => typeof step.durationMs === "number")?.durationMs;
          return (
            <ActivityGroup
              key={row.id}
              steps={row.steps}
              status={row.status}
              durationMs={duration}
            />
          );
        }
        if (row.kind === "file" && row.item.file) {
          return (
            <FileCard
              key={row.item.id}
              file={row.item.file}
              baseUrl={baseUrl}
              token={token}
              botId={botId}
              onError={onError}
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
      {showFallbackLive && !goneLive ? (
        <LiveActivity
          label={workingLabel || "Thinking…"}
          stepCount={0}
          exiting={liveExiting || (!liveVisible && !goneLive)}
        />
      ) : null}
      {range && range.paddingBottom > 0 && (
        <div className="transcript-spacer" style={{ height: range.paddingBottom }} />
      )}
    </>
  );
}
