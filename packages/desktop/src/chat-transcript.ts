export type TranscriptFile = {
  name: string;
  path: string;
  sizeBytes: number;
  mimeType: string;
  attachmentId: string;
};

export type TranscriptItem = {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  toolName?: string;
  approval?: { actionId: string; permissionLevel: number };
  /** Base64 JPEG from the computer action, already size-capped by the runner. */
  thumbnail?: string;
  /** How this step looked at the screen. */
  modality?: "text" | "screenshot";
  runId?: string;
  /** SendToUser endTurn: false = mid-turn narration; true = final reply bubble. */
  endTurn?: boolean;
  createdAt?: string;
  nonce?: string;
  /** Persisted turn duration for finished activity summaries. */
  durationMs?: number;
  /** Downloadable file artifact from WriteFile/AppendFile. */
  file?: TranscriptFile;
};

export type ActivityStatus = "live" | "done" | "stopped";

export type TranscriptRow<T extends TranscriptItem = TranscriptItem> =
  | { kind: "message"; item: T }
  | { kind: "approval"; item: T }
  | { kind: "file"; item: T }
  | {
      kind: "activity";
      id: string;
      turnId: string;
      steps: T[];
      status: ActivityStatus;
      /** Friendly live / latest label. */
      label: string;
      stepCount: number;
      durationMs?: number;
    };

export type WindowRange = {
  start: number;
  end: number;
  paddingTop: number;
  paddingBottom: number;
};

export function deduplicateTranscriptItems<T extends { id: string; role: string }>(
  items: readonly T[],
): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.id}:${item.role}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export type GroupTranscriptOptions = {
  /** When set, the open turn for this run stays live (no final bubble yet). */
  activeRunId?: string;
  /** Override live label (from agentActivity / Thinking…). */
  liveLabel?: string;
  /** Wall time for the active or just-finished turn. */
  durationMs?: number;
  /** Mark the open/last turn as stopped instead of done. */
  stopped?: boolean;
};

const NARRATION_MAX = 220;

/** Domain only — never a full URL or path. */
export function friendlyHost(url: string): string {
  try {
    const host = new URL(url).host.replace(/^www\./, "");
    return host || "a page";
  } catch {
    const bare = url
      .replace(/^https?:\/\//i, "")
      .split(/[/?#]/)[0]
      ?.replace(/^www\./, "");
    return bare && bare.length <= 48 ? bare : "a page";
  }
}

function isShortNarration(content: string): boolean {
  const text = content.trim();
  if (!text || text.length > NARRATION_MAX) return false;
  if (text.split(/\n/).length > 3) return false;
  return true;
}

/**
 * Group by agent TURN: tools + short mid-turn narration fold into one activity.
 * Approvals stay their own cards; they do not start a new activity group
 * (all tools on both sides share one turn activity).
 * Only the final assistant reply renders as a normal message bubble.
 */
export function groupTranscript<T extends TranscriptItem>(
  items: readonly T[],
  options: GroupTranscriptOptions = {},
): TranscriptRow<T>[] {
  const rows: TranscriptRow<T>[] = [];
  let turnId = "";
  let steps: T[] = [];
  let approvals: T[] = [];
  let turnStart = -1;

  const stepCountOf = (list: readonly T[]) =>
    list.filter((step) => step.role === "tool" && !step.approval).length || list.length;

  const files: T[] = [];

  const flushTurn = (finalMessage: T | null, live: boolean) => {
    if (!turnId && steps.length === 0 && approvals.length === 0 && files.length === 0) {
      if (finalMessage) rows.push({ kind: "message", item: finalMessage });
      return;
    }
    const id = turnId || steps[0]?.id || approvals[0]?.id || files[0]?.id || finalMessage?.id || "turn";
    if (steps.length > 0 || live) {
      const status: ActivityStatus = live ? "live" : options.stopped ? "stopped" : "done";
      const label = live
        ? options.liveLabel?.trim() || activityHeadline(steps) || "Thinking…"
        : activitySummaryLabel(steps, status, options.durationMs);
      rows.push({
        kind: "activity",
        id: `activity-${id}`,
        turnId: id,
        steps: steps.slice(),
        status,
        label,
        stepCount: stepCountOf(steps),
      });
    }
    for (const item of approvals) rows.push({ kind: "approval", item });
    for (const item of files) rows.push({ kind: "file", item });
    if (finalMessage) rows.push({ kind: "message", item: finalMessage });
    steps = [];
    approvals = [];
    files.length = 0;
    turnId = "";
    turnStart = -1;
  };

  const ensureTurn = (item: T, index: number) => {
    if (!turnId) {
      turnId = item.runId || item.id;
      turnStart = index;
    }
  };

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    if (item.role === "user") {
      flushTurn(null, false);
      rows.push({ kind: "message", item });
      continue;
    }

    if (item.role === "tool" && item.approval) {
      ensureTurn(item, index);
      approvals.push(item);
      continue;
    }

    if (item.role === "tool" && item.file) {
      ensureTurn(item, index);
      files.push(item);
      continue;
    }

    if (item.role === "tool") {
      ensureTurn(item, index);
      steps.push(item);
      continue;
    }

    // Assistant: fold only explicit mid-turn narration (endTurn=false) or short
    // text that still has tools after it. Never fold just because activeRunId is set.
    let toolsAfter = false;
    for (let cursor = index + 1; cursor < items.length; cursor += 1) {
      const row = items[cursor];
      if (!row || row.role === "user") break;
      if (row.role === "tool" && !row.approval) {
        toolsAfter = true;
        break;
      }
    }
    const isFinal =
      item.endTurn === true ||
      (item.endTurn !== false &&
        !toolsAfter &&
        (looksLikeFinalAnswer(item.content) || !isShortNarration(item.content)));
    const foldNarration =
      item.endTurn === false ||
      (!isFinal &&
        isShortNarration(item.content) &&
        !looksLikeFinalAnswer(item.content) &&
        toolsAfter);

    if (foldNarration) {
      ensureTurn(item, index);
      steps.push(item);
      continue;
    }

    flushTurn(item, false);
  }

  if (steps.length || approvals.length || files.length || options.activeRunId) {
    if (!turnId && options.activeRunId) turnId = options.activeRunId;
    flushTurn(null, Boolean(options.activeRunId));
  }

  // Duration applies only to the latest finished activity (the turn that just settled).
  if (typeof options.durationMs === "number") {
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const row = rows[i];
      if (row?.kind === "activity" && row.status !== "live") {
        rows[i] = {
          ...row,
          durationMs: options.durationMs,
          label: activitySummaryLabel(row.steps, row.status, options.durationMs),
        };
        break;
      }
    }
  }

  void turnStart;
  return rows;
}

function looksLikeFinalAnswer(content: string): boolean {
  const text = content.trim();
  if (text.length > NARRATION_MAX) return true;
  if (text.split(/\n\n/).length >= 2 && text.length > 120) return true;
  return false;
}

export function activityLabel(toolName: string | undefined, params: unknown): string {
  const args =
    params && typeof params === "object"
      ? (params as {
          action?: unknown;
          query?: unknown;
          key?: unknown;
          url?: unknown;
          text?: unknown;
          ref?: unknown;
        })
      : {};
  const query = typeof args.query === "string" ? args.query.slice(0, 40) : "";
  const name = (toolName ?? "").replace(/ result$/, "");
  if (name === "Computer") {
    const action = typeof args.action === "string" ? args.action : "screenshot";
    if (action === "screenshot" || action === "look" || action === "find" || action === "snapshot")
      return query ? `Looking for “${query}”` : "Looking at the screen";
    if (action === "click" || action === "double_click")
      return query ? `Clicking “${query}”` : "Clicking";
    if (action === "right_click") return "Right-clicking";
    if (action === "type") return "Typing…";
    if (action === "key") return `Pressing ${typeof args.key === "string" ? args.key : "a key"}`;
    if (action === "scroll" || action === "scroll_until") return "Scrolling";
    if (action === "drag") return "Dragging";
    if (action === "move" || action === "hover") return "Moving the pointer";
    if (action === "navigate" || action === "new_tab")
      return typeof args.url === "string"
        ? `Opening ${friendlyHost(args.url)}…`
        : "Opening a page…";
    if (action === "plan") return "Planning…";
    if (action === "wait" || action === "wait_for") return "Waiting…";
    if (action === "dialog") return "Handling a dialog…";
    return "Using the computer…";
  }
  if (name === "HostComputer") {
    const action = typeof args.action === "string" ? args.action : "screenshot";
    if (action === "screenshot") return "Looking at your screen";
    if (action === "click" || action === "double_click") return "Clicking on your computer";
    if (action === "right_click") return "Right-clicking on your computer";
    if (action === "type") return "Typing on your computer";
    if (action === "key") return `Pressing ${typeof args.key === "string" ? args.key : "a key"}`;
    if (action === "scroll") return "Scrolling on your computer";
    if (action === "drag") return "Dragging on your computer";
    if (action === "move") return "Moving the pointer";
    if (action === "launch") return "Opening an app";
    if (action === "run") return "Running a command";
    if (action === "windows" || action === "focus") return "Switching windows";
    return "Controlling this PC";
  }
  if (name === "BrowserClick") return query ? `Clicking “${query}”` : "Clicking";
  if (name === "BrowserType") return "Typing…";
  if (name === "BrowserNavigate") {
    return typeof args.url === "string" ? `Opening ${friendlyHost(args.url)}…` : "Opening a page…";
  }
  if (name === "BrowserScreenshot") return "Looking at the screen";
  if (name === "BrowserScroll") return "Scrolling";
  if (name === "SearchWeb" || name === "WebSearch") {
    return query ? `Searching “${query}”` : "Searching the web…";
  }
  if (name === "FetchURL") {
    return typeof args.url === "string" ? `Reading ${friendlyHost(args.url)}…` : "Reading a page…";
  }
  if (name === "SecureHandoff") return "Waiting for your approval…";
  if (name === "RequestApproval" || name === "Approval required") return "Waiting for your approval…";
  if (name === "WriteFile" || name === "AppendFile") {
    const path =
      typeof (args as { path?: unknown }).path === "string"
        ? String((args as { path: string }).path)
        : "";
    const base = path.split("/").filter(Boolean).pop() || "file";
    return name === "AppendFile" ? `Appending ${base}` : `Writing ${base}`;
  }
  return name ? `Using ${name}…` : "Working…";
}

export function summarizeToolContent(toolName: string | undefined, content: string): string {
  const trimmed = content.trim();
  if (!toolName && trimmed) return firstLine(trimmed, 88);
  if (!trimmed) return activityLabel(toolName, {});
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (/ result$/.test(toolName ?? "")) return resultLine(parsed);
      return activityLabel(toolName, parsed);
    } catch {
      return firstLine(trimmed, 88);
    }
  }
  return firstLine(trimmed, 88);
}

export function activityHeadline(steps: readonly TranscriptItem[]): string {
  let latestAction = "";
  let latest = "";
  for (const step of steps) {
    if (step.role === "assistant") {
      latest = firstLine(step.content, 88);
      continue;
    }
    const line = summarizeToolContent(step.toolName, step.content);
    latest = line;
    if (!/ result$/.test(step.toolName ?? "")) latestAction = line;
  }
  return latestAction || latest || "Working…";
}

export function activitySummaryLabel(
  steps: readonly TranscriptItem[],
  status: ActivityStatus,
  durationMs?: number,
): string {
  const count =
    steps.filter((step) => step.role === "tool" && !step.approval).length || steps.length;
  const seconds =
    typeof durationMs === "number" && durationMs >= 0
      ? Math.max(1, Math.round(durationMs / 1000))
      : null;
  if (status === "stopped") {
    return seconds
      ? `Stopped after ${count} step${count === 1 ? "" : "s"} · ${seconds}s`
      : `Stopped after ${count} step${count === 1 ? "" : "s"}`;
  }
  if (seconds != null) {
    return `Worked for ${seconds}s · ${count} step${count === 1 ? "" : "s"}`;
  }
  return `${count} step${count === 1 ? "" : "s"}`;
}

/**
 * Debounce live labels: keep each label visible at least `minMs`, but always
 * converge to the latest value (skip intermediate labels when bursts arrive).
 */
export function nextDebouncedLabel(state: {
  shown: string;
  pending: string | null;
  shownAt: number;
  minMs?: number;
  now?: number;
}): { shown: string; pending: string | null; shownAt: number; waitMs: number } {
  const minMs = state.minMs ?? 600;
  const now = state.now ?? Date.now();
  const pending = state.pending;
  if (!pending || pending === state.shown) {
    return { shown: state.shown, pending: null, shownAt: state.shownAt, waitMs: 0 };
  }
  const elapsed = now - state.shownAt;
  if (!state.shown || elapsed >= minMs) {
    return { shown: pending, pending: null, shownAt: now, waitMs: 0 };
  }
  return {
    shown: state.shown,
    pending,
    shownAt: state.shownAt,
    waitMs: minMs - elapsed,
  };
}

export type LiveStepView = {
  id: string;
  label: string;
  state: "running" | "done" | "failed";
  durationMs?: number;
};

/** Pair tool starts with their results so the live row can show a timeline. */
export function liveSteps(
  steps: readonly TranscriptItem[],
  liveLabel?: string,
): LiveStepView[] {
  const rows: LiveStepView[] = [];
  for (const step of steps) {
    if (step.role !== "tool" || step.approval) continue;
    const name = step.toolName ?? "";
    if (/ result$/.test(name)) {
      const detail = summarizeToolContent(name, step.content);
      const failed = stepFailed(step.content, detail);
      const open = [...rows].reverse().find((row) => row.state === "running");
      if (open) {
        open.state = failed ? "failed" : "done";
        if (failed && detail) open.label = detail;
        if (typeof step.durationMs === "number") open.durationMs = step.durationMs;
      }
      continue;
    }
    for (const row of rows) {
      if (row.state === "running") row.state = "done";
    }
    rows.push({
      id: step.id,
      label: summarizeToolContent(name, step.content),
      state: "running",
    });
  }
  const current = liveLabel?.trim();
  if (rows.length === 0) {
    return [{ id: "thinking", label: current || "Thinking…", state: "running" }];
  }
  if (rows.every((row) => row.state !== "running") && current) {
    rows.push({ id: "next", label: current, state: "running" });
  }
  return rows;
}

function stepFailed(content: string, detail: string): boolean {
  if (/did not finish|timed out|blocked|search first|same action/i.test(detail)) return true;
  return /"isError"\s*:\s*true|"error"\s*:/i.test(content);
}

function resultLine(value: unknown): string {
  if (!value || typeof value !== "object") return "Checking it worked…";
  const row = value as {
    ok?: unknown;
    verified?: unknown;
    message?: unknown;
    error?: unknown;
    name?: unknown;
    path?: unknown;
    attachmentId?: unknown;
  };
  if (typeof row.error === "string" && row.error.trim()) return firstLine(row.error, 120);
  if (typeof row.message === "string" && row.message.trim()) return firstLine(row.message, 88);
  if (typeof row.attachmentId === "string" && row.attachmentId) {
    const fileName =
      typeof row.name === "string" && row.name.trim()
        ? row.name.trim()
        : typeof row.path === "string"
          ? row.path.split("/").filter(Boolean).pop() || "file"
          : "file";
    return `Wrote ${fileName}`;
  }
  if (row.verified === false) return "Checking it worked…";
  if (row.verified === true) return "Checking it worked…";
  if (row.ok === false) return "Did not finish";
  if (row.ok === true) return "Checking it worked…";
  return "Checking it worked…";
}

/** Which rows to paint. Stick-to-bottom keeps the latest rows and a short overscan. */
export function windowRange(
  count: number,
  scrollTop: number,
  viewportHeight: number,
  itemHeight: number,
  overscan = 8,
  stickToBottom = false,
): WindowRange {
  const height = Math.max(1, itemHeight);
  if (count <= 0) return { start: 0, end: 0, paddingTop: 0, paddingBottom: 0 };
  const visible = Math.max(1, Math.ceil(viewportHeight / height));
  const start = stickToBottom
    ? Math.max(0, count - visible - overscan)
    : Math.max(0, Math.floor(Math.max(0, scrollTop) / height) - overscan);
  const end = stickToBottom ? count : Math.min(count, start + visible + overscan * 2);
  return {
    start,
    end,
    paddingTop: start * height,
    paddingBottom: Math.max(0, (count - end) * height),
  };
}

function firstLine(value: string, max: number): string {
  const line = value.split(/\r?\n/, 1)[0] ?? value;
  return line.length > max ? `${line.slice(0, max)}…` : line;
}
