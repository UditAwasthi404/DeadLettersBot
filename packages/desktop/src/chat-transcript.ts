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
};

export type TranscriptRow<T extends TranscriptItem = TranscriptItem> =
  | { kind: "message"; item: T }
  | { kind: "approval"; item: T }
  | { kind: "activity"; id: string; steps: T[] };

export type WindowRange = {
  start: number;
  end: number;
  paddingTop: number;
  paddingBottom: number;
};

/** Collapse consecutive tool traffic into one activity row. Approvals stay separate. */
export function groupTranscript<T extends TranscriptItem>(items: readonly T[]): TranscriptRow<T>[] {
  const rows: TranscriptRow<T>[] = [];
  let steps: T[] = [];
  const flush = () => {
    const first = steps[0];
    if (!first) return;
    rows.push({ kind: "activity", id: first.id, steps });
    steps = [];
  };
  for (const item of items) {
    if (item.role === "tool" && !item.approval) {
      steps.push(item);
      continue;
    }
    flush();
    if (item.role === "tool") rows.push({ kind: "approval", item });
    else rows.push({ kind: "message", item });
  }
  flush();
  return rows;
}

export function activityLabel(toolName: string | undefined, params: unknown): string {
  const args =
    params && typeof params === "object"
      ? (params as { action?: unknown; query?: unknown; key?: unknown; url?: unknown })
      : {};
  const query = typeof args.query === "string" ? args.query.slice(0, 48) : "";
  const name = (toolName ?? "").replace(/ result$/, "");
  if (name === "Computer") {
    const action = typeof args.action === "string" ? args.action : "screenshot";
    if (action === "screenshot" || action === "find")
      return query ? `Looking for “${query}”` : "Looking at the screen";
    if (action === "click" || action === "double_click")
      return query ? `Clicking “${query}”` : "Clicking";
    if (action === "right_click") return "Right-clicking";
    if (action === "type") return query ? `Typing in “${query}”` : "Typing";
    if (action === "key") return `Pressing ${typeof args.key === "string" ? args.key : "a key"}`;
    if (action === "scroll") return "Scrolling";
    if (action === "drag") return "Dragging";
    if (action === "move") return "Moving the pointer";
    if (action === "navigate" || action === "new_tab")
      return typeof args.url === "string" ? `Opening ${args.url.slice(0, 48)}` : "Opening a page";
    if (action === "plan") return "Planning the task";
    return `Using the computer (${action})`;
  }
  if (name === "BrowserClick") return query ? `Clicking “${query}”` : "Clicking";
  if (name === "BrowserType") return "Typing";
  if (name === "BrowserNavigate") return "Opening a page";
  if (name === "BrowserScreenshot") return "Looking at the screen";
  if (name === "BrowserScroll") return "Scrolling";
  return name ? `Using ${name}` : "Working";
}

export function summarizeToolContent(toolName: string | undefined, content: string): string {
  const trimmed = content.trim();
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
    const line = summarizeToolContent(step.toolName, step.content);
    latest = line;
    if (!/ result$/.test(step.toolName ?? "")) latestAction = line;
  }
  const head = latestAction || latest || "Working";
  if (steps.length <= 1) return head;
  return `${head} · ${steps.length} events`;
}

function resultLine(value: unknown): string {
  if (!value || typeof value !== "object") return "Checked the result";
  const row = value as { ok?: unknown; verified?: unknown; message?: unknown };
  if (typeof row.message === "string" && row.message.trim()) return firstLine(row.message, 88);
  if (row.verified === false) return "Checked — it did not land";
  if (row.verified === true) return "Checked — it landed";
  if (row.ok === false) return "Did not finish";
  if (row.ok === true) return "Finished";
  return "Checked the result";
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
