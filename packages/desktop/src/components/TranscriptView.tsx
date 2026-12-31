import { Fragment, type RefObject, useLayoutEffect, useMemo, useRef } from "react";
import { dayDividerLabel } from "../conversation-buckets.ts";
import {
  type MessageContext,
  type MessageSource,
  indexMessageContexts,
  sourcesFromToolMessages,
} from "../message-actions.ts";
import { groupTranscript, windowRange } from "../chat-transcript.ts";
import { gapHeld, motionEnabled, riseIn } from "../design/motion.ts";
import { ActivityGroup } from "./ActivityGroup.tsx";
import { ChatMessage, type ChatMessageData } from "./ChatMessage.tsx";
import { FileCard } from "./FileCard.tsx";
import { LiveActivity } from "./LiveActivity.tsx";

/** Only window very long transcripts; under this, render every row. */
const VIRTUALIZE_AFTER = 80;
const ROW_HEIGHT = 72;
const ROW_SELECTOR = ":scope > :is(.message, .file-card, .live-activity)";
const LIVE_KEY = "live";

type SeenRow = { key: string; twin: string; live: boolean };
type SeenRows = { botId: string; rows: SeenRow[]; keys: Set<string>; twins: Set<string> };

/** Same content under a new id, as when saved history replaces a live message. */
function twinOf(kind: string, item: ChatMessageData): string {
  if (item.nonce) return `nonce:${item.nonce}`;
  return `${kind}:${item.role}:${item.runId ?? ""}:${(item.content ?? "").trim().slice(0, 48)}`;
}

function animateRows(node: HTMLElement, before: SeenRows | null, now: SeenRows) {
  const elements = Array.from(node.querySelectorAll<HTMLElement>(ROW_SELECTOR));
  if (elements.length !== now.rows.length) return;
  const sameThread =
    before !== null &&
    before.botId === now.botId &&
    (before.rows.length === 0 ||
      now.rows.some((row) => !row.live && (before.keys.has(row.key) || before.twins.has(row.twin))));

  let lastKnown = -1;
  if (sameThread && before)
    now.rows.forEach((row, index) => {
      if (!row.live && (before.keys.has(row.key) || before.twins.has(row.twin))) lastKnown = index;
    });
  const fresh =
    sameThread && before
      ? now.rows
          .map((row, index) => ({ row, index }))
          .filter(
            ({ row, index }) =>
              !before.keys.has(row.key) &&
              !before.twins.has(row.twin) &&
              (row.live || index > lastKnown),
          )
      : [];

  // A whole conversation arriving at once enters as a group.
  if (!sameThread || (lastKnown < 0 && fresh.length > 3)) {
    // The scroller plays its own entrance when it has just mounted.
    if (node.getAnimations().some((animation) => animation.playState === "running")) return;
    const shown = elements.slice(-16);
    shown.forEach((element, index) => {
      const order = Math.max(0, index - (shown.length - 6));
      riseIn(element, { y: 10, duration: 340, delay: order * 28 });
    });
    return;
  }

  if (fresh.length > 4) return;
  fresh.forEach(({ row, index }, order) => {
    const element = elements[index];
    if (!element) return;
    const delay = order * 60 + (row.live ? 80 : 0);
    if (element.previousElementSibling?.classList.contains("day-divider"))
      riseIn(element.previousElementSibling, { y: 6, delay });
    riseIn(element, { y: 14, duration: 380, delay });
  });
}

type TranscriptViewProps = {
  items: readonly ChatMessageData[];
  scrollRef: RefObject<HTMLDivElement | null>;
  stickToBottom: boolean;
  botName: string;
  botId: string;
  baseUrl: string;
  token: string;
  mood?: import("../pet/types.ts").PetMood;
  workingLabel?: string;
  /** Active run id — keeps the open turn in live mode. */
  activeRunId?: string;
  /** Optional duration for the finished turn summary. */
  turnDurationMs?: number;
  /** When the run was cancelled / errored. */
  turnStopped?: boolean;
  onDecide: (item: ChatMessageData, decision: "allow_once" | "always_allow" | "deny") => void;
  onEdit?: (item: ChatMessageData) => void;
  onRetry?: (text: string) => void;
  onRoutine?: (text: string) => void;
  onOpenFile?: (file: NonNullable<ChatMessageData["file"]>) => void;
  onNotice?: (message: string) => void;
  onError: (error: unknown) => void;
};

type MessageActions = {
  tools: readonly ChatMessageData[];
  retryText: string;
  routineText: string;
  sources: readonly MessageSource[];
  onRetry?: () => void;
  onRoutine: () => void;
};

function sameItems(a: readonly ChatMessageData[], b: readonly ChatMessageData[]): boolean {
  return a === b || (a.length === b.length && a.every((item, i) => item === b[i]));
}

export function TranscriptView({
  items,
  scrollRef,
  stickToBottom,
  botName,
  botId,
  baseUrl,
  token,
  mood,
  workingLabel,
  activeRunId,
  turnDurationMs,
  turnStopped,
  onDecide,
  onEdit,
  onRetry,
  onRoutine,
  onOpenFile,
  onNotice,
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
  const contexts = useMemo(() => indexMessageContexts(items), [items]);
  const handlersRef = useRef({ onRetry, onRoutine });
  useLayoutEffect(() => {
    handlersRef.current = { onRetry, onRoutine };
  }, [onRetry, onRoutine]);
  const actionsRef = useRef(new Map<string, MessageActions>());
  const nextActions = new Map<string, MessageActions>();

  // Reuse per-message props so streaming one reply leaves the other messages memoized.
  const actionsFor = (item: ChatMessageData): MessageActions => {
    const key = `${item.id}:${item.role}`;
    const context: MessageContext<ChatMessageData> = contexts.get(item.id) ?? {
      tools: [],
      retryText: "",
    };
    const { tools, retryText } = context;
    const routineText = retryText || item.content;
    const prev = actionsRef.current.get(key);
    const sameTools = prev !== undefined && sameItems(prev.tools, tools);
    const actions: MessageActions =
      prev && sameTools && prev.retryText === retryText && prev.routineText === routineText
        ? prev
        : {
            tools,
            retryText,
            routineText,
            sources: prev && sameTools ? prev.sources : sourcesFromToolMessages(tools),
            onRetry: retryText
              ? prev?.retryText === retryText
                ? prev.onRetry
                : () => handlersRef.current.onRetry?.(retryText)
              : undefined,
            onRoutine:
              prev?.routineText === routineText
                ? prev.onRoutine
                : () => handlersRef.current.onRoutine?.(routineText),
          };
    nextActions.set(key, actions);
    return actions;
  };
  useLayoutEffect(() => {
    actionsRef.current = nextActions;
  });

  const paddingRef = useRef(0);
  const hasLiveRow = rows.some((row) => row.kind === "activity" && row.status === "live");
  const showFallbackLive = Boolean(activeRunId) && !hasLiveRow;
  const seenRows = useRef<SeenRows | null>(null);

  const range =
    rows.length >= VIRTUALIZE_AFTER && stickToBottom
      ? windowRange(rows.length, 0, 720, ROW_HEIGHT, 6, true)
      : null;

  // Read the distance from the latest message before the full transcript replaces the window.
  const fromBottom = useRef(0);
  const scroller = scrollRef.current;
  if (Boolean(range) !== Boolean(paddingRef.current) && scroller)
    fromBottom.current = scroller.scrollHeight - scroller.scrollTop;

  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    if (!range && paddingRef.current) {
      node.scrollTop = node.scrollHeight - fromBottom.current;
      paddingRef.current = 0;
      return;
    }
    if (range && !paddingRef.current) {
      // Keep the same distance from the end so a glide to the latest message can continue.
      const away = fromBottom.current - node.clientHeight;
      node.scrollTop =
        away > 2 && gapHeld()
          ? node.scrollHeight - node.clientHeight - Math.min(away, node.clientHeight * 1.5)
          : node.scrollHeight;
    }
    paddingRef.current = range?.paddingTop ?? 0;
  }, [range, scrollRef]);

  const start = range?.start ?? 0;
  const end = range?.end ?? rows.length;
  const latestHeading = useMemo(() => {
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      if (row?.kind !== "message") continue;
      if (row.item.role === "user") break;
      if (row.item.role !== "assistant") continue;
      if (activeRunId && row.item.runId !== activeRunId) break;
      const previous = rows[i - 1];
      if (previous?.kind !== "message" || previous.item.role !== "assistant") return i;
    }
    return -1;
  }, [rows, activeRunId]);
  const visible = rows.slice(start, Math.min(end, rows.length));
  const usedKeys = new Set<string>();
  const shownRows: SeenRow[] = [];

  if (showFallbackLive) shownRows.push({ key: LIVE_KEY, twin: LIVE_KEY, live: true });

  // biome-ignore lint/correctness/useExhaustiveDependencies: shownRows follows these inputs.
  useLayoutEffect(() => {
    const node = scrollRef.current;
    const now: SeenRows = {
      botId,
      rows: shownRows,
      keys: new Set(shownRows.map((row) => row.key)),
      twins: new Set(shownRows.map((row) => row.twin)),
    };
    const before = seenRows.current;
    seenRows.current = now;
    if (!node || !shownRows.length || !motionEnabled()) return;
    if (before && before.botId === botId && shownRows.every((row) => before.keys.has(row.key)))
      return;
    animateRows(node, before, now);
  }, [rows, botId, start, showFallbackLive, scrollRef]);

  return (
    <>
      {range && range.paddingTop > 0 && (
        <div className="transcript-spacer" style={{ height: range.paddingTop }} />
      )}
      {visible.map((row, index) => {
        // Stable keys keep rows mounted when older history is added above them.
        const baseKey =
          row.kind === "activity"
            ? row.status === "live"
              ? LIVE_KEY
              : row.id
            : `${row.kind}:${row.item.id}:${row.item.role}`;
        const rowKey = usedKeys.has(baseKey) ? `${baseKey}:${start + index}` : baseKey;
        usedKeys.add(rowKey);
        const live = row.kind === "activity" && row.status === "live";
        shownRows.push({
          key: rowKey,
          twin:
            row.kind === "activity"
              ? live
                ? LIVE_KEY
                : `activity:${row.turnId}`
              : twinOf(row.kind, row.item),
          live,
        });
        const stamp =
          row.kind === "message"
            ? row.item.createdAt
            : row.kind === "activity"
              ? row.steps.find((step) => step.createdAt)?.createdAt
              : row.item.createdAt;
        const day = dayDividerLabel(stamp);
        const previousStamp = (() => {
          const previous = visible[index - 1];
          if (!previous) return undefined;
          if (previous.kind === "message") return previous.item.createdAt;
          if (previous.kind === "activity")
            return previous.steps.find((step) => step.createdAt)?.createdAt;
          return previous.item.createdAt;
        })();
        const showDay = Boolean(day) && day !== dayDividerLabel(previousStamp);
        const previous = visible[index - 1];
        const heading =
          row.kind === "message" &&
          row.item.role === "assistant" &&
          !(previous?.kind === "message" && previous.item.role === "assistant");
        const divider = showDay ? (
          <div className="day-divider" key={`${rowKey}-day`}>
            {day}
          </div>
        ) : null;
        if (row.kind === "activity") {
          if (row.status === "live") {
            return (
              <Fragment key={rowKey}>
              {divider}
              <LiveActivity
                label={workingLabel || row.label || "Thinking…"}
                stepCount={row.stepCount}
                steps={row.steps}
              />
              </Fragment>
            );
          }
          const duration =
            row.durationMs ??
            row.steps.find((step) => typeof step.durationMs === "number")?.durationMs;
          return (
            <Fragment key={rowKey}>
              {divider}
              <ActivityGroup
                steps={row.steps}
                status={row.status}
                durationMs={duration}
              />
            </Fragment>
          );
        }
        if (row.kind === "file" && row.item.file) {
          return (
            <Fragment key={rowKey}>
            {divider}
            <FileCard
              file={row.item.file}
              baseUrl={baseUrl}
              token={token}
              botId={botId}
              onOpen={onOpenFile}
              onNotice={onNotice}
              onError={onError}
            />
            </Fragment>
          );
        }
        const streaming =
          Boolean(activeRunId) &&
          row.item.role === "assistant" &&
          row.item.runId === activeRunId &&
          row.item.endTurn !== true;
        const actions = actionsFor(row.item);
        return (
          <Fragment key={rowKey}>
            {divider}
            <ChatMessage
              item={row.item}
              index={start + index}
              botName={botName}
              mood={start + index === latestHeading ? mood : undefined}
              heading={heading}
              streaming={streaming}
              sources={actions.sources}
              canOpenSteps={actions.tools.length > 0}
              onEdit={onEdit}
              onRetry={actions.onRetry}
              onRoutine={actions.onRoutine}
              onDecide={onDecide}
              onError={onError}
            />
          </Fragment>
        );
      })}
      {showFallbackLive ? (
        <LiveActivity key={LIVE_KEY} label={workingLabel || "Thinking…"} stepCount={0} />
      ) : null}
      {range && range.paddingBottom > 0 && (
        <div className="transcript-spacer" style={{ height: range.paddingBottom }} />
      )}
    </>
  );
}
