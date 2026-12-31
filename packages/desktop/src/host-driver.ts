/**
 * OS input for the master bot. Runs in the Electron main process, never the renderer.
 *
 * On Windows the helper also grabs the screen with GDI. This helper is a
 * long-running process so each click does not pay a process start. It is not started
 * until a host action is actually allowed.
 *
 * Windows uses SendInput / keybd_event in a DPI-aware PowerShell host. That avoids
 * a native Node addon, which would have to be rebuilt for Electron's ABI.
 * macOS uses CoreGraphics from the same helper so moves stay in one process.
 * Linux uses xdotool when it is installed.
 */

import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve as resolvePath } from "node:path";
import { isPasswordLikeElement } from "./host-capture";
import {
  type HostDocumentCell,
  type HostElement,
  type HostFrontIdentity,
  type HostPointWindow,
  type HostRect,
  type HostScrollPane,
  type PointerSpace,
  cleanControlLabel,
} from "./host-computer";

/** Full path when it exists, so a stock Windows 11 PATH cannot hide powershell.exe. */
export function windowsPowershellPath(
  env: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = existsSync,
): string {
  const root = env.SystemRoot || env.WINDIR || "C:\\Windows";
  const full = join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return exists(full) ? full : "powershell.exe";
}

/** Bypass execution policy. The script is generated into userData, not loaded from the asar. */
export function hostHelperLaunch(
  platform: NodeJS.Platform,
  scriptPath: string,
  env: NodeJS.ProcessEnv = process.env,
): { command: string; args: string[] } {
  if (platform === "win32") {
    return {
      command: windowsPowershellPath(env),
      args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
    };
  }
  return { command: "python3", args: ["-u", scriptPath] };
}

/** Stands for the frame last taken by `grab`. */
export const HOST_FRAME = "@frame";

export type PerceptionStatus =
  | "complete"
  | "empty"
  | "truncated"
  | "timeout"
  | "unavailable"
  | "failed";

export function createHelperReplyRouter() {
  const pending = new Map<
    number,
    {
      resolve: (message: HelperMessage) => void;
      reject: (error: Error) => void;
      timer?: ReturnType<typeof setTimeout>;
    }
  >();
  return {
    enqueue(id: number, timeoutMs = 15_000) {
      return new Promise<HelperMessage>((resolve, reject) => {
        const timer =
          timeoutMs > 0
            ? setTimeout(() => {
                pending.delete(id);
                reject(new Error("host action timed out"));
              }, timeoutMs)
            : undefined;
        pending.set(id, { resolve, reject, timer });
      });
    },
    timeout(id: number) {
      const waiter = pending.get(id);
      if (!waiter) return;
      pending.delete(id);
      if (waiter.timer) clearTimeout(waiter.timer);
      waiter.reject(new Error("host action timed out"));
    },
    deliver(
      message: HelperMessage,
      fromGeneration: number,
      activeGeneration: number,
    ): "ready" | "user" | "reply" | "drop" {
      if (fromGeneration !== activeGeneration) return "drop";
      if (
        message.event === "user" &&
        (message.kind === "mouse" || message.kind === "key" || message.kind === "click")
      ) {
        return "user";
      }
      if (message.ready) return "ready";
      const id = message.requestId;
      if (typeof id !== "number") return "drop";
      const waiter = pending.get(id);
      if (!waiter) return "drop";
      pending.delete(id);
      if (waiter.timer) clearTimeout(waiter.timer);
      if (message.ok === false) waiter.reject(new Error(message.error ?? "host action failed"));
      else waiter.resolve(message);
      return "reply";
    },
    failAll(error: Error) {
      for (const waiter of pending.values()) {
        if (waiter.timer) clearTimeout(waiter.timer);
        waiter.reject(error);
      }
      pending.clear();
    },
    has(id: number) {
      return pending.has(id);
    },
  };
}

/** One OCR line in the pixel space of the image. */
export interface HostOcrLine {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** True when text beyond the hard limit was dropped. */
  clipped?: boolean;
}

export interface HostDriver {
  /** Opaque identity of the foreground window (Windows). */
  frontIdentity?(): Promise<HostFrontIdentity>;
  /** True when the latest elements() listing was cut short. */
  elementsTruncated?(): boolean;
  /** Every control in the foreground window and taskbar with this exact name, ignoring caps. */
  findElements?(name: string): Promise<{ elements: HostElement[]; complete: boolean }>;
  /** App identity resolved by the latest launchApp. */
  launchedApp?(): { app?: string; pid?: number; token?: string } | null;
  /** Several windowAt samples in one round trip. */
  windowsAt?(points: Array<{ x: number; y: number }>): Promise<Array<HostPointWindow | null>>;
  /** Visible native text of the foreground window, in physical pixels. Never includes secrets. */
  visibleText?(): Promise<{ cells: HostDocumentCell[]; status: PerceptionStatus }>;
  /** OCR only a rectangle of the last grabbed frame. Boxes come back in frame pixels. */
  ocrRegion?(rect: HostRect): Promise<{ lines: HostOcrLine[]; status: PerceptionStatus }>;
  /** Remaining caller budget for following reads. Null restores the defaults. */
  setReadBudget?(remainingMs: number | null): void;
  readonly pointerSpace: PointerSpace;
  move(x: number, y: number): Promise<void>;
  button(button: "left" | "right", count: number): Promise<void>;
  drag(points: Array<{ x: number; y: number }>): Promise<void>;
  scroll(dx: number, dy: number): Promise<void>;
  typeText(text: string): Promise<void>;
  key(tokens: string[]): Promise<void>;
  windows(): Promise<Array<{ id: string; title: string; app: string; bounds?: HostRect }>>;
  frontWindow(): Promise<string>;
  focusWindow(id: string): Promise<void>;
  /** Resolves with what the helper did, e.g. restored a tray-hidden window. */
  launchApp(target: string): Promise<string>;
  /** UI Automation controls of the foreground window and the taskbar (Windows). */
  elements(): Promise<HostElement[]>;
  /** Full contents of the named field, or of the focused field when none is named. */
  readField?(target?: { name?: string; x?: number; y?: number }): Promise<{
    value: string;
    name?: string;
    focused?: boolean;
    isPassword?: boolean;
  } | null>;
  /** Name of the control under a physical point, or an empty string. */
  nameAt(x: number, y: number): Promise<string>;
  /** Topmost root window under a physical point (Windows). */
  windowAt(x: number, y: number): Promise<HostPointWindow | null>;
  /** Text lines and their boxes, in the pixel space of the image file. */
  ocr(imagePath: string): Promise<HostOcrLine[]>;
  /** Omit the path for fresh UIA only, e.g. when the exact pixels already have OCR. */
  perceive(imagePath?: string): Promise<{
    elements: HostElement[];
    maskElements?: HostElement[];
    lines: HostOcrLine[];
    front: string;
    identity?: HostFrontIdentity;
    /** Native intervals measured inside the helper. */
    timings?: { uiaMs?: number; ocrMs?: number };
    uiaStatus?: PerceptionStatus;
    ocrStatus?: PerceptionStatus;
    maskStatus?: PerceptionStatus;
    truncated?: boolean;
  }>;
  /**
   * Write raw BGRA pixels of a physical screen rectangle to `path` (Windows).
   * Returns the foreground title at capture. Pass HOST_FRAME to perceive or ocr
   * to read that same frame.
   */
  grab(rect: { x: number; y: number; w: number; h: number }, path: string): Promise<string>;
  /** Wait until the screen has reacted since the last grab and holds still (Windows). */
  settle(rect: { x: number; y: number; w: number; h: number }, maxMs: number): Promise<string>;
  /** Open a URL, optionally in a named browser, without starting another shell (Windows). */
  openUrl(url: string, browser: string): Promise<void>;
  /** Native UIA pattern action. `used` is fallback when the control lacks the pattern. */
  uiaAct(input: {
    name: string;
    pattern: "invoke" | "setvalue" | "select";
    value?: string;
    x?: number;
    y?: number;
  }): Promise<{
    ok: boolean;
    used: string;
    disposition?: "ok" | "unsupported" | "blocked" | "changed" | "ambiguous" | "unknown";
    issued?: boolean;
    summary?: string;
  }>;
  /** Start the helper and surface compile or launch errors. Safe to call more than once. */
  probe(): Promise<void>;
  onUser(listener: (kind: "mouse" | "key" | "click") => void): () => void;
  /** Scrollable panes of the foreground window (Windows). */
  scrollPanes?(): Promise<HostScrollPane[]>;
  /** Move one pane by a fraction of its visible size. False when it cannot be moved this way. */
  scrollPane?(id: string, fraction: number, axis?: "vertical" | "horizontal"): Promise<boolean>;
  /** Text cells visible inside one pane (Windows). */
  readPane?(id: string): Promise<HostDocumentCell[]>;
  /** Controls of the root window under a physical point (Windows). */
  elementsAt?(x: number, y: number): Promise<HostElement[]>;
  /** Release a mouse button left down by an interrupted drag. */
  releaseInput?(): Promise<void>;
  /** Called when the helper exits without stop(). */
  onDisconnect?(listener: (reason: string) => void): () => void;
  /** When true, requests fail after an unexpected exit until reconnect() is called. */
  holdOnDisconnect?(hold: boolean): void;
  /** Start the helper again after a disconnect. */
  reconnect?(): Promise<void>;
  connected?(): boolean;
  stop(): void;
}

export function hostDisconnectError(message: string): Error & { disconnected: true } {
  return Object.assign(new Error(message), { disconnected: true as const });
}

function helperRows(raw: unknown): Array<Record<string, unknown>> {
  const rows = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return rows.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object");
}

function toRect(row: Record<string, unknown>): HostRect | null {
  const [x, y, w, h] = [row.x, row.y, row.w, row.h].map((value) =>
    value === null || value === undefined ? Number.NaN : Number(value),
  );
  if (![x, y, w, h].every((value) => Number.isFinite(value))) return null;
  if ((w ?? 0) <= 0 || (h ?? 0) <= 0) return null;
  return { x: x ?? 0, y: y ?? 0, w: w ?? 0, h: h ?? 0 };
}

function percent(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.min(100, n) : null;
}

export function toScrollPanes(raw: unknown): HostScrollPane[] {
  const out: HostScrollPane[] = [];
  for (const row of helperRows(raw)) {
    const rect = toRect(row);
    const id = typeof row.id === "string" ? row.id : "";
    if (!rect || !id) continue;
    out.push({
      id,
      name: typeof row.name === "string" ? cleanControlLabel(row.name) : "",
      role: typeof row.role === "string" ? row.role : "",
      ...rect,
      verticalPercent: percent(row.vPercent),
      verticalViewSize: percent(row.vView),
      horizontalPercent: percent(row.hPercent),
      horizontalViewSize: percent(row.hView),
    });
  }
  return out;
}

export function toDocumentCells(raw: unknown): HostDocumentCell[] {
  const out: HostDocumentCell[] = [];
  for (const row of helperRows(raw)) {
    const rect = toRect(row);
    const text = typeof row.text === "string" ? row.text.trim() : "";
    if (!rect || !text || row.isPassword === true) continue;
    out.push({
      text,
      ...rect,
      ...(typeof row.role === "string" && row.role ? { role: row.role } : {}),
      ...(typeof row.rowId === "string" && row.rowId ? { rowId: row.rowId } : {}),
    });
  }
  return out;
}

type HelperMessage = {
  ok?: boolean;
  ready?: boolean;
  error?: string;
  event?: string;
  kind?: string;
  requestId?: number;
  title?: string;
  status?: string;
  uiaStatus?: string;
  ocrStatus?: string;
  maskStatus?: string;
  masks?: unknown;
  truncated?: boolean;
  detail?: string;
  name?: string;
  used?: string;
  window?: unknown;
  hits?: unknown;
  windows?: Array<{ id?: string; title?: string; app?: string }>;
  elements?: unknown;
  lines?: unknown;
  field?: unknown;
  panes?: unknown;
  cells?: unknown;
  frameId?: unknown;
  identity?: unknown;
  launched?: unknown;
  uiaMs?: unknown;
  ocrMs?: unknown;
  /** Driver generation that produced the reply. Never read from the wire. */
  generation?: number;
};

export function toHostElements(raw: unknown): HostElement[] {
  const rows = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const out: HostElement[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const rawName = typeof r.name === "string" ? r.name : "";
    const name = cleanControlLabel(rawName);
    const nums = [r.x, r.y, r.w, r.h].map((value) => Number(value));
    if (!name || nums.some((value) => !Number.isFinite(value))) continue;
    const [x = 0, y = 0, w = 0, h = 0] = nums;
    const pid = Number(r.pid);
    const role = typeof r.role === "string" ? r.role : "";
    const password = isPasswordLikeElement({ name, role, isPassword: r.isPassword === true });
    out.push({
      name,
      role,
      scope: r.scope === "taskbar" ? "taskbar" : "window",
      x,
      y,
      w,
      h,
      enabled: r.enabled !== false,
      ...(Number.isFinite(pid) && pid > 0 ? { pid } : {}),
      ...(typeof r.windowTitle === "string" && r.windowTitle ? { windowTitle: r.windowTitle } : {}),
      ...(!password && typeof r.value === "string" && r.value ? { value: r.value } : {}),
      ...(typeof r.toggleState === "string" && r.toggleState ? { toggleState: r.toggleState } : {}),
      ...(password ? { isPassword: true } : {}),
      ...(typeof r.focused === "boolean" ? { focused: r.focused } : {}),
      ...(typeof r.selected === "boolean" ? { selected: r.selected } : {}),
      ...(typeof r.expanded === "boolean" ? { expanded: r.expanded } : {}),
    });
  }
  return out;
}

export function toHostPointWindow(raw: unknown): HostPointWindow | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const pid = Number(r.pid);
  if (!Number.isFinite(pid)) return null;
  return {
    pid,
    title: typeof r.title === "string" ? r.title.trim() : "",
    app: typeof r.app === "string" ? r.app.trim() : "",
    ...(r.self === true ? { self: true } : {}),
    ...(r.disabled === true ? { disabled: true } : {}),
    ...(typeof r.blocker === "string" && r.blocker.trim() ? { blocker: r.blocker.trim() } : {}),
    ...(toRect(r) ? { bounds: toRect(r) as HostRect } : {}),
    ...(typeof r.sameOwner === "boolean" ? { sameOwner: r.sameOwner } : {}),
  };
}

function toOcrLines(raw: unknown): HostOcrLine[] {
  const out: HostOcrLine[] = [];
  for (const r of helperRows(raw)) {
    const text = typeof r.text === "string" ? r.text.trim() : "";
    const nums = [r.x, r.y, r.w, r.h].map((value) => Number(value));
    if (!text || nums.some((value) => !Number.isFinite(value))) continue;
    out.push({
      text,
      x: nums[0] ?? 0,
      y: nums[1] ?? 0,
      w: nums[2] ?? 0,
      h: nums[3] ?? 0,
      ...(r.clipped === true ? { clipped: true } : {}),
    });
  }
  return out;
}

const PERCEPTION_STATUSES = new Set<unknown>([
  "complete",
  "empty",
  "truncated",
  "timeout",
  "unavailable",
  "failed",
]);

function perceptionStatus(value: unknown, fallback: PerceptionStatus): PerceptionStatus {
  return PERCEPTION_STATUSES.has(value) ? (value as PerceptionStatus) : fallback;
}

/** Same key as `normalizeName` in host-computer. Symbol-only labels keep their literal form. */
function exactName(value: string): string {
  const label = cleanControlLabel(cleanControlLabel(value).slice(0, 120)).toLowerCase();
  return label.replace(/[^\p{L}\p{N}]+/gu, " ").trim() || label;
}

/** Same status suffixes that `undecoratedName` in host-computer ignores. */
function undecoratedName(element: HostElement): string {
  if (element.scope === "taskbar") {
    return exactName(
      element.name.replace(/\s*[-–—,]?\s*(?:\d+ running windows?|pinned|running)(?: pinned)?$/i, ""),
    );
  }
  if (element.role === "TabItem") {
    return exactName(element.name.replace(/\s*[-–—,]\s*(?:high )?memory usage\b.*$/i, ""));
  }
  return exactName(element.name);
}

const NON_TRANSCRIPT_ROLES = new Set(["button", "splitbutton", "menuitem", "checkbox", "radiobutton"]);

function toVisibleCells(raw: unknown): HostDocumentCell[] {
  const out: HostDocumentCell[] = [];
  for (const row of helperRows(raw)) {
    const role = typeof row.role === "string" ? row.role : "";
    const label = typeof row.label === "string" ? row.label : "";
    if (NON_TRANSCRIPT_ROLES.has(role.toLowerCase())) continue;
    if (isPasswordLikeElement({ name: label, role, isPassword: row.isPassword === true })) continue;
    const [cell] = toDocumentCells([row]);
    if (!cell) continue;
    out.push(row.clipped === true ? ({ ...cell, clipped: true } as HostDocumentCell) : cell);
  }
  return out;
}

/** Mask rows must all be placeable. One that is not makes the whole scan uncertain. */
function toMaskElements(raw: unknown): { elements: HostElement[]; uncertain: boolean } {
  const elements: HostElement[] = [];
  let uncertain = false;
  for (const row of helperRows(raw)) {
    const rect = toRect(row);
    const [parsed] = toHostElements([{ ...row, isPassword: true }]);
    if (!rect || !parsed) {
      uncertain = true;
      continue;
    }
    elements.push(parsed);
  }
  return { elements, uncertain };
}

/** Ops that cannot change the desktop. Anything else counts as input. */
const READ_ONLY_OPS = new Set([
  "windows",
  "front",
  "identity",
  "nameat",
  "readfield",
  "windowat",
  "windowsat",
  "elements",
  "elementsat",
  "findelements",
  "visibletext",
  "ocr",
  "ocrregion",
  "perceive",
  "grab",
  "settle",
  "panes",
  "readpane",
  "releaseinput",
]);

/** Reads the helper bounds itself and answers with a status. */
const BOUNDED_OPS = new Set([
  "identity",
  "windowsat",
  "elements",
  "elementsat",
  "findelements",
  "visibletext",
  "ocr",
  "ocrregion",
  "perceive",
  "readfield",
  "nameat",
]);

function timeoutError(message = "host action timed out"): Error & { timedOut: true } {
  return Object.assign(new Error(message), { timedOut: true as const });
}

function isTimeout(error: unknown): boolean {
  return (error as { timedOut?: unknown } | null)?.timedOut === true;
}

function isDisconnect(error: unknown): boolean {
  return (error as { disconnected?: unknown } | null)?.disconnected === true;
}

/** Leaves the helper time to serialize and answer before the caller gives up. */
function internalDeadline(timeoutMs: number): number {
  const margin = Math.min(1_500, Math.max(Math.min(200, timeoutMs * 0.4), timeoutMs * 0.15));
  return Math.max(1, Math.floor(timeoutMs - margin));
}

/** Test seams. Production callers omit this. */
export interface HostDriverOptions {
  platform?: NodeJS.Platform;
  /** Replaces the helper process. The helper script is not written when set. */
  spawn?: (command: string, args: string[]) => ChildProcessWithoutNullStreams;
  /** Overrides every default request timeout. */
  timeoutMs?: number;
  startupTimeoutMs?: number;
  killDelayMs?: number;
  emergencyRelease?: () => void;
}

interface HelperChild {
  proc: ChildProcessWithoutNullStreams;
  generation: number;
  replies: ReturnType<typeof createHelperReplyRouter>;
  inFlight: Map<number, string>;
  buffer: string;
  stderr: string;
  cancelPath: string;
  ready: { resolve: () => void; reject: (error: Error) => void } | null;
}

export function createHostDriver(
  helperDir: string,
  ignorePid: number = process.pid,
  options: HostDriverOptions = {},
): HostDriver {
  const platform = options.platform ?? process.platform;
  const windows = platform === "win32";
  const pointerSpace: PointerSpace = platform === "darwin" ? "dip" : "physical";
  const killDelayMs = options.killDelayMs ?? 150;
  const salt = randomBytes(32);
  let child: HelperChild | null = null;
  let starting: Promise<void> | null = null;
  let nextRequestId = 1;
  let userListener: ((kind: "mouse" | "key" | "click") => void) | null = null;
  let generation = 0;
  let disconnectListener: ((reason: string) => void) | null = null;
  let hold = false;
  let held: string | null = null;
  let dragging = false;
  let releaseOnStart = false;
  let frame: { id: string; w: number; h: number; generation: number } | null = null;
  let frameCount = 0;
  let readBudgetUntil: number | null = null;
  let lastTruncated = false;
  let launched: { app?: string; pid?: number; token?: string } | null = null;
  const documents = new Map<string, string>();

  function opaque(prefix: string, born: number, key: string): string {
    return `${prefix}-${createHmac("sha256", salt).update(`${prefix}|${born}|${key}`).digest("hex").slice(0, 32)}`;
  }

  function windowToken(key: unknown, born: number): string {
    return typeof key === "string" && key ? opaque("win", born, key) : "";
  }

  function toIdentity(raw: unknown, born: number): HostFrontIdentity | undefined {
    if (!raw || typeof raw !== "object") return undefined;
    const r = raw as Record<string, unknown>;
    const title = typeof r.title === "string" ? r.title : "";
    const token = windowToken(r.key, born);
    if (!token) return { title: "", token: "" };
    let document: string | undefined;
    if (typeof r.document === "string" && r.document) {
      const kind = r.document.startsWith("tab:") ? "tab" : "doc";
      document = opaque(kind, born, `${r.key}|${r.document}`);
      documents.delete(token);
      documents.set(token, document);
      if (documents.size > 64) documents.delete(documents.keys().next().value as string);
    } else if (r.documentState === "none") {
      documents.delete(token);
    } else {
      // A transient miss must not look like a document change.
      document = documents.get(token);
    }
    const pid = Number(r.pid);
    const app = typeof r.app === "string" ? r.app.trim() : "";
    return {
      title,
      token,
      ...(document ? { document } : {}),
      ...(Number.isFinite(pid) && pid > 0 ? { pid } : {}),
      ...(app ? { app } : {}),
    };
  }

  function toPointWindow(raw: unknown, born: number): HostPointWindow | null {
    const hit = toHostPointWindow(raw);
    if (!hit) return null;
    const token = windowToken((raw as Record<string, unknown>).key, born);
    return token ? { ...hit, token } : hit;
  }

  function failAll(error: Error, owner: HelperChild): void {
    owner.inFlight.clear();
    owner.replies.failAll(error);
  }

  function detach(owner: HelperChild): void {
    if (child !== owner) return;
    child = null;
    frame = null;
    documents.clear();
  }

  function kill(owner: HelperChild): void {
    try {
      if (!owner.proc.killed) owner.proc.kill();
    } catch {
      // Already gone.
    }
  }

  function markCancel(owner: HelperChild, reason: string): void {
    if (options.spawn || !owner.cancelPath) return;
    try {
      writeFileSync(owner.cancelPath, reason, "utf8");
    } catch {
      // The queued release still runs if the helper finishes in time.
    }
  }

  function sendRelease(owner: HelperChild, requestId?: number): void {
    try {
      owner.proc.stdin.write(`${JSON.stringify({ op: "release", requestId })}\n`);
    } catch {
      // The helper is already going away.
    }
  }

  function lost(owner: HelperChild, message: string): void {
    const current = child === owner;
    const error = current ? hostDisconnectError(message) : new Error(message);
    detach(owner);
    if (owner.ready) {
      const ready = owner.ready;
      owner.ready = null;
      ready.reject(error);
    }
    failAll(error, owner);
    if (current) {
      if (dragging) {
        dragging = false;
        emergencyRelease();
      }
      if (hold) held = message;
      disconnectListener?.(message);
    }
  }

  function emergencyRelease(): void {
    if (options.emergencyRelease) {
      options.emergencyRelease();
      return;
    }
    if (platform !== "win32") {
      releaseOnStart = true;
      return;
    }
    try {
      const proc = spawn(
        windowsPowershellPath(),
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", RELEASE_SCRIPT],
        { stdio: "ignore", windowsHide: true },
      );
      proc.on("error", () => undefined);
      proc.unref();
    } catch {
      // The next helper start releases the button instead.
    }
  }

  function failStart(owner: HelperChild, error: Error): void {
    const ready = owner.ready;
    owner.ready = null;
    detach(owner);
    failAll(error, owner);
    kill(owner);
    ready?.reject(error);
  }

  function onLine(line: string, owner: HelperChild): void {
    let message: HelperMessage;
    try {
      message = JSON.parse(line) as HelperMessage;
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;
    message.generation = owner.generation;
    const kind = owner.replies.deliver(message, owner.generation, child?.generation ?? -1);
    if (kind === "reply" && typeof message.requestId === "number") {
      owner.inFlight.delete(message.requestId);
      return;
    }
    if (kind === "user" && (message.kind === "mouse" || message.kind === "key" || message.kind === "click")) {
      userListener?.(message.kind);
      return;
    }
    if (kind === "ready" && owner.ready) {
      if (message.ok === false) {
        failStart(owner, new Error(message.error ?? "host helper failed to start"));
        return;
      }
      const ready = owner.ready;
      owner.ready = null;
      ready.resolve();
    }
  }

  function ensure(): Promise<void> {
    if (held) return Promise.reject(hostDisconnectError(held));
    if (starting) return starting;
    if (child && !child.proc.killed) return Promise.resolve();
    const launching: Promise<void> = new Promise<void>((resolve, reject) => {
      const scriptPath = join(helperDir, windows ? "host-helper.ps1" : "host-helper.py");
      const launch = hostHelperLaunch(platform, scriptPath);
      let proc: ChildProcessWithoutNullStreams;
      if (options.spawn) proc = options.spawn(launch.command, launch.args);
      else {
        mkdirSync(helperDir, { recursive: true });
        const scriptBody = windows ? WINDOWS_HELPER : POSIX_HELPER;
        // PowerShell 5.1 reads a no-BOM file as the system ANSI code page.
        writeFileSync(scriptPath, windows ? `\uFEFF${scriptBody}` : scriptBody, "utf8");
        proc = spawn(launch.command, launch.args, {
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        });
      }
      generation += 1;
      const owner: HelperChild = {
        proc,
        generation,
        replies: createHelperReplyRouter(),
        inFlight: new Map(),
        buffer: "",
        stderr: "",
        cancelPath: resolvePath(helperDir, `host-drag-cancel-${process.pid}-${generation}`),
        ready: null,
      };
      child = owner;
      frame = null;
      const readyTimer = setTimeout(
        () => {
          if (!owner.ready) return;
          failStart(owner, new Error(owner.stderr.trim() || "host helper did not start"));
        },
        options.startupTimeoutMs ?? (windows ? 20_000 : 8_000),
      );
      owner.ready = {
        resolve: () => {
          clearTimeout(readyTimer);
          resolve();
        },
        reject: (error) => {
          clearTimeout(readyTimer);
          reject(error);
        },
      };
      proc.stdin.on("error", () => undefined);
      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data", (chunk: string) => {
        if (child !== owner) return;
        owner.buffer += chunk;
        let newline = owner.buffer.indexOf("\n");
        while (newline >= 0 && child === owner) {
          const line = owner.buffer.slice(0, newline).trim();
          owner.buffer = owner.buffer.slice(newline + 1);
          if (line) onLine(line, owner);
          newline = owner.buffer.indexOf("\n");
        }
      });
      proc.stderr.setEncoding("utf8");
      proc.stderr.on("data", (chunk: string) => {
        owner.stderr = `${owner.stderr}${chunk}`.slice(-2_000);
        const text = chunk.trim();
        if (text) console.warn("[host]", text.slice(0, 400));
      });
      proc.on("error", (error) => {
        lost(owner, owner.stderr.trim() || error.message);
      });
      proc.on("exit", (code) => {
        if (!options.spawn) {
          try {
            rmSync(owner.cancelPath, { force: true });
          } catch {
            // A leftover cancel marker is unique to this helper and harmless.
          }
        }
        const detail = owner.stderr.trim();
        lost(owner, detail || `host helper stopped${code ? ` (${code})` : ""}`);
      });
    }).finally(() => {
      if (starting === launching) starting = null;
    });
    starting = launching;
    return launching;
  }

  /** Retire a wedged helper. Only an input that may have landed holds the session. */
  function retireWedged(owner: HelperChild, requestId: number): void {
    if (child !== owner) {
      failAll(timeoutError(), owner);
      return;
    }
    const inputPending =
      dragging || [...owner.inFlight.values()].some((op) => !READ_ONLY_OPS.has(op));
    markCancel(owner, "timeout");
    sendRelease(owner, requestId);
    detach(owner);
    dragging = false;
    if (inputPending) {
      if (hold) held = "host action timed out";
      disconnectListener?.("host action timed out");
    }
    setTimeout(() => {
      kill(owner);
      emergencyRelease();
    }, killDelayMs).unref?.();
    failAll(inputPending ? new Error("host action timed out") : timeoutError(), owner);
    if (!inputPending) ensure().catch(() => undefined);
  }

  function limits(op: string, fallback: number): { timeoutMs: number; deadlineMs?: number } {
    const base = options.timeoutMs ?? fallback;
    if (!windows || !BOUNDED_OPS.has(op)) return { timeoutMs: base };
    if (readBudgetUntil === null) return { timeoutMs: base, deadlineMs: internalDeadline(base) };
    const left = Math.floor(readBudgetUntil - performance.now());
    if (left <= 0) throw timeoutError("host read budget timed out");
    if (left >= base) return { timeoutMs: base, deadlineMs: internalDeadline(base) };
    // A nearly spent budget must not make a healthy helper look wedged.
    const timeoutMs = Math.max(left, Math.min(base, 600));
    return { timeoutMs, deadlineMs: Math.max(1, Math.min(left, internalDeadline(timeoutMs))) };
  }

  async function request(
    body: Record<string, unknown> & { op: string },
    fallbackMs = BOUNDED_OPS.has(body.op) ? 8_000 : 15_000,
    bind?: (owner: HelperChild) => Record<string, unknown>,
  ): Promise<HelperMessage> {
    limits(body.op, fallbackMs);
    await ensure();
    if (releaseOnStart && body.op !== "releaseinput") {
      releaseOnStart = false;
      await request({ op: "releaseinput", force: true }).catch(() => undefined);
    }
    const owner = child;
    if (!owner) throw hostDisconnectError("host helper is not running");
    const { timeoutMs, deadlineMs } = limits(body.op, fallbackMs);
    const extra = bind ? bind(owner) : {};
    const requestId = nextRequestId;
    nextRequestId += 1;
    const pending = owner.replies.enqueue(requestId, 0);
    owner.inFlight.set(requestId, body.op);
    const timer = setTimeout(() => retireWedged(owner, requestId), timeoutMs);
    try {
      owner.proc.stdin.write(
        `${JSON.stringify({
          ignorePid,
          requestId,
          ...body,
          ...extra,
          ...(deadlineMs !== undefined
            ? { timeoutMs, deadlineMs, deadlineAt: Date.now() + deadlineMs }
            : {}),
        })}\n`,
      );
      return await pending;
    } finally {
      clearTimeout(timer);
      owner.inFlight.delete(requestId);
    }
  }

  /** A read of HOST_FRAME is bound to the grab current when the read was asked for. */
  async function frameRequest(
    body: Record<string, unknown> & { op: string },
    bound: boolean,
    fallbackMs?: number,
  ): Promise<HelperMessage> {
    if (!bound || !windows) return request(body, fallbackMs);
    const wanted = frame;
    if (!wanted) throw new Error("no captured frame");
    const message = await request(body, fallbackMs, (owner) => {
      if (frame !== wanted || wanted.generation !== owner.generation) {
        throw new Error("captured frame was replaced");
      }
      return { frameId: wanted.id };
    });
    if (message.frameId !== wanted.id || frame !== wanted) {
      throw new Error("captured frame mismatch");
    }
    return message;
  }

  async function listElements(body: Record<string, unknown> & { op: string }) {
    const message = await request(body);
    if (message.uiaStatus === "timeout") throw timeoutError("UI Automation listing timed out");
    if (message.uiaStatus === "failed" || message.uiaStatus === "unavailable") {
      throw new Error(`UI Automation listing failed${message.error ? `: ${message.error}` : ""}`);
    }
    return {
      elements: toHostElements(message.elements),
      truncated: message.truncated === true || message.uiaStatus === "truncated",
    };
  }

  const driver: HostDriver = {
    pointerSpace,
    move: async (x, y) => {
      await request({ op: "move", x: Math.round(x), y: Math.round(y) });
    },
    button: async (button, count) => {
      await request({ op: "click", button, count });
    },
    drag: async (points) => {
      await ensure();
      dragging = true;
      try {
        await request(
          {
            op: "drag",
            points: points.map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) })),
          },
          15_000,
          (owner) => ({ cancel: owner.cancelPath }),
        );
      } finally {
        dragging = false;
      }
    },
    releaseInput: async () => {
      if (!child || held) return;
      await request({ op: "releaseinput" });
    },
    scrollPanes: async () => {
      if (!windows) return [];
      const message = await request({ op: "panes" });
      return toScrollPanes(message.panes);
    },
    scrollPane: async (id, fraction, axis = "vertical") => {
      if (!windows) return false;
      const message = await request({ op: "scrollpane", id, fraction, axis });
      return message.detail === "moved";
    },
    readPane: async (id) => {
      if (!windows) return [];
      const message = await request({ op: "readpane", id });
      return toDocumentCells(message.cells);
    },
    elementsAt: async (x, y) => {
      if (!windows) return [];
      return (await listElements({ op: "elementsat", x: Math.round(x), y: Math.round(y) })).elements;
    },
    onDisconnect: (listener) => {
      disconnectListener = listener;
      return () => {
        if (disconnectListener === listener) disconnectListener = null;
      };
    },
    holdOnDisconnect: (value) => {
      hold = value;
      if (!value) held = null;
    },
    reconnect: async () => {
      held = null;
      try {
        await ensure();
      } catch (error) {
        if (hold) held = error instanceof Error ? error.message : String(error);
        throw error;
      }
    },
    connected: () => Boolean(child && !child.proc.killed && !child.ready && !held),
    scroll: async (dx, dy) => {
      await request({ op: "scroll", dx, dy });
    },
    typeText: async (text) => {
      await request({ op: "type", text });
    },
    key: async (tokens) => {
      await request({ op: "key", tokens });
    },
    windows: async () => {
      const message = await request({ op: "windows" });
      const rows = Array.isArray(message.windows)
        ? message.windows
        : message.windows
          ? [message.windows]
          : [];
      return rows.map((row) => {
        const bounds = toRect(row as Record<string, unknown>);
        return {
          id: String(row.id ?? ""),
          title: String(row.title ?? ""),
          app: String(row.app ?? ""),
          ...(bounds ? { bounds } : {}),
        };
      });
    },
    frontWindow: async () => {
      const message = await request({ op: "front" });
      return String(message.title ?? "");
    },
    focusWindow: async (id) => {
      await request({ op: "focus", id });
    },
    launchApp: async (target) => {
      launched = null;
      const message = await request({ op: "launch", target });
      if (message.launched && typeof message.launched === "object") {
        const r = message.launched as Record<string, unknown>;
        const app = typeof r.app === "string" ? r.app.trim() : "";
        const pid = Number(r.pid);
        const token = windowToken(r.key, message.generation ?? 0);
        const found = {
          ...(app ? { app } : {}),
          ...(Number.isFinite(pid) && pid > 0 ? { pid } : {}),
          ...(token ? { token } : {}),
        };
        launched = Object.keys(found).length ? found : null;
      }
      return typeof message.detail === "string" ? message.detail : "";
    },
    elements: async () => {
      try {
        const listing = await listElements({ op: "elements" });
        lastTruncated = listing.truncated;
        return listing.elements;
      } catch (error) {
        lastTruncated = true;
        throw error;
      }
    },
    nameAt: async (x, y) => {
      const message = await request({ op: "nameat", x: Math.round(x), y: Math.round(y) });
      if (message.status === "timeout") throw timeoutError("UI Automation lookup timed out");
      return typeof message.name === "string" ? message.name : "";
    },
    readField: async (target) => {
      if (!windows) return null;
      try {
        const message = await request({
          op: "readfield",
          ...(target?.name ? { name: target.name } : {}),
          ...(target?.x !== undefined ? { x: Math.round(target.x) } : {}),
          ...(target?.y !== undefined ? { y: Math.round(target.y) } : {}),
        });
        const field = message.field;
        if (!field || typeof field !== "object") return null;
        const row = field as Record<string, unknown>;
        if (typeof row.value !== "string") return null;
        return {
          value: row.value,
          ...(typeof row.name === "string" ? { name: row.name } : {}),
          ...(typeof row.focused === "boolean" ? { focused: row.focused } : {}),
          ...(typeof row.isPassword === "boolean" ? { isPassword: row.isPassword } : {}),
        };
      } catch (error) {
        if (isDisconnect(error)) throw error;
        return null;
      }
    },
    windowAt: async (x, y) => {
      if (!windows) return null;
      const message = await request({ op: "windowat", x: Math.round(x), y: Math.round(y) });
      return toPointWindow(message.window, message.generation ?? 0);
    },
    ocr: async (imagePath) => {
      const message = await frameRequest(
        { op: "ocr", path: imagePath.replaceAll("/", "\\") },
        imagePath === HOST_FRAME,
      );
      if (message.ocrStatus === "timeout") throw timeoutError("OCR timed out");
      return toOcrLines(message.lines);
    },
    perceive: async (imagePath) => {
      if (!windows) {
        return {
          elements: [],
          lines: [],
          front: "",
          uiaStatus: "unavailable",
          ocrStatus: "unavailable",
          maskStatus: "unavailable",
        };
      }
      let message: HelperMessage;
      try {
        message = await frameRequest(
          { op: "perceive", path: imagePath?.replaceAll("/", "\\") ?? "" },
          imagePath === HOST_FRAME,
          8_000,
        );
      } catch (error) {
        lastTruncated = true;
        if (!isTimeout(error)) throw error;
        return {
          elements: [],
          maskElements: [],
          lines: [],
          front: "",
          uiaStatus: "timeout",
          ocrStatus: "timeout",
          maskStatus: "timeout",
          truncated: false,
        };
      }
      const lines = toOcrLines(message.lines);
      const elements = toHostElements(message.elements);
      let maskStatus = perceptionStatus(message.maskStatus, "failed");
      let maskElements: HostElement[];
      if (message.masks) {
        const masks = toMaskElements(message.masks);
        maskElements = masks.elements;
        if (masks.uncertain) maskStatus = "failed";
      } else {
        maskElements = elements;
        if (maskStatus === "complete" || maskStatus === "empty") maskStatus = "failed";
      }
      const uiaStatus = perceptionStatus(message.uiaStatus, elements.length ? "complete" : "empty");
      const truncated = message.truncated === true || uiaStatus === "truncated";
      lastTruncated = truncated || (uiaStatus !== "complete" && uiaStatus !== "empty");
      const identity = toIdentity(message.identity, message.generation ?? 0);
      const timings: { uiaMs?: number; ocrMs?: number } = {};
      if (typeof message.uiaMs === "number" && message.uiaMs >= 0) timings.uiaMs = message.uiaMs;
      if (typeof message.ocrMs === "number" && message.ocrMs >= 0) timings.ocrMs = message.ocrMs;
      return {
        elements,
        maskElements,
        lines,
        front: typeof message.title === "string" ? message.title : "",
        ...(identity ? { identity } : {}),
        ...(Object.keys(timings).length ? { timings } : {}),
        uiaStatus,
        ocrStatus: perceptionStatus(message.ocrStatus, lines.length ? "complete" : "empty"),
        maskStatus,
        truncated,
      };
    },
    grab: async (rect, path) => {
      if (!windows) throw new Error("screen grab needs Windows");
      const box = {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        w: Math.round(rect.w),
        h: Math.round(rect.h),
      };
      frameCount += 1;
      const id = `f${frameCount}`;
      frame = null;
      try {
        const message = await request(
          { op: "grab", ...box, path: path.replaceAll("/", "\\"), frameId: id },
          15_000,
          (owner) => {
            frame = { id, w: box.w, h: box.h, generation: owner.generation };
            return {};
          },
        );
        if (message.frameId !== id) throw new Error("captured frame mismatch");
        return typeof message.title === "string" ? message.title : "";
      } catch (error) {
        if ((frame as { id: string } | null)?.id === id) frame = null;
        throw error;
      }
    },
    settle: async (rect, maxMs) => {
      if (!windows) return "skipped";
      const message = await request({
        op: "settle",
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        w: Math.round(rect.w),
        h: Math.round(rect.h),
        ms: Math.round(maxMs),
      });
      return typeof message.detail === "string" ? message.detail : "";
    },
    openUrl: async (url, browser) => {
      if (!windows) throw new Error("opening URLs needs Windows");
      await request({ op: "openurl", url, browser });
    },
    uiaAct: async (input) => {
      if (!windows) {
        return { ok: false, used: "fallback", disposition: "unsupported", issued: false };
      }
      try {
        const message = await request({
          op: "uiact",
          name: input.name,
          pattern: input.pattern,
          ...(input.value !== undefined ? { value: input.value } : {}),
          ...(input.x !== undefined ? { x: Math.round(input.x) } : {}),
          ...(input.y !== undefined ? { y: Math.round(input.y) } : {}),
        });
        const used = typeof message.detail === "string" ? message.detail : "fallback";
        if (used === "unknown") {
          return {
            ok: false,
            used: "unknown",
            disposition: "unknown",
            issued: true,
            summary: "The native action may have landed. Inspect the destination before retrying.",
          };
        }
        if (used === "ambiguous") {
          return {
            ok: false,
            used,
            disposition: "ambiguous",
            issued: false,
            summary: `More than one control is named "${input.name}".`,
          };
        }
        if (used === "blocked") {
          return {
            ok: false,
            used,
            disposition: "blocked",
            issued: false,
            summary: `"${input.name}" is disabled.`,
          };
        }
        const ok = message.ok !== false && used !== "fallback" && used !== "none";
        return {
          ok,
          used,
          disposition: ok ? "ok" : "unsupported",
          issued: ok,
        };
      } catch (error) {
        if (isDisconnect(error)) throw error;
        return {
          ok: false,
          used: "unknown",
          disposition: "unknown",
          issued: true,
          summary: "The native action timed out or failed after dispatch. Inspect the destination before retrying.",
        };
      }
    },
    probe: () => ensure(),
    onUser: (listener) => {
      userListener = listener;
      return () => {
        if (userListener === listener) userListener = null;
      };
    },
    stop: () => {
      const owner = child;
      frame = null;
      if (!owner) return;
      detach(owner);
      starting = null;
      if (owner.ready) {
        const ready = owner.ready;
        owner.ready = null;
        ready.reject(new Error("host helper stopped"));
      }
      failAll(new Error("host helper stopped"), owner);
      // The helper reads stdin one op at a time, so an in-flight drag watches this marker.
      markCancel(owner, "stop");
      sendRelease(owner);
      const wasDragging = dragging;
      setTimeout(() => {
        kill(owner);
        if (wasDragging) emergencyRelease();
      }, killDelayMs).unref?.();
    },
  };
  if (!windows) return driver;

  return Object.assign(driver, {
    frontIdentity: async () => {
      const message = await request({ op: "identity" }, 4_000);
      const identity = toIdentity(message.identity, message.generation ?? 0);
      if (!identity) throw new Error("host helper returned no window identity");
      return identity;
    },
    elementsTruncated: () => lastTruncated,
    findElements: async (name: string) => {
      const wanted = exactName(name);
      if (!wanted) return { elements: [], complete: true };
      try {
        const message = await request({ op: "findelements", name }, 5_000);
        const status = perceptionStatus(message.status, "failed");
        return {
          elements: toHostElements(message.elements).filter(
            (item) => exactName(item.name) === wanted || undecoratedName(item) === wanted,
          ),
          complete: status === "complete" || status === "empty",
        };
      } catch (error) {
        if (isDisconnect(error)) throw error;
        return { elements: [], complete: false };
      }
    },
    launchedApp: () => (launched ? { ...launched } : null),
    windowsAt: async (points: Array<{ x: number; y: number }>) => {
      if (!points.length) return [];
      const message = await request(
        {
          op: "windowsat",
          points: points.map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) })),
        },
        5_000,
      );
      if (message.status === "timeout") throw timeoutError("window lookup timed out");
      const rows = helperRows(message.hits);
      if (rows.length !== points.length) throw new Error("window lookup returned too few samples");
      return rows.map((row) => toPointWindow(row.window, message.generation ?? 0));
    },
    visibleText: async () => {
      try {
        const message = await request({ op: "visibletext" }, 6_000);
        const status = perceptionStatus(message.status, "failed");
        if (status !== "complete" && status !== "truncated" && status !== "empty") {
          return { cells: [], status };
        }
        const cells = toVisibleCells(message.cells);
        if (status === "truncated") return { cells, status };
        return { cells, status: cells.length ? ("complete" as const) : ("empty" as const) };
      } catch (error) {
        if (isDisconnect(error)) throw error;
        return { cells: [], status: isTimeout(error) ? ("timeout" as const) : ("failed" as const) };
      }
    },
    ocrRegion: async (rect: HostRect) => {
      const failed = { lines: [], status: "failed" as const };
      const current = frame;
      if (!current || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)) return failed;
      if (rect.w <= 0 || rect.h <= 0) return failed;
      const x = Math.max(0, Math.floor(rect.x));
      const y = Math.max(0, Math.floor(rect.y));
      const w = Math.min(current.w, Math.ceil(rect.x + rect.w)) - x;
      const h = Math.min(current.h, Math.ceil(rect.y + rect.h)) - y;
      if (w <= 0 || h <= 0) return failed;
      try {
        const message = await frameRequest({ op: "ocrregion", x, y, w, h }, true, 5_000);
        const status = perceptionStatus(message.ocrStatus, "failed");
        if (status !== "complete" && status !== "truncated" && status !== "empty") {
          return { lines: [], status };
        }
        return { lines: toOcrLines(message.lines), status };
      } catch (error) {
        if (isDisconnect(error)) throw error;
        return isTimeout(error) ? { lines: [], status: "timeout" as const } : failed;
      }
    },
    setReadBudget: (remainingMs: number | null) => {
      readBudgetUntil =
        remainingMs === null || remainingMs === undefined || remainingMs === Number.POSITIVE_INFINITY
          ? null
          : performance.now() + (Number.isFinite(remainingMs) ? Math.max(0, remainingMs) : 0);
    },
  } satisfies Partial<HostDriver>);
}

const RELEASE_SCRIPT =
  "Add-Type -Name R -Namespace H -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);'; [H.R]::mouse_event(4,0,0,0,[UIntPtr]::Zero)";

const WINDOWS_HELPER = String.raw`
$ErrorActionPreference = "Stop"
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
try {
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class HostInput {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("shcore.dll")] static extern int SetProcessDpiAwareness(int awareness);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vKey);
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int cb);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern int GetWindowText(IntPtr h, StringBuilder text, int count);
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr h, StringBuilder text, int count);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  public class PointWindowInfo {
    public int pid { get; set; }
    public string title { get; set; }
    public string app { get; set; }
    public bool self { get; set; }
    public bool disabled { get; set; }
    public string blocker { get; set; }
    public int x { get; set; }
    public int y { get; set; }
    public int w { get; set; }
    public int h { get; set; }
    public string key { get; set; }
    public bool sameOwner { get; set; }
  }
  const uint LEFTDOWN = 0x0002, LEFTUP = 0x0004, RIGHTDOWN = 0x0008, RIGHTUP = 0x0010, WHEEL = 0x0800, HWHEEL = 0x1000;
  const uint KEYUP = 0x0002, UNICODE = 0x0004;
  static int botUntil;
  static volatile bool running = true;
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT {
    public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo;
  }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT {
    public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo;
  }
  [StructLayout(LayoutKind.Sequential)] public struct HARDWAREINPUT {
    public uint uMsg; public ushort wParamL; public ushort wParamH;
  }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
    [FieldOffset(0)] public HARDWAREINPUT hi;
  }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion u; }
  public static void Arm() {
    try { SetProcessDpiAwareness(2); } catch { SetProcessDPIAware(); }
    new Thread(Poll) { IsBackground = true }.Start();
  }
  static void Poll() {
    int[] keys = new int[] { 8,9,13,27,32,46,48,49,50,51,52,53,54,55,56,57,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90 };
    while (running) {
      Thread.Sleep(40);
      if (Environment.TickCount < botUntil) continue;
      int[] buttons = new int[] { 1, 2 };
      bool clicked = false;
      foreach (int vk in buttons) {
        if ((GetAsyncKeyState(vk) & 0x8000) != 0) { Write("{\"event\":\"user\",\"kind\":\"click\"}"); botUntil = Environment.TickCount + 400; clicked = true; break; }
      }
      if (clicked) continue;
      foreach (int vk in keys) {
        if ((GetAsyncKeyState(vk) & 0x8000) != 0) { Write("{\"event\":\"user\",\"kind\":\"key\"}"); botUntil = Environment.TickCount + 400; break; }
      }
    }
  }
  public static void Grace(int ms) { botUntil = Environment.TickCount + ms; }
  public static void Move(int x, int y) { Grace(120); SetCursorPos(x, y); }
  public static void Click(string button, int count) {
    Grace(200);
    uint down = button == "right" ? RIGHTDOWN : LEFTDOWN;
    uint up = button == "right" ? RIGHTUP : LEFTUP;
    for (int i = 0; i < count; i++) { mouse_event(down, 0, 0, 0, UIntPtr.Zero); mouse_event(up, 0, 0, 0, UIntPtr.Zero); }
  }
  public static void Wheel(int dx, int dy) {
    Grace(240);
    WheelAxis(WHEEL, dy);
    WheelAxis(HWHEEL, dx);
  }
  static void WheelAxis(uint flag, int delta) {
    if (delta == 0) return;
    int sign = delta > 0 ? 1 : -1;
    int left = Math.Abs(delta);
    while (left > 0) {
      int step = left > 120 ? 120 : left;
      mouse_event(flag, 0, 0, unchecked((uint)(sign * step)), UIntPtr.Zero);
      left -= step;
      Thread.Sleep(16);
    }
  }
  static string dragCancel = "";
  public static void WatchDrag(string cancel) { dragCancel = cancel ?? ""; }
  static bool DragStopped() {
    return !running || (dragCancel.Length > 0 && System.IO.File.Exists(dragCancel));
  }
  public static void DragPath(string path) {
    var parts = path.Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries);
    if (parts.Length == 0) return;
    var first = parts[0].Split(',');
    int sx = int.Parse(first[0]), sy = int.Parse(first[1]);
    int[] xs = new int[parts.Length];
    int[] ys = new int[parts.Length];
    for (int i = 0; i < parts.Length; i++) {
      var xy = parts[i].Split(',');
      xs[i] = int.Parse(xy[0]);
      ys[i] = int.Parse(xy[1]);
    }
    if (DragStopped()) throw new Exception("drag cancelled");
    Move(sx, sy);
    Grace(parts.Length * 16 + 200);
    try {
      dragHeld = true;
      mouse_event(LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
      for (int i = 0; i < xs.Length; i++) {
        if (DragStopped()) throw new Exception("drag cancelled");
        SetCursorPos(xs[i], ys[i]);
        Thread.Sleep(8);
      }
    } finally {
      mouse_event(LEFTUP, 0, 0, 0, UIntPtr.Zero);
      dragHeld = false;
    }
  }
  static volatile bool dragHeld;
  public static void ReleaseInput(bool force) {
    if (dragHeld || force) mouse_event(LEFTUP, 0, 0, 0, UIntPtr.Zero);
    dragHeld = false;
  }
  public static string WindowTitleOf(IntPtr h) {
    if (h == IntPtr.Zero) return "";
    var text = new StringBuilder(512);
    GetWindowText(h, text, text.Capacity);
    return text.ToString();
  }
  public static IntPtr TopAppWindow(int ignorePid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      if (ignorePid > 0 && pid == (uint)ignorePid) return true;
      string title = WindowTitleOf(h).Trim();
      if (title.Length == 0 || title == "Default IME" || title == "MSCTFIME UI" || title == "Program Manager") return true;
      var cls = new StringBuilder(256);
      GetClassName(h, cls, cls.Capacity);
      string kind = cls.ToString();
      if (kind == "Shell_TrayWnd" || kind == "Progman" || kind == "WorkerW" || kind == "Windows.UI.Core.CoreWindow" || kind.StartsWith("IME") || kind == "tooltips_class32" || kind.StartsWith("GDI+")) return true;
      RECT r;
      GetWindowRect(h, out r);
      if ((r.Right - r.Left) < 80 || (r.Bottom - r.Top) < 40) return true;
      found = h;
      return false;
    }, IntPtr.Zero);
    return found;
  }
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr h, out long created, out long exited, out long kernel, out long user);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, uint flags, StringBuilder name, ref int size);
  class ProcInfo { public string Name; public long Started; public int At; }
  static Dictionary<uint, ProcInfo> procs = new Dictionary<uint, ProcInfo>();
  static ProcInfo ProcOf(uint pid) {
    ProcInfo info;
    int now = Environment.TickCount;
    if (procs.TryGetValue(pid, out info) && unchecked(now - info.At) < 2000) return info;
    info = new ProcInfo { Name = "", Started = 0, At = now };
    IntPtr h = OpenProcess(0x1000, false, pid);
    if (h != IntPtr.Zero) {
      try {
        long created, exited, kernel, user;
        if (GetProcessTimes(h, out created, out exited, out kernel, out user)) info.Started = created;
        var path = new StringBuilder(1024);
        int size = path.Capacity;
        if (QueryFullProcessImageName(h, 0, path, ref size)) {
          string full = path.ToString();
          string leaf = full.Substring(full.LastIndexOf('\\') + 1);
          info.Name = leaf.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ? leaf.Substring(0, leaf.Length - 4) : leaf;
        }
      } finally { CloseHandle(h); }
    }
    if (info.Name.Length == 0 && pid > 0) {
      try {
        using (var p = System.Diagnostics.Process.GetProcessById((int)pid)) info.Name = p.ProcessName;
      } catch { }
    }
    if (procs.Count > 256) procs.Clear();
    procs[pid] = info;
    return info;
  }
  static string ClassOf(IntPtr h) {
    var cls = new StringBuilder(256);
    GetClassName(h, cls, cls.Capacity);
    return cls.ToString();
  }
  static uint OwnerPid(IntPtr h) {
    uint pid = 0;
    if (h != IntPtr.Zero) GetWindowThreadProcessId(h, out pid);
    return pid;
  }
  static Dictionary<long, uint> hosted = new Dictionary<long, uint>();
  // UWP windows are framed by ApplicationFrameHost; the app owns a child CoreWindow.
  static uint AppPid(IntPtr h) {
    uint owner = OwnerPid(h);
    if (owner == 0 || !string.Equals(ProcOf(owner).Name, "ApplicationFrameHost", StringComparison.OrdinalIgnoreCase)) return owner;
    uint found = 0;
    EnumChildWindows(h, delegate (IntPtr c, IntPtr l) {
      uint p = OwnerPid(c);
      if (p != 0 && p != owner && ClassOf(c) == "Windows.UI.Core.CoreWindow") { found = p; return false; }
      return true;
    }, IntPtr.Zero);
    long id = h.ToInt64();
    if (found != 0) {
      if (hosted.Count > 64) hosted.Clear();
      hosted[id] = found;
      return found;
    }
    uint known;
    return hosted.TryGetValue(id, out known) ? known : owner;
  }
  public class WindowIdentity {
    public string title { get; set; }
    public string key { get; set; }
    public int pid { get; set; }
    public string app { get; set; }
  }
  static string KeyOf(IntPtr h) {
    if (h == IntPtr.Zero) return "";
    uint owner = OwnerPid(h);
    return h.ToInt64() + "|" + owner + "|" + ProcOf(owner).Started;
  }
  public static WindowIdentity Identify(IntPtr h) {
    if (h == IntPtr.Zero) return new WindowIdentity { title = "", key = "", pid = 0, app = "" };
    uint app = AppPid(h);
    return new WindowIdentity { title = WindowTitleOf(h).Trim(), key = KeyOf(h), pid = (int)app, app = ProcOf(app).Name };
  }
  public static string AppName(int pid) { return pid > 0 ? ProcOf((uint)pid).Name : ""; }
  // The one window that titles, identity and control listings all describe.
  public static IntPtr FrontHandle(int ignorePid) {
    IntPtr handle = GetForegroundWindow();
    if (handle != IntPtr.Zero) {
      uint pid = OwnerPid(handle);
      if ((ignorePid <= 0 || pid != (uint)ignorePid) && WindowTitleOf(handle).Trim().Length > 0) return handle;
    }
    return TopAppWindow(ignorePid);
  }
  public static string FrontTitle(int ignorePid) {
    return WindowTitleOf(FrontHandle(ignorePid)).Trim();
  }
  public static IntPtr ActiveAppWindow(int ignorePid, out int outPid, out string outTitle) {
    IntPtr front = FrontHandle(ignorePid);
    outPid = front != IntPtr.Zero ? (int)AppPid(front) : 0;
    outTitle = WindowTitleOf(front).Trim();
    return front;
  }
  static IntPtr RootOwner(IntPtr h) {
    IntPtr owner = GetAncestor(h, 3);
    return owner == IntPtr.Zero ? h : owner;
  }
  static bool OwnedBy(IntPtr h, IntPtr target) {
    for (int i = 0; h != IntPtr.Zero && i < 16; i++) {
      if (h == target) return true;
      h = GetWindow(h, 4);
    }
    return false;
  }
  static bool SameOwner(IntPtr root, IntPtr front) {
    if (root == IntPtr.Zero || front == IntPtr.Zero) return false;
    if (root == front) return true;
    IntPtr a = RootOwner(root), b = RootOwner(front);
    if (a == b || OwnedBy(root, front) || OwnedBy(root, b) || OwnedBy(front, root) || OwnedBy(front, a)) return true;
    uint pid, frontPid;
    uint thread = GetWindowThreadProcessId(root, out pid);
    uint frontThread = GetWindowThreadProcessId(front, out frontPid);
    if (pid == 0 || pid != frontPid) return false;
    // Menus and dropdowns often have no owner handle. They live on the owner's UI thread.
    if (thread != frontThread || GetWindow(root, 4) != IntPtr.Zero) return false;
    string kind = ClassOf(root);
    if (kind == "#32768" || kind == "ComboLBox" || kind == "DropDown" || kind == "SysShadow" || kind == "Xaml_WindowedPopupClass" || kind == "Microsoft.UI.Content.PopupWindowSiteBridge") return true;
    uint style = unchecked((uint)GetWindowLong(root, -16));
    uint ex = unchecked((uint)GetWindowLong(root, -20));
    bool popup = (style & 0x80000000u) != 0 && (style & 0x00C00000u) != 0x00C00000u;
    bool transient = (ex & 0x80u) != 0 || (ex & 0x08000000u) != 0;
    return popup && transient && (ex & 0x40000u) == 0 && WindowTitleOf(root).Trim().Length == 0;
  }
  public static PointWindowInfo InspectPoint(int x, int y, int ignorePid) {
    return InspectAgainst(x, y, ignorePid, FrontHandle(ignorePid));
  }
  public class PointSample { public PointWindowInfo window { get; set; } }
  public static PointSample[] InspectPoints(string path, int ignorePid) {
    IntPtr front = FrontHandle(ignorePid);
    var into = new List<PointSample>();
    foreach (string part in path.Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries)) {
      var xy = part.Split(',');
      into.Add(new PointSample { window = InspectAgainst(int.Parse(xy[0]), int.Parse(xy[1]), ignorePid, front) });
    }
    return into.ToArray();
  }
  static PointWindowInfo InspectAgainst(int x, int y, int ignorePid, IntPtr front) {
    IntPtr raw = WindowFromPoint(new POINT { X = x, Y = y });
    if (raw == IntPtr.Zero) return null;
    IntPtr root = GetAncestor(raw, 2);
    if (root == IntPtr.Zero) root = raw;
    uint pid;
    GetWindowThreadProcessId(root, out pid);
    string title = WindowTitleOf(root).Trim();
    uint appPid = AppPid(root);
    string app = ProcOf(appPid).Name;
    bool isSelf = ignorePid > 0 && pid == (uint)ignorePid;
    bool isDisabled = !isSelf && !IsWindowEnabled(root);
    string blocker = "";
    if (isDisabled) {
      EnumWindows(delegate (IntPtr h, IntPtr l) {
        if (!IsWindowVisible(h) || !IsWindowEnabled(h)) return true;
        uint p;
        GetWindowThreadProcessId(h, out p);
        if (p != pid || h == root) return true;
        string t = WindowTitleOf(h).Trim();
        if (t.Length == 0 || t == "Default IME" || t == "MSCTFIME UI") return true;
        blocker = t;
        return false;
      }, IntPtr.Zero);
      if (blocker.Length == 0) blocker = WindowTitleOf(front).Trim();
    }
    RECT box;
    GetWindowRect(root, out box);
    return new PointWindowInfo { pid = (int)appPid, title = title, app = app, self = isSelf, disabled = isDisabled, blocker = blocker,
      x = box.Left, y = box.Top, w = box.Right - box.Left, h = box.Bottom - box.Top,
      key = KeyOf(root), sameOwner = !isSelf && SameOwner(root, front) };
  }
  public static IntPtr RootAt(int x, int y, out int outPid, out string outTitle) {
    outPid = 0;
    outTitle = "";
    IntPtr raw = WindowFromPoint(new POINT { X = x, Y = y });
    if (raw == IntPtr.Zero) return IntPtr.Zero;
    IntPtr root = GetAncestor(raw, 2);
    if (root == IntPtr.Zero) root = raw;
    outPid = (int)AppPid(root);
    outTitle = WindowTitleOf(root).Trim();
    return root;
  }
  public static int[] BoundsOf(IntPtr h) {
    RECT r;
    if (h == IntPtr.Zero || !GetWindowRect(h, out r)) return new int[] { 0, 0, 0, 0 };
    return new int[] { r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top };
  }
  public static void Type(string text) {
    Grace(text.Length * 20 + 250);
    var list = new List<INPUT>();
    foreach (char ch in text) { list.Add(KeyChar(ch, false)); list.Add(KeyChar(ch, true)); }
    if (list.Count > 0) {
      uint sent = SendInput((uint)list.Count, list.ToArray(), Marshal.SizeOf(typeof(INPUT)));
      if (sent != (uint)list.Count) throw new Exception("SendInput typed " + sent + " of " + list.Count);
    }
  }
  static INPUT KeyChar(char ch, bool up) {
    INPUT input = new INPUT();
    input.type = 1;
    input.u.ki.wScan = ch;
    input.u.ki.dwFlags = UNICODE | (up ? KEYUP : 0);
    return input;
  }
  public static void Key(string[] tokens) {
    Grace(250);
    byte[] mods = Mods(tokens);
    byte key = KeyByte(tokens[tokens.Length - 1]);
    foreach (byte mod in mods) keybd_event(mod, 0, 0, UIntPtr.Zero);
    if (key != 0) { keybd_event(key, 0, 0, UIntPtr.Zero); keybd_event(key, 0, KEYUP, UIntPtr.Zero); }
    for (int i = mods.Length - 1; i >= 0; i--) keybd_event(mods[i], 0, KEYUP, UIntPtr.Zero);
  }
  static byte[] Mods(string[] tokens) {
    var list = new List<byte>();
    for (int i = 0; i < tokens.Length - 1; i++) {
      if (tokens[i] == "ctrl") list.Add(0x11);
      else if (tokens[i] == "shift") list.Add(0x10);
      else if (tokens[i] == "alt") list.Add(0x12);
      else if (tokens[i] == "meta") list.Add(0x5B);
    }
    return list.ToArray();
  }
  static byte KeyByte(string token) {
    switch (token) {
      case "enter": case "return": return 0x0D;
      case "tab": return 0x09;
      case "escape": case "esc": return 0x1B;
      case "backspace": return 0x08;
      case "delete": return 0x2E;
      case "space": return 0x20;
      case "left": return 0x25;
      case "up": return 0x26;
      case "right": return 0x27;
      case "down": return 0x28;
      case "home": return 0x24;
      case "end": return 0x23;
      case "pageup": return 0x21;
      case "pagedown": return 0x22;
    }
    if (token.Length == 1) {
      char c = char.ToUpperInvariant(token[0]);
      if (c >= 'A' && c <= 'Z') return (byte)c;
      if (c >= '0' && c <= '9') return (byte)c;
    }
    if (token.Length >= 2 && token[0] == 'f') {
      int n;
      if (int.TryParse(token.Substring(1), out n) && n >= 1 && n <= 12) return (byte)(0x6F + n);
    }
    return 0;
  }
  public static void Release() {
    running = false;
    keybd_event(0x11, 0, KEYUP, UIntPtr.Zero);
    keybd_event(0x10, 0, KEYUP, UIntPtr.Zero);
    keybd_event(0x12, 0, KEYUP, UIntPtr.Zero);
    keybd_event(0x5B, 0, KEYUP, UIntPtr.Zero);
    mouse_event(LEFTUP, 0, 0, 0, UIntPtr.Zero);
    mouse_event(RIGHTUP, 0, 0, 0, UIntPtr.Zero);
  }
  public static bool FocusHandle(IntPtr h) {
    if (h == IntPtr.Zero) throw new Exception("window has no handle");
    Grace(300);
    if (IsIconic(h)) ShowWindow(h, 9);
    else if (!IsWindowVisible(h)) ShowWindow(h, 5);
    if (GetForegroundWindow() == h) return true;
    IntPtr fg = GetForegroundWindow();
    uint curThread = GetCurrentThreadId();
    uint fgPid = 0;
    uint targetPid = 0;
    uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out fgPid) : 0;
    uint targetThread = GetWindowThreadProcessId(h, out targetPid);
    bool attachedFg = false;
    bool attachedTarget = false;
    try {
      if (fgThread != 0 && fgThread != curThread) attachedFg = AttachThreadInput(curThread, fgThread, true);
      if (targetThread != 0 && targetThread != curThread && targetThread != fgThread) attachedTarget = AttachThreadInput(curThread, targetThread, true);
      SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040);
      SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040);
      BringWindowToTop(h);
      SetForegroundWindow(h);
      if (GetForegroundWindow() != h) {
        keybd_event(0x12, 0, 0, UIntPtr.Zero);
        SetForegroundWindow(h);
        keybd_event(0x12, 0, KEYUP, UIntPtr.Zero);
      }
    } finally {
      if (attachedTarget) AttachThreadInput(curThread, targetThread, false);
      if (attachedFg) AttachThreadInput(curThread, fgThread, false);
    }
    return GetForegroundWindow() == h;
  }
  public static void Focus(int pid) {
    var proc = System.Diagnostics.Process.GetProcessById(pid);
    if (proc.MainWindowHandle != IntPtr.Zero) {
      FocusHandle(proc.MainWindowHandle);
      return;
    }
    string restored = RestoreProcessWindow(new int[] { pid });
    if (restored.Length == 0) throw new Exception("window has no handle");
  }
  // Apps minimized to the tray (OBS, Discord, Steam) keep a hidden main window and
  // have no MainWindowHandle, so launching them again only shows "already running".
  public static IntPtr LastRestored;
  public static string RestoreProcessWindow(int[] pids) {
    var wanted = new HashSet<uint>();
    foreach (int p in pids) wanted.Add((uint)p);
    IntPtr best = IntPtr.Zero;
    long bestScore = -1;
    string bestTitle = "";
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      if (!wanted.Contains(pid)) return true;
      var title = new StringBuilder(512);
      GetWindowText(h, title, title.Capacity);
      string text = title.ToString();
      if (text.Length == 0 || text == "Default IME" || text == "MSCTFIME UI") return true;
      var cls = new StringBuilder(256);
      GetClassName(h, cls, cls.Capacity);
      string kind = cls.ToString();
      if (kind.StartsWith("IME") || kind == "tooltips_class32" || kind.StartsWith("GDI+")) return true;
      RECT r;
      GetWindowRect(h, out r);
      long score = Math.Max(0L, (long)(r.Right - r.Left)) * Math.Max(0L, (long)(r.Bottom - r.Top));
      if (IsWindowVisible(h)) score += 1;
      if (score > bestScore) { bestScore = score; best = h; bestTitle = text; }
      return true;
    }, IntPtr.Zero);
    LastRestored = best;
    if (best == IntPtr.Zero) return "";
    ShowWindow(best, 5);
    FocusHandle(best);
    return bestTitle;
  }
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
  [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr dst, int x, int y, int w, int h, IntPtr src, int sx, int sy, uint rop);
  [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc, ref BITMAPINFOHEADER info, uint usage, out IntPtr bits, IntPtr section, uint offset);
  [DllImport("gdi32.dll")] static extern bool GdiFlush();
  [StructLayout(LayoutKind.Sequential)] struct BITMAPINFOHEADER {
    public int size; public int width; public int height; public short planes; public short bitCount;
    public int compression; public int sizeImage; public int xPels; public int yPels; public int clrUsed; public int clrImportant;
  }
  static byte[] frameBytes;
  public static int FrameWidth;
  public static int FrameHeight;
  public static byte[] Frame { get { return frameBytes; } }
  public static string FrameId = "";
  public static void RequireFrame(string id) {
    if (FrameWidth <= 0 || FrameId.Length == 0) throw new Exception("no captured frame");
    if (id != FrameId) throw new Exception("captured frame mismatch");
  }
  public const int CropPad = 24;
  public static int CropWidth(int w) { return Math.Max(w + CropPad * 2, 96); }
  public static int CropHeight(int h) { return Math.Max(h + CropPad * 2, 96); }
  // Windows OCR rejects tiny bitmaps and clips glyphs on the edge, so pad with the corner color.
  public static byte[] CropFrame(string id, int x, int y, int w, int h) {
    RequireFrame(id);
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > FrameWidth || y + h > FrameHeight) throw new Exception("bad frame region");
    int cw = CropWidth(w), ch = CropHeight(h);
    var into = new byte[cw * ch * 4];
    int corner = (y * FrameWidth + x) * 4;
    for (int i = 0; i < into.Length; i += 4) {
      into[i] = frameBytes[corner]; into[i + 1] = frameBytes[corner + 1]; into[i + 2] = frameBytes[corner + 2]; into[i + 3] = 255;
    }
    for (int row = 0; row < h; row++) {
      Buffer.BlockCopy(frameBytes, ((y + row) * FrameWidth + x) * 4, into, ((row + CropPad) * cw + CropPad) * 4, w * 4);
    }
    return into;
  }
  /** Save top-down BGRA pixels of the given physical rectangle. */
  public static void Grab(int x, int y, int w, int h, string path) {
    FrameWidth = 0;
    FrameId = "";
    if (w <= 0 || h <= 0 || w > 16384 || h > 16384) throw new Exception("bad capture size");
    IntPtr screen = GetDC(IntPtr.Zero);
    if (screen == IntPtr.Zero) throw new Exception("screen is unavailable");
    IntPtr mem = IntPtr.Zero, dib = IntPtr.Zero, old = IntPtr.Zero;
    try {
      mem = CreateCompatibleDC(screen);
      var info = new BITMAPINFOHEADER();
      info.size = 40; info.width = w; info.height = -h; info.planes = 1; info.bitCount = 32;
      IntPtr bits;
      dib = CreateDIBSection(screen, ref info, 0, out bits, IntPtr.Zero, 0);
      if (dib == IntPtr.Zero) throw new Exception("could not allocate capture");
      old = SelectObject(mem, dib);
      if (!BitBlt(mem, 0, 0, w, h, screen, x, y, 0x00CC0020)) throw new Exception("screen capture failed");
      GdiFlush();
      int length = w * h * 4;
      if (frameBytes == null || frameBytes.Length != length) frameBytes = new byte[length];
      Marshal.Copy(bits, frameBytes, 0, length);
      bool blank = true;
      for (int i = 0; i < length; i += 4) {
        frameBytes[i + 3] = 255;
        if (blank && (frameBytes[i] | frameBytes[i + 1] | frameBytes[i + 2]) != 0) blank = false;
      }
      if (blank) throw new Exception("screen capture was blank");
      System.IO.File.WriteAllBytes(path, frameBytes);
      FrameWidth = w;
      FrameHeight = h;
      beforeTiles = TilesOf(frameBytes, w, h);
    } finally {
      if (old != IntPtr.Zero) SelectObject(mem, old);
      if (dib != IntPtr.Zero) DeleteObject(dib);
      if (mem != IntPtr.Zero) DeleteDC(mem);
      ReleaseDC(IntPtr.Zero, screen);
    }
  }
  static int[] TilesOf(byte[] px, int w, int h) {
    var tiles = new int[32 * 18];
    for (int r = 0; r < 18; r++) {
      for (int c = 0; c < 32; c++) {
        int sum = 0;
        for (int j = 0; j < 4; j++) {
          int py = (r * h / 18) + (j * h / 72);
          for (int i = 0; i < 4; i++) {
            int at = (py * w + (c * w / 32) + (i * w / 128)) * 4;
            sum += px[at + 2] * 3 + px[at + 1] * 6 + px[at];
          }
        }
        tiles[r * 32 + c] = sum / 160;
      }
    }
    return tiles;
  }
  static int[] Tiles(int x, int y, int w, int h) {
    IntPtr screen = GetDC(IntPtr.Zero);
    if (screen == IntPtr.Zero) throw new Exception("screen is unavailable");
    IntPtr mem = IntPtr.Zero, dib = IntPtr.Zero, old = IntPtr.Zero;
    try {
      mem = CreateCompatibleDC(screen);
      var info = new BITMAPINFOHEADER();
      info.size = 40; info.width = w; info.height = -h; info.planes = 1; info.bitCount = 32;
      IntPtr bits;
      dib = CreateDIBSection(screen, ref info, 0, out bits, IntPtr.Zero, 0);
      if (dib == IntPtr.Zero) throw new Exception("could not allocate capture");
      old = SelectObject(mem, dib);
      if (!BitBlt(mem, 0, 0, w, h, screen, x, y, 0x00CC0020)) throw new Exception("screen capture failed");
      GdiFlush();
      var tiles = new int[32 * 18];
      for (int r = 0; r < 18; r++) {
        for (int c = 0; c < 32; c++) {
          int sum = 0;
          for (int j = 0; j < 4; j++) {
            int py = (r * h / 18) + (j * h / 72);
            for (int i = 0; i < 4; i++) {
              int px = (c * w / 32) + (i * w / 128);
              int v = Marshal.ReadInt32(bits, (py * w + px) * 4);
              sum += ((v >> 16) & 255) * 3 + ((v >> 8) & 255) * 6 + (v & 255);
            }
          }
          tiles[r * 32 + c] = sum / 160;
        }
      }
      return tiles;
    } finally {
      if (old != IntPtr.Zero) SelectObject(mem, old);
      if (dib != IntPtr.Zero) DeleteObject(dib);
      if (mem != IntPtr.Zero) DeleteDC(mem);
      ReleaseDC(IntPtr.Zero, screen);
    }
  }
  static int Moved(int[] a, int[] b) {
    int n = 0;
    for (int i = 0; i < a.Length; i++) if (Math.Abs(a[i] - b[i]) > 3) n++;
    return n;
  }
  static int[] beforeTiles;
  /** Wait for the screen to react and then hold still. */
  public static string Settle(int x, int y, int w, int h, int maxMs) {
    var clock = System.Diagnostics.Stopwatch.StartNew();
    int[] start = beforeTiles != null && FrameWidth == w && FrameHeight == h ? beforeTiles : null;
    beforeTiles = null;
    int[] last = Tiles(x, y, w, h);
    bool changed = start == null || Moved(start, last) > 3;
    long still = clock.ElapsedMilliseconds;
    while (clock.ElapsedMilliseconds < maxMs) {
      Thread.Sleep(40);
      int[] now = Tiles(x, y, w, h);
      long t = clock.ElapsedMilliseconds;
      if (start != null && !changed && Moved(start, now) > 3) { changed = true; still = t; }
      if (Moved(last, now) > 2) still = t;
      last = now;
      if (changed && t - still >= 120) return "settled";
      if (!changed && t >= Math.Min(maxMs, 260)) return "unchanged";
    }
    return changed ? "moving" : "unchanged";
  }
  public static void Write(string line) { lock (typeof(HostInput)) { Console.Out.WriteLine(line); Console.Out.Flush(); } }
}
"@
} catch {
  $msg = $_.Exception.ToString()
  if ($msg.Length -gt 500) { $msg = $msg.Substring(0, 500) }
  [Console]::Out.WriteLine((@{ ok = $false; ready = $true; error = $msg } | ConvertTo-Json -Compress))
  exit 1
}
[HostInput]::Arm()
# Windows OCR is optional. Boxes come back in the image's own pixels.
$ocrError = ""
$ocrEngine = $null
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapPixelFormat, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapAlphaMode, Windows.Foundation, ContentType = WindowsRuntime]
  $script:ocrAsTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name.StartsWith("IAsyncOperation")
  })[0]
  $ocrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if (-not $ocrEngine) { $ocrError = "no OCR language is installed" }
} catch {
  $ocrError = $_.Exception.Message
}
function Get-ReadBudget {
  if ($null -eq $script:ocrDeadline) { return [int]$script:ocrBudgetMs }
  $left = [int]($script:ocrDeadline - [datetime]::UtcNow).TotalMilliseconds
  if ($left -lt 0) { return 0 }
  return $left
}
function Await-Ocr($task, [Type]$type) {
  try {
    $net = $script:ocrAsTask.MakeGenericMethod($type).Invoke($null, @($task))
    $limit = Get-ReadBudget
    if ($limit -le 0 -or -not $net.Wait($limit)) {
      try { ([Windows.Foundation.IAsyncInfo]$task).Cancel() } catch {}
      # A cancelled recognition can keep its engine busy, so the next read gets a new one.
      $script:ocrStale = $true
      throw "OCR timed out"
    }
    return $net.Result
  } catch {
    $e = $_.Exception
    while ($e.InnerException) { $e = $e.InnerException }
    throw $e.Message
  }
}
function Add-OcrLine($lines, [string]$text, $minX, $minY, $maxX, $maxY, $offX, $offY, $clip) {
  if ($maxX -le $minX -or $maxY -le $minY -or -not $text) { return }
  $x0 = [int]($minX + $offX); $y0 = [int]($minY + $offY)
  $x1 = $x0 + [int]($maxX - $minX); $y1 = $y0 + [int]($maxY - $minY)
  if ($null -ne $clip) {
    $x0 = [Math]::Max($x0, $clip[0]); $y0 = [Math]::Max($y0, $clip[1])
    $x1 = [Math]::Min($x1, $clip[2]); $y1 = [Math]::Min($y1, $clip[3])
    if ($x1 -le $x0 -or $y1 -le $y0) { return }
  }
  $row = @{ text = $text; x = $x0; y = $y0; w = $x1 - $x0; h = $y1 - $y0 }
  if ($text.Length -gt 240) {
    $row.text = $text.Substring(0, 240)
    $row.clipped = $true
    $script:ocrClipped = $true
  }
  [void]$lines.Add($row)
}
function Read-OcrLines([string]$path, [string]$frameId = "", $region = $null) {
  $stream = $null
  $bitmap = $null
  $result = $null
  $offX = 0; $offY = 0; $clip = $null
  $script:ocrClipped = $false
  if ($script:ocrStale) {
    $fresh = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if ($fresh) { $script:ocrEngine = $fresh }
    $script:ocrStale = $false
  }
  $engine = $script:ocrEngine
  try {
  if ($path -eq "@frame") {
    [HostInput]::RequireFrame($frameId)
    if ($null -ne $region) {
      $copy = [HostInput]::CropFrame($frameId, $region[0], $region[1], $region[2], $region[3])
      $frameW = [HostInput]::CropWidth($region[2])
      $frameH = [HostInput]::CropHeight($region[3])
      $offX = $region[0] - [HostInput]::CropPad
      $offY = $region[1] - [HostInput]::CropPad
      $clip = @($region[0], $region[1], ($region[0] + $region[2]), ($region[1] + $region[3]))
    } else {
      $src = [HostInput]::Frame
      $copy = New-Object byte[] $src.Length
      [Array]::Copy($src, $copy, $src.Length)
      $frameW = [HostInput]::FrameWidth
      $frameH = [HostInput]::FrameHeight
    }
    $buffer = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($copy)
    $bitmap = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer($buffer, [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, $frameW, $frameH, [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore)
    $result = Await-Ocr ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  } else {
  $file = Await-Ocr ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
  $stream = Await-Ocr ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Await-Ocr ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Await-Ocr ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $result = Await-Ocr ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  }
  $lines = New-Object System.Collections.ArrayList
  foreach ($line in $result.Lines) {
    $text = ([string]$line.Text).Trim()
    if (-not $text) { continue }
    $split = $text.Length -gt 240
    $part = ""
    $minX = 100000; $minY = 100000; $maxX = 0; $maxY = 0
    foreach ($word in $line.Words) {
      $r = $word.BoundingRect
      if ($split) {
        # Long lines become several pieces, each with the boxes of its own words.
        $piece = [string]$word.Text
        if ($part -and ($part.Length + 1 + $piece.Length) -gt 240) {
          Add-OcrLine $lines $part $minX $minY $maxX $maxY $offX $offY $clip
          $part = ""
          $minX = 100000; $minY = 100000; $maxX = 0; $maxY = 0
        }
        $part = if ($part) { "$part $piece" } else { $piece }
      }
      if ($r.X -lt $minX) { $minX = $r.X }
      if ($r.Y -lt $minY) { $minY = $r.Y }
      if (($r.X + $r.Width) -gt $maxX) { $maxX = $r.X + $r.Width }
      if (($r.Y + $r.Height) -gt $maxY) { $maxY = $r.Y + $r.Height }
    }
    if ($split) { $text = $part }
    Add-OcrLine $lines $text $minX $minY $maxX $maxY $offX $offY $clip
  }
  return $lines.ToArray()
  } finally {
    if ($bitmap) { try { $bitmap.Dispose() } catch {} }
    if ($stream) { try { $stream.Dispose() } catch {} }
  }
}
# UI Automation is optional: if it does not compile, clicks by coordinate still work.
$uiaError = ""
try {
Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Automation.Text;
public class HostFieldRead {
  public string value { get; set; }
  public string name { get; set; }
  public bool focused { get; set; }
  public bool isPassword { get; set; }
}
public class HostElement {
  public string name { get; set; }
  public string role { get; set; }
  public string scope { get; set; }
  public int x { get; set; }
  public int y { get; set; }
  public int w { get; set; }
  public int h { get; set; }
  public bool enabled { get; set; }
  public int pid { get; set; }
  public string windowTitle { get; set; }
  public string value { get; set; }
  public string toggleState { get; set; }
  public bool isPassword { get; set; }
  public bool? focused { get; set; }
  public bool? selected { get; set; }
  public bool? expanded { get; set; }
}
public class HostTextCell {
  public string text { get; set; }
  public string role { get; set; }
  public string label { get; set; }
  public string rowId { get; set; }
  public int x { get; set; }
  public int y { get; set; }
  public int w { get; set; }
  public int h { get; set; }
  public bool clipped { get; set; }
}
public class HostListing {
  public HostElement[] elements { get; set; }
  public HostTextCell[] cells { get; set; }
  public string status { get; set; }
  public string error { get; set; }
  public bool truncated { get; set; }
  public string text { get; set; }
  public HostFieldRead field { get; set; }
  public int ms { get; set; }
}
// A read on a worker thread. It never faults, so a caller can always wait with a limit.
public class HostJob {
  Task task;
  HostListing done;
  Stopwatch clock = Stopwatch.StartNew();
  static int running;
  public static HostJob Start(Func<HostListing> work) {
    var job = new HostJob();
    if (Interlocked.Increment(ref running) > 12) {
      Interlocked.Decrement(ref running);
      job.done = HostUia.Outcome("timeout", "earlier UI Automation reads are still running");
      job.task = Task.FromResult(0);
      return job;
    }
    job.task = Task.Factory.StartNew(delegate () {
      HostListing outcome;
      try { outcome = work(); }
      catch (Exception e) { outcome = HostUia.Outcome("failed", e.Message); }
      outcome.ms = (int)job.clock.ElapsedMilliseconds;
      job.done = outcome;
      Interlocked.Decrement(ref running);
    }, TaskCreationOptions.LongRunning);
    return job;
  }
  public bool Finished { get { return task.IsCompleted; } }
  public HostListing Wait(int ms) {
    if (task.Wait(Math.Max(0, ms))) return done;
    var late = HostUia.Outcome("timeout", "UI Automation timed out");
    late.ms = (int)clock.ElapsedMilliseconds;
    return late;
  }
}
public static class HostUia {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder text, int count);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string title);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X; public int Y; }

  public static HostListing Outcome(string status, string error) {
    return new HostListing { elements = new HostElement[0], cells = new HostTextCell[0], status = status, error = error ?? "", text = "" };
  }
  static string ClassOf(IntPtr h) {
    var cls = new StringBuilder(256);
    GetClassName(h, cls, cls.Capacity);
    return cls.ToString();
  }
  static bool IsWebWindow(IntPtr h) {
    string kind = ClassOf(h);
    return kind.StartsWith("Chrome_WidgetWin") || kind == "MozillaWindowClass";
  }
  static uint PidOf(IntPtr h) { uint pid = 0; if (h != IntPtr.Zero) GetWindowThreadProcessId(h, out pid); return pid; }
  static Rect BoundsOf(IntPtr h) {
    RECT r;
    if (!GetWindowRect(h, out r) || r.Right <= r.Left || r.Bottom <= r.Top) return Rect.Empty;
    return new Rect(r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top);
  }
  static string RoleOf(ControlType t) { return t == null ? "" : t.ProgrammaticName.Replace("ControlType.", ""); }
  static Condition AnyOf(params ControlType[] kinds) {
    var any = new Condition[kinds.Length];
    for (int i = 0; i < kinds.Length; i++) any[i] = new PropertyCondition(AutomationElement.ControlTypeProperty, kinds[i]);
    return new OrCondition(any);
  }
  static Condition OnScreen(Condition c) {
    return new AndCondition(c, new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
  }
  static readonly ControlType[] InteractiveKinds = new ControlType[] {
    ControlType.Button, ControlType.SplitButton, ControlType.Hyperlink, ControlType.MenuItem,
    ControlType.TabItem, ControlType.Edit, ControlType.Document, ControlType.CheckBox,
    ControlType.RadioButton, ControlType.ComboBox, ControlType.ListItem, ControlType.TreeItem, ControlType.DataItem
  };
  static readonly Condition interactive = OnScreen(AnyOf(InteractiveKinds));
  static readonly Condition secretKinds = OnScreen(new OrCondition(
    new PropertyCondition(AutomationElement.IsPasswordProperty, true),
    AnyOf(ControlType.Edit, ControlType.ComboBox, ControlType.Document, ControlType.Spinner)));
  static Condition Interactive() { return interactive; }
  static bool IsInteractive(ControlType t) { return Array.IndexOf(InteractiveKinds, t) >= 0; }
  static bool IsField(string role) { return role == "Edit" || role == "Document" || role == "ComboBox"; }
  static bool Usable(Rect r) {
    return !r.IsEmpty && !double.IsInfinity(r.X) && !double.IsInfinity(r.Y) && !double.IsNaN(r.X) && !double.IsNaN(r.Y)
      && !double.IsInfinity(r.Width) && !double.IsInfinity(r.Height) && r.Width > 0 && r.Height > 0;
  }
  static readonly Regex spaces = new Regex("\\s+");
  // Mirrors isPasswordLikeElement in host-capture.ts.
  static readonly Regex secretLabel = new Regex("pass\\s*(word|code|phrase)|\\bpwd\\b|\\bpasswd\\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
  static bool SecretLabel(string role, string name) {
    return (IsField(role) || role == "Spinner") && !string.IsNullOrEmpty(name) && secretLabel.IsMatch(name);
  }
  static string Clean(string raw) {
    if (string.IsNullOrEmpty(raw)) return "";
    var sb = new StringBuilder(raw.Length);
    for (int i = 0; i < raw.Length; i++) {
      char c = raw[i];
      if ((c >= '\uE000' && c <= '\uF8FF') || c == '\u200B' || c == '\u200C' || c == '\u200D' || c == '\uFEFF') {
        sb.Append(' ');
        continue;
      }
      if (c == '&' && i + 1 < raw.Length) {
        char next = raw[i + 1];
        if (next == '&') { sb.Append('&'); i++; continue; }
        if (char.IsLetterOrDigit(next)) continue;
      }
      sb.Append(c);
    }
    return spaces.Replace(sb.ToString(), " ").Trim();
  }
  static string ClipName(string name) { return name.Length > 120 ? name.Substring(0, 120) : name; }
  // Mirrors normalizeName in host-computer.ts. Symbol-only labels keep their literal form.
  public static string Norm(string raw) {
    string lower = ClipName(Clean(raw)).Trim().ToLowerInvariant();
    var sb = new StringBuilder(lower.Length);
    bool gap = false;
    for (int i = 0; i < lower.Length; i++) {
      int len = char.IsSurrogatePair(lower, i) ? 2 : 1;
      UnicodeCategory cat = CharUnicodeInfo.GetUnicodeCategory(lower, i);
      bool keep = cat <= UnicodeCategory.OtherLetter || cat == UnicodeCategory.DecimalDigitNumber
        || cat == UnicodeCategory.LetterNumber || cat == UnicodeCategory.OtherNumber;
      if (keep) {
        if (gap && sb.Length > 0) sb.Append(' ');
        gap = false;
        sb.Append(lower, i, len);
      } else gap = true;
      i += len - 1;
    }
    return sb.Length > 0 ? sb.ToString() : lower;
  }
  static readonly Regex trayStatus = new Regex("\\s*[-\u2013\u2014,]?\\s*([0-9]+ running windows?|pinned|running)( pinned)?\\z", RegexOptions.IgnoreCase);
  static readonly Regex tabStatus = new Regex("\\s*[-\u2013\u2014,]\\s*(high )?memory usage\\b.*\\z", RegexOptions.IgnoreCase);
  // Mirrors undecoratedName in host-computer.ts.
  static string Undecorated(string name, string role, string scope) {
    string label = ClipName(Clean(name)).Trim();
    if (scope == "taskbar") return Norm(trayStatus.Replace(label, ""));
    if (role == "TabItem") return Norm(tabStatus.Replace(label, ""));
    return Norm(label);
  }
  static string EffectiveName(string role, string name, string help, string aid) {
    string n = Clean(name);
    if (n.Length == 0 && IsField(role)) {
      string h = Clean(help);
      string a = Clean(aid);
      if (h.Length > 0) n = h;
      else if (a.Length > 0 && a.Length <= 48) n = a;
      else if (role == "Edit") n = "Text input";
    }
    return n;
  }
  static string CachedName(AutomationElement e, string role) {
    var c = e.Cached;
    string n = Clean(c.Name);
    if (n.Length > 0 || !IsField(role)) return n;
    return EffectiveName(role, "", c.HelpText, c.AutomationId);
  }
  static string LiveName(AutomationElement e, string role) {
    var c = e.Current;
    string n = Clean(c.Name);
    if (n.Length > 0 || !IsField(role)) return n;
    return EffectiveName(role, "", c.HelpText, c.AutomationId);
  }
  static CacheRequest NameCache(bool live) {
    var cache = new CacheRequest();
    cache.Add(AutomationElement.NameProperty);
    cache.Add(AutomationElement.HelpTextProperty);
    cache.Add(AutomationElement.AutomationIdProperty);
    cache.Add(AutomationElement.ControlTypeProperty);
    cache.Add(AutomationElement.BoundingRectangleProperty);
    cache.Add(AutomationElement.IsEnabledProperty);
    cache.Add(AutomationElement.IsPasswordProperty);
    cache.AutomationElementMode = live ? AutomationElementMode.Full : AutomationElementMode.None;
    return cache;
  }
  static CacheRequest FullCache() {
    var cache = NameCache(false);
    cache.Add(ValuePattern.ValueProperty);
    cache.Add(TogglePattern.ToggleStateProperty);
    cache.Add(AutomationElement.HasKeyboardFocusProperty);
    cache.Add(SelectionItemPattern.IsSelectedProperty);
    cache.Add(ExpandCollapsePattern.ExpandCollapseStateProperty);
    // Only cached properties are read later. Avoid creating live COM references
    // for hundreds of controls on every capture.
    cache.AutomationElementMode = AutomationElementMode.None;
    return cache;
  }
  static AutomationElementCollection FindCached(AutomationElement root, CacheRequest cache, TreeScope scope, Condition cond) {
    using (cache.Activate()) { return root.FindAll(scope, cond); }
  }
  static object Cached(AutomationElement e, AutomationProperty p) {
    try {
      object v = e.GetCachedPropertyValue(p, true);
      return v == AutomationElement.NotSupported ? null : v;
    } catch { return null; }
  }
  static HostElement Describe(AutomationElement e, string role, string name, Rect r, string scope, int ownerPid, string ownerTitle) {
    bool secret = e.Cached.IsPassword || SecretLabel(role, name);
    string val = "";
    string tog = "";
    if (!secret && (role == "Edit" || role == "ComboBox")) {
      try {
        object vp = e.GetCachedPropertyValue(ValuePattern.ValueProperty, true);
        if (vp != null && vp != AutomationElement.NotSupported) {
          val = Clean(vp.ToString());
          if (val.Length > 80) val = val.Substring(0, 80);
        }
      } catch { }
    }
    if (role == "Button" || role == "CheckBox" || role == "RadioButton" || role == "SplitButton") {
      try {
        object tp = e.GetCachedPropertyValue(TogglePattern.ToggleStateProperty, true);
        if (tp != null && tp != AutomationElement.NotSupported) tog = tp.ToString();
      } catch { }
    }
    bool? focused = null, selected = null, expanded = null;
    object f = Cached(e, AutomationElement.HasKeyboardFocusProperty);
    if (f is bool && (bool)f) focused = true;
    if (role == "TabItem" || role == "ListItem" || role == "RadioButton" || role == "TreeItem" || role == "DataItem") {
      object s = Cached(e, SelectionItemPattern.IsSelectedProperty);
      if (s is bool) selected = (bool)s;
    }
    object x = Cached(e, ExpandCollapsePattern.ExpandCollapseStateProperty);
    if (x is ExpandCollapseState) {
      var state = (ExpandCollapseState)x;
      if (state == ExpandCollapseState.Collapsed) expanded = false;
      else if (state == ExpandCollapseState.Expanded || state == ExpandCollapseState.PartiallyExpanded) expanded = true;
    }
    return new HostElement {
      name = ClipName(name),
      role = role,
      scope = scope,
      x = (int)r.X, y = (int)r.Y, w = (int)r.Width, h = (int)r.Height,
      enabled = e.Cached.IsEnabled,
      pid = ownerPid,
      windowTitle = ownerTitle,
      value = val,
      toggleState = tog,
      isPassword = secret,
      focused = focused,
      selected = selected,
      expanded = expanded
    };
  }
  // True when at least one more control was left out by the cap.
  static bool Collect(AutomationElement root, string scope, int ownerPid, string ownerTitle, List<HostElement> into, int cap, string wanted) {
    if (root == null) throw new Exception("window is not available");
    var found = FindCached(root, FullCache(), TreeScope.Descendants, Interactive());
    foreach (AutomationElement e in found) {
      string role = RoleOf(e.Cached.ControlType);
      string name = CachedName(e, role);
      if (name.Length == 0) continue;
      var r = e.Cached.BoundingRectangle;
      if (!Usable(r) || r.Width < 2 || r.Height < 2) continue;
      if (wanted != null && Norm(name) != wanted && Undecorated(name, role, scope) != wanted) continue;
      if (into.Count >= cap) return true;
      into.Add(Describe(e, role, name, r, scope, ownerPid, ownerTitle));
    }
    return false;
  }
  static IntPtr TrayHandle() { return FindWindow("Shell_TrayWnd", null); }
  static HostListing Gather(IntPtr front, int frontPid, string winTitle, int cap, int trayCap, string wanted, bool strict) {
    var into = new List<HostElement>();
    bool cut = false;
    if (front != IntPtr.Zero) cut = Collect(AutomationElement.FromHandle(front), "window", frontPid, winTitle ?? "", into, cap, wanted);
    IntPtr tray = TrayHandle();
    if (tray != IntPtr.Zero && tray != front) {
      try {
        if (Collect(AutomationElement.FromHandle(tray), "taskbar", 0, "", into, into.Count + trayCap, wanted)) cut = true;
      } catch {
        if (strict) throw;
        cut = true;
      }
    }
    var outcome = Outcome(cut ? "truncated" : into.Count == 0 ? "empty" : "complete", "");
    outcome.elements = into.ToArray();
    outcome.truncated = cut;
    return outcome;
  }
  public static HostListing List(IntPtr front, int frontPid, string winTitle) {
    return Gather(front, frontPid, winTitle, 500, 60, null, false);
  }
  public static HostListing FindElements(IntPtr front, int frontPid, string winTitle, string name) {
    string wanted = Norm(name);
    if (wanted.Length == 0) return Outcome("empty", "");
    return Gather(front, frontPid, winTitle, int.MaxValue / 2, int.MaxValue / 2, wanted, true);
  }
  // Every onscreen secret field, independent of the listing cap.
  public static HostListing ListMasks(IntPtr front, int frontPid, string winTitle, int ignorePid) {
    var roots = new List<IntPtr>();
    if (front != IntPtr.Zero) roots.Add(front);
    // An untitled foreground window is not the listed one, but its fields are on screen.
    IntPtr real = GetForegroundWindow();
    if (real != IntPtr.Zero && real != front && IsWindowVisible(real) && (ignorePid <= 0 || PidOf(real) != (uint)ignorePid)) {
      string kind = ClassOf(real);
      if (kind != "Shell_TrayWnd" && kind != "Progman" && kind != "WorkerW") roots.Add(real);
    }
    if (roots.Count == 0) return Outcome("empty", "");
    var into = new List<HostElement>();
    bool uncertain = false;
    foreach (IntPtr root in roots) {
    var found = FindCached(AutomationElement.FromHandle(root), NameCache(false), TreeScope.Descendants, secretKinds);
    foreach (AutomationElement e in found) {
      string role = RoleOf(e.Cached.ControlType);
      string name = CachedName(e, role);
      if (!e.Cached.IsPassword && !SecretLabel(role, name)) continue;
      var r = e.Cached.BoundingRectangle;
      if (!Usable(r)) { uncertain = true; continue; }
      int x0 = (int)Math.Floor(r.X), y0 = (int)Math.Floor(r.Y);
      into.Add(new HostElement {
        name = name.Length > 0 ? name : "Password",
        role = role,
        scope = "window",
        x = x0, y = y0, w = (int)Math.Ceiling(r.Right) - x0, h = (int)Math.Ceiling(r.Bottom) - y0,
        enabled = e.Cached.IsEnabled,
        pid = frontPid,
        windowTitle = winTitle ?? "",
        value = "",
        toggleState = "",
        isPassword = true
      });
    }
    }
    var outcome = Outcome(uncertain ? "failed" : "complete", uncertain ? "password field has no bounds" : "");
    outcome.elements = into.ToArray();
    return outcome;
  }
  public static HostJob ListAsync(IntPtr front, int frontPid, string winTitle) {
    return HostJob.Start(delegate () { return List(front, frontPid, winTitle); });
  }
  public static HostJob ListMasksAsync(IntPtr front, int frontPid, string winTitle, int ignorePid) {
    return HostJob.Start(delegate () { return ListMasks(front, frontPid, winTitle, ignorePid); });
  }
  public static HostJob FindAsync(IntPtr front, int frontPid, string winTitle, string name) {
    return HostJob.Start(delegate () { return FindElements(front, frontPid, winTitle, name); });
  }
  public static HostJob TextAsync(IntPtr front, int budgetMs) {
    return HostJob.Start(delegate () { return VisibleText(front, budgetMs); });
  }
  public static HostJob NameAtAsync(int x, int y) {
    return HostJob.Start(delegate () { var o = Outcome("complete", ""); o.text = NameAt(x, y); return o; });
  }
  public static HostJob ReadFieldAsync(IntPtr front, int ignorePid, string name, int x, int y) {
    return HostJob.Start(delegate () { var o = Outcome("complete", ""); o.field = ReadField(front, ignorePid, name, x, y); return o; });
  }

  // ---- Document identity ----
  class DocMemo {
    public AutomationElement node;
    public string rid = "";
    public string signature = "";
    public string title = "";
    public string last = "";
    public int searchedAt;
    public int missingSince;
    public bool missing;
    public bool searched;
    public bool unsure;
    public bool cold = true;
  }
  static readonly Dictionary<long, DocMemo> memos = new Dictionary<long, DocMemo>();
  static readonly Dictionary<long, HostJob> docJobs = new Dictionary<long, HostJob>();
  static readonly Dictionary<long, string> docStamps = new Dictionary<long, string>();
  static string IdOf(AutomationElement e) {
    int[] rid = e.GetRuntimeId();
    if (rid == null || rid.Length == 0) throw new Exception("no runtime id");
    var parts = new string[rid.Length];
    for (int i = 0; i < rid.Length; i++) parts[i] = rid[i].ToString();
    return string.Join(".", parts);
  }
  static List<IntPtr> Widgets(IntPtr h) {
    var into = new List<IntPtr>();
    EnumChildWindows(h, delegate (IntPtr c, IntPtr l) {
      if (IsWindowVisible(c) && ClassOf(c) == "Chrome_RenderWidgetHostHWND") into.Add(c);
      return true;
    }, IntPtr.Zero);
    return into;
  }
  static string WidgetSignature(List<IntPtr> widgets) {
    var sb = new StringBuilder();
    foreach (var c in widgets) sb.Append(c.ToInt64()).Append(',');
    return sb.ToString();
  }
  // Chromium hosts each visible page in its own child window, so the page is one step away.
  static List<AutomationElement> WidgetDocuments(List<IntPtr> widgets) {
    var hits = new List<AutomationElement>();
    var cache = WalkCache();
    foreach (var w in widgets) {
      try {
        var e = AutomationElement.FromHandle(w).GetUpdatedCache(cache);
        if (e.Cached.ControlType == ControlType.Document) { if (!e.Cached.IsOffscreen) hits.Add(e); continue; }
        bool ignored;
        hits.AddRange(Shallow(e, ControlType.Document, 40, 500, out ignored));
      } catch (ElementNotAvailableException) { }
    }
    return hits;
  }
  // The browser frame wraps pages in a placeholder document of its own.
  static bool Placeholder(AutomationElement e) {
    return e.Cached.ControlType == ControlType.Document && e.Cached.ClassName == "ContentsWebView";
  }
  static CacheRequest WalkCache() {
    var cache = new CacheRequest();
    cache.Add(AutomationElement.ControlTypeProperty);
    cache.Add(AutomationElement.BoundingRectangleProperty);
    cache.Add(AutomationElement.IsOffscreenProperty);
    cache.Add(AutomationElement.ClassNameProperty);
    cache.AutomationElementMode = AutomationElementMode.Full;
    return cache;
  }
  static bool Leafy(ControlType t) {
    return t == ControlType.List || t == ControlType.Tree || t == ControlType.DataGrid || t == ControlType.Table
      || t == ControlType.MenuBar || t == ControlType.Menu || t == ControlType.TitleBar || t == ControlType.StatusBar
      || t == ControlType.ScrollBar || t == ControlType.Text || t == ControlType.Image
      || t == ControlType.Header || (IsInteractive(t) && t != ControlType.Document);
  }
  // Breadth-first search that never descends into documents or long collections.
  static List<AutomationElement> Shallow(AutomationElement root, ControlType want, int maxNodes, int maxMs, out bool complete) {
    var hits = new List<AutomationElement>();
    var cache = WalkCache();
    var clock = Stopwatch.StartNew();
    var queue = new Queue<AutomationElement>();
    queue.Enqueue(root);
    int seen = 0;
    complete = true;
    while (queue.Count > 0) {
      if (seen >= maxNodes || clock.ElapsedMilliseconds > maxMs) { complete = false; break; }
      var parent = queue.Dequeue();
      AutomationElementCollection kids;
      try { kids = FindCached(parent, cache, TreeScope.Children, Condition.TrueCondition); }
      catch (ElementNotAvailableException) { continue; }
      foreach (AutomationElement kid in kids) {
        seen++;
        var t = kid.Cached.ControlType;
        if (Placeholder(kid)) { queue.Enqueue(kid); continue; }
        if (t == want) {
          if (!kid.Cached.IsOffscreen) hits.Add(kid);
          continue;
        }
        if (t == ControlType.Document || Leafy(t)) continue;
        if (t == ControlType.ToolBar && want != ControlType.Tab) continue;
        queue.Enqueue(kid);
      }
    }
    return hits;
  }
  static string UrlOf(AutomationElement doc) {
    object raw;
    if (!doc.TryGetCurrentPattern(ValuePattern.Pattern, out raw)) return "";
    return ((ValuePattern)raw).Current.Value ?? "";
  }
  static string SelectedTab(AutomationElement tabs) {
    object raw;
    if (tabs.TryGetCurrentPattern(SelectionPattern.Pattern, out raw)) {
      var chosen = ((SelectionPattern)raw).Current.GetSelection();
      if (chosen != null && chosen.Length > 0) return "tab:" + IdOf(chosen[0]);
    }
    var cond = new AndCondition(
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TabItem),
      new PropertyCondition(SelectionItemPattern.IsSelectedProperty, true));
    var item = tabs.FindFirst(TreeScope.Descendants, cond);
    return item == null ? "" : "tab:" + IdOf(item);
  }
  static HostListing DocResult(DocMemo memo, string value, string state) {
    if (state == "ok") { memo.last = value; memo.missing = false; }
    var o = Outcome(state, "");
    o.text = value;
    return o;
  }
  static HostListing ReadDocument(IntPtr front, string title, DocMemo memo) {
    int now = Environment.TickCount;
    bool web = IsWebWindow(front);
    var widgets = web ? Widgets(front) : new List<IntPtr>();
    string signature = WidgetSignature(widgets);
    bool same = memo.searched && memo.signature == signature && memo.title == title;
    int age = unchecked(now - memo.searchedAt);
    if (memo.node != null && same && (!web || signature.Length > 0 || age < 400)) {
      try {
        if (!memo.node.Current.IsOffscreen) {
          string again = web ? "doc:" + memo.rid + "|" + UrlOf(memo.node) : SelectedTab(memo.node);
          if (again.Length > 0) return DocResult(memo, again, "ok");
        }
      } catch (ElementNotAvailableException) { }
    } else if (memo.node == null && same && age < (memo.unsure ? 5000 : web ? 1000 : 15000)) {
      return memo.unsure ? Outcome("failed", "document search was cut short") : Missing(memo, now);
    }
    memo.node = null;
    bool complete = true;
    List<AutomationElement> hits;
    if (web) {
      hits = WidgetDocuments(widgets);
      if (hits.Count == 0) hits = Shallow(AutomationElement.FromHandle(front), ControlType.Document, 400, 1200, out complete);
      // Chromium builds its accessibility tree on the first request.
      for (int i = 0; memo.cold && hits.Count == 0 && complete && i < 3; i++) {
        Thread.Sleep(120);
        widgets = Widgets(front);
        signature = WidgetSignature(widgets);
        hits = WidgetDocuments(widgets);
        if (hits.Count == 0) hits = Shallow(AutomationElement.FromHandle(front), ControlType.Document, 400, 600, out complete);
      }
    } else hits = Shallow(AutomationElement.FromHandle(front), ControlType.Tab, 300, 1200, out complete);
    AutomationElement best = null;
    string value = "";
    if (web) {
      double area = -1;
      foreach (var hit in hits) {
        var r = hit.Cached.BoundingRectangle;
        double a = Usable(r) ? r.Width * r.Height : 0;
        if (a > area) { area = a; best = hit; }
      }
      if (best != null) {
        memo.rid = IdOf(best);
        value = "doc:" + memo.rid + "|" + UrlOf(best);
      }
    } else {
      foreach (var hit in hits) {
        value = SelectedTab(hit);
        if (value.Length > 0) { best = hit; break; }
      }
    }
    memo.node = best;
    memo.cold = false;
    memo.unsure = best == null && !complete;
    memo.signature = signature;
    memo.title = title;
    memo.searchedAt = Environment.TickCount;
    memo.searched = true;
    if (memo.unsure) return Outcome("failed", "document search was cut short");
    return best != null ? DocResult(memo, value, "ok") : Missing(memo, Environment.TickCount);
  }
  // Pages drop their document briefly while navigating.
  static HostListing Missing(DocMemo memo, int now) {
    if (memo.last.Length > 0) {
      if (!memo.missing) { memo.missing = true; memo.missingSince = now; }
      if (unchecked(now - memo.missingSince) < 1500) return Outcome("failed", "document is changing");
      memo.last = "";
      memo.missing = false;
    }
    return Outcome("none", "");
  }
  public static HostJob DocumentAsync(IntPtr front, string title) {
    if (front == IntPtr.Zero) return HostJob.Start(delegate () { return Outcome("none", ""); });
    long id = front.ToInt64();
    lock (memos) {
      HostJob busy;
      string stamp = (title ?? "") + "|" + (IsWebWindow(front) ? WidgetSignature(Widgets(front)) : "");
      if (docJobs.TryGetValue(id, out busy) && !busy.Finished) {
        string was;
        if (docStamps.TryGetValue(id, out was) && was == stamp) return busy;
      } else busy = null;
      DocMemo memo;
      if (!memos.TryGetValue(id, out memo)) {
        if (memos.Count > 48) memos.Clear();
        memo = new DocMemo();
        memos[id] = memo;
      }
      DocMemo own = memo;
      HostJob earlier = busy;
      var job = HostJob.Start(delegate () {
        if (earlier != null) earlier.Wait(3000);
        lock (own) {
          try { return ReadDocument(front, title ?? "", own); }
          catch (Exception e) { own.node = null; own.searched = false; return Outcome("failed", e.Message); }
        }
      });
      if (docJobs.Count > 48) { docJobs.Clear(); docStamps.Clear(); }
      docJobs[id] = job;
      docStamps[id] = stamp;
      return job;
    }
  }
  // How long a caller should wait for this window's document. A first answer that
  // arrives late would look like a document change, so cold lookups get longer.
  public static int DocumentBudget(IntPtr front, int left) {
    DocMemo memo;
    bool warm;
    lock (memos) { warm = memos.TryGetValue(front.ToInt64(), out memo) && (memo.searched || memo.last.Length > 0); }
    return Math.Max(0, Math.Min(left, warm ? 300 : 1500));
  }

  // ---- Visible text ----
  const int TextCap = 600;
  const int CellCap = 4000;
  const int TotalCap = 60000;
  class TextRun {
    public List<HostTextCell> cells = new List<HostTextCell>();
    public List<Rect> secrets = new List<Rect>();
    public Rect view;
    public int chars;
    public bool cut;
    public int budget;
    public Stopwatch clock = Stopwatch.StartNew();
    public bool Spent() {
      if (cut && (cells.Count >= TextCap || chars >= TotalCap)) return true;
      if (cells.Count >= TextCap || chars >= TotalCap || clock.ElapsedMilliseconds > budget) { cut = true; return true; }
      return false;
    }
    public bool Secret(Rect r) {
      foreach (var s in secrets) if (s.IntersectsWith(r)) return true;
      return false;
    }
  }
  static string Content(string raw) {
    if (string.IsNullOrEmpty(raw)) return "";
    var sb = new StringBuilder(raw.Length);
    bool any = false;
    foreach (char c in raw) {
      if ((c >= '\uE000' && c <= '\uF8FF') || c == '\uFFFC') { sb.Append(' '); continue; }
      if (!any && !char.IsWhiteSpace(c) && c != '\u200B' && c != '\u200C' && c != '\u200D' && c != '\uFEFF') any = true;
      sb.Append(c);
    }
    return any ? sb.ToString().Trim() : "";
  }
  static void AddCell(TextRun run, string text, string role, string label, Rect r, bool clipped) {
    text = Content(text);
    if (text.Length == 0 || !Usable(r)) return;
    if (run.Secret(r)) return;
    if (!run.view.IsEmpty) {
      r.Intersect(run.view);
      if (!Usable(r)) return;
    }
    if (run.cells.Count >= TextCap || run.chars >= TotalCap) { run.cut = true; return; }
    if (text.Length > CellCap) {
      int keep = char.IsHighSurrogate(text[CellCap - 1]) ? CellCap - 1 : CellCap;
      text = text.Substring(0, keep);
      clipped = true;
    }
    if (clipped) run.cut = true;
    run.chars += text.Length;
    int x0 = (int)Math.Floor(r.X), y0 = (int)Math.Floor(r.Y);
    run.cells.Add(new HostTextCell { text = text, role = role, label = label ?? "", rowId = "", clipped = clipped,
      x = x0, y = y0, w = Math.Max(1, (int)Math.Ceiling(r.Right) - x0), h = Math.Max(1, (int)Math.Ceiling(r.Bottom) - y0) });
  }
  static string[] Lines(string text) { return text.Replace("\r\n", "\n").Replace('\r', '\n').Replace('\u2028', '\n').Replace('\u2029', '\n').Split('\n'); }
  static Rect Union(Rect[] rects) {
    Rect all = Rect.Empty;
    foreach (var r in rects) if (Usable(r)) all.Union(r);
    return all;
  }
  // Returns false when the control exposes no visible text ranges.
  static bool ReadRanges(TextRun run, AutomationElement e, Rect bounds, string role, string label) {
    object raw;
    if (!e.TryGetCurrentPattern(TextPattern.Pattern, out raw)) return false;
    var ranges = ((TextPattern)raw).GetVisibleRanges();
    if (ranges == null || ranges.Length == 0) return false;
    bool any = false;
    foreach (var range in ranges) {
      if (run.Spent()) return true;
      string text = range.GetText(TotalCap + 1) ?? "";
      if (text.Trim().Length == 0) { any = true; continue; }
      bool over = text.Length > TotalCap;
      if (over) { text = text.Substring(0, TotalCap); run.cut = true; }
      var rects = range.GetBoundingRectangles() ?? new Rect[0];
      var lines = Lines(text);
      any = true;
      if (rects.Length == lines.Length) {
        for (int i = 0; i < lines.Length; i++) AddCell(run, lines[i], role, label, rects[i], over && i == lines.Length - 1);
        continue;
      }
      Rect all = Union(rects);
      if (!Usable(all)) all = bounds;
      if (lines.Length == 1 || (lines.Length == 2 && lines[1].Trim().Length == 0)) {
        AddCell(run, lines[0], role, label, all, over);
        continue;
      }
      if (!over && WalkLines(run, range, role, label)) continue;
      double each = Math.Max(1, all.Height / lines.Length);
      for (int i = 0; i < lines.Length; i++) {
        AddCell(run, lines[i], role, label, new Rect(all.X, all.Y + i * each, all.Width, each), over && i == lines.Length - 1);
      }
    }
    return any;
  }
  static bool WalkLines(TextRun run, TextPatternRange range, string role, string label) {
    var texts = new List<string>();
    var boxes = new List<Rect>();
    try {
      var cursor = range.Clone();
      cursor.MoveEndpointByRange(TextPatternRangeEndpoint.End, range, TextPatternRangeEndpoint.Start);
      for (int i = 0; i < 200; i++) {
        if (run.clock.ElapsedMilliseconds > run.budget) return false;
        var line = cursor.Clone();
        line.ExpandToEnclosingUnit(TextUnit.Line);
        if (line.CompareEndpoints(TextPatternRangeEndpoint.Start, range, TextPatternRangeEndpoint.Start) < 0)
          line.MoveEndpointByRange(TextPatternRangeEndpoint.Start, range, TextPatternRangeEndpoint.Start);
        bool last = line.CompareEndpoints(TextPatternRangeEndpoint.End, range, TextPatternRangeEndpoint.End) >= 0;
        if (last) line.MoveEndpointByRange(TextPatternRangeEndpoint.End, range, TextPatternRangeEndpoint.End);
        if (line.CompareEndpoints(TextPatternRangeEndpoint.End, cursor, TextPatternRangeEndpoint.Start) <= 0) return false;
        string t = line.GetText(CellCap + 1) ?? "";
        if (t.Trim().Length > 0) {
          Rect box = Union(line.GetBoundingRectangles() ?? new Rect[0]);
          if (!Usable(box)) return false;
          texts.Add(t);
          boxes.Add(box);
        }
        if (last) {
          if (texts.Count == 0) return false;
          for (int k = 0; k < texts.Count; k++) AddCell(run, texts[k], role, label, boxes[k], false);
          return true;
        }
        cursor.MoveEndpointByRange(TextPatternRangeEndpoint.Start, line, TextPatternRangeEndpoint.End);
        cursor.MoveEndpointByRange(TextPatternRangeEndpoint.End, line, TextPatternRangeEndpoint.End);
      }
    } catch { }
    return false;
  }
  class TextNode { public AutomationElement e; public string role; public string name; public string label; public Rect r; public bool secret; public bool drop; }
  static readonly Condition textKinds = OnScreen(new OrCondition(
    new PropertyCondition(AutomationElement.IsPasswordProperty, true),
    AnyOf(ControlType.Text, ControlType.Header, ControlType.HeaderItem, ControlType.DataItem, ControlType.ListItem,
      ControlType.Hyperlink, ControlType.Document, ControlType.Edit, ControlType.ComboBox, ControlType.Spinner,
      ControlType.Button, ControlType.SplitButton, ControlType.MenuItem, ControlType.CheckBox, ControlType.RadioButton,
      ControlType.TabItem, ControlType.TitleBar)));
  static bool Chrome(string role) {
    return role == "Button" || role == "SplitButton" || role == "MenuItem" || role == "CheckBox" || role == "RadioButton" || role == "TabItem" || role == "TitleBar";
  }
  static bool Holder(string role) { return role == "DataItem" || role == "ListItem" || role == "Header" || role == "HeaderItem" || role == "Hyperlink"; }
  static bool Inside(Rect inner, Rect outer) {
    return inner.Left >= outer.Left - 2 && inner.Top >= outer.Top - 2 && inner.Right <= outer.Right + 2 && inner.Bottom <= outer.Bottom + 2;
  }
  static string ValueOf(AutomationElement e) {
    object v = Cached(e, ValuePattern.ValueProperty);
    return v == null ? "" : v.ToString();
  }
  public static HostListing VisibleText(IntPtr front, int budgetMs) {
    if (front == IntPtr.Zero) return Outcome("empty", "");
    var run = new TextRun { view = BoundsOf(front), budget = Math.Max(50, budgetMs - Math.Min(400, budgetMs / 5)) };
    bool web = IsWebWindow(front);
    var cache = NameCache(true);
    cache.Add(ValuePattern.ValueProperty);
    var found = FindCached(AutomationElement.FromHandle(front), cache, TreeScope.Descendants, textKinds);
    var nodes = new List<TextNode>();
    foreach (AutomationElement e in found) {
      var n = new TextNode { e = e, role = RoleOf(e.Cached.ControlType), name = e.Cached.Name ?? "", r = e.Cached.BoundingRectangle };
      n.label = IsField(n.role) || n.role == "Spinner" ? CachedName(e, n.role) : "";
      n.secret = e.Cached.IsPassword || SecretLabel(n.role, n.label);
      if (n.secret) {
        if (!Usable(n.r)) return Outcome("failed", "password field has no bounds");
        run.secrets.Add(n.r);
        continue;
      }
      if (!Usable(n.r) || (!run.view.IsEmpty && !run.view.IntersectsWith(n.r))) continue;
      if (n.role == "ComboBox" || n.role == "Spinner") continue;
      nodes.Add(n);
    }
    // Children follow their container in tree order.
    for (int i = 0; i < nodes.Count; i++) {
      var n = nodes[i];
      bool chrome = Chrome(n.role), holder = Holder(n.role);
      if (!chrome && !holder) continue;
      string own = Content(n.name);
      int kids = 0, covered = 0;
      var inside = new List<TextNode>();
      for (int j = i + 1; j < nodes.Count && j < i + 200; j++) {
        var k = nodes[j];
        if (!Inside(k.r, n.r)) break;
        if (chrome) {
          // Overlapping siblings are common, so only the control's own label is dropped.
          if (k.role == "Text") {
            string inner = Content(k.name);
            if (n.role == "TitleBar" || (inner.Length > 0 && own.IndexOf(inner, StringComparison.OrdinalIgnoreCase) >= 0)) k.drop = true;
          }
          continue;
        }
        if (Chrome(k.role) || k.role == "Document") continue;
        string t = Content(k.role == "Edit" || k.name.Length == 0 ? ValueOf(k.e) : k.name);
        if (t.Length == 0) continue;
        kids++;
        covered += t.Length;
        inside.Add(k);
      }
      if (chrome || kids == 0) continue;
      if (n.role == "Hyperlink" || (kids == 1 && own.Length > 0 && inside[0].role == "Text")) {
        if (own.Length == 0) continue;
        foreach (var k in inside) if (k.role == "Text") k.drop = true;
      } else if (own.Length == 0 || covered * 2 >= own.Length) n.drop = true;
      else foreach (var k in inside) if (k.role == "Text") k.drop = true;
    }
    Rect read = Rect.Empty;
    for (int i = 0; i < nodes.Count; i++) {
      var n = nodes[i];
      if (run.Spent()) break;
      if (n.drop || Chrome(n.role)) continue;
      if (!read.IsEmpty) {
        if (Inside(n.r, read) || read.Contains(new Point(n.r.X + n.r.Width / 2, n.r.Y + n.r.Height / 2))) continue;
        read = Rect.Empty;
      }
      try {
        if (n.role == "Document") {
          int inner = 0, controls = 0;
          for (int j = i + 1; j < nodes.Count && inner < 3; j++) {
            var k = nodes[j];
            if (!Inside(k.r, n.r)) continue;
            if (Chrome(k.role)) controls++;
            else if (!k.drop && Content(k.name).Length > 0) inner++;
          }
          // Page structure keeps buttons and fields out of the transcript.
          string url = ValueOf(n.e);
          bool page = web || url.StartsWith("http:") || url.StartsWith("https:") || url.StartsWith("file:");
          if (page && (inner > 0 || controls > 0)) continue;
          if (!page && inner >= 3) continue;
          if (run.Secret(n.r)) { if (inner == 0) run.cut = true; continue; }
          int before = run.cells.Count;
          if (ReadRanges(run, n.e, n.r, "Text", "")) { if (run.cells.Count > before) read = n.r; }
          else if (inner == 0 && n.r.Width * n.r.Height > 40000) run.cut = true;
          continue;
        }
        if (n.role == "Edit") {
          string v = ValueOf(n.e);
          bool tall = n.r.Height > 60 || v.IndexOf('\n') >= 0 || v.IndexOf('\r') >= 0;
          if ((tall || v.Length == 0) && n.r.Height > 40 && ReadRanges(run, n.e, n.r, "Edit", n.label)) continue;
          if (v.Length == 0 && !tall && Cached(n.e, ValuePattern.ValueProperty) == null) { ReadRanges(run, n.e, n.r, "Edit", n.label); continue; }
          AddCell(run, v, "Edit", n.label, n.r, false);
          continue;
        }
        string text = n.name;
        if (Content(text).Length == 0 && n.role == "DataItem") text = ValueOf(n.e);
        AddCell(run, text, n.role, "", n.r, false);
      } catch (ElementNotAvailableException) { run.cut = true; }
      catch (InvalidOperationException) { run.cut = true; }
      catch (COMException) { run.cut = true; }
    }
    var outcome = Outcome(run.cut ? "truncated" : run.cells.Count == 0 ? "empty" : "complete", "");
    outcome.cells = run.cells.ToArray();
    outcome.truncated = run.cut;
    return outcome;
  }

  // ---- Named lookup ----
  class Candidate { public AutomationElement e; public string role; public Rect r; }
  static bool HasValue(AutomationElement e) {
    object raw;
    return e.TryGetCurrentPattern(ValuePattern.Pattern, out raw) || e.TryGetCurrentPattern(TextPattern.Pattern, out raw);
  }
  static bool Within(AutomationElement inner, AutomationElement outer) {
    var e = inner;
    for (int i = 0; e != null && i < 12; i++) {
      if (Automation.Compare(e, outer)) return true;
      e = TreeWalker.ControlViewWalker.GetParent(e);
    }
    return false;
  }
  public static HostFieldRead ReadField(IntPtr front, int ignorePid, string name, int x, int y) {
    AutomationElement el = null;
    string label = "";
    bool named = !string.IsNullOrEmpty(name) && Norm(name).Length > 0;
    try {
      if (named) {
        string verdict;
        el = FindNamed(front, ignorePid, name, x, y, "read", out verdict);
        if (el == null) return null;
        label = ClipName(LiveName(el, RoleOf(el.Current.ControlType)));
        if (!el.Current.IsPassword && !HasValue(el)) {
          var inner = el.FindAll(TreeScope.Descendants, OnScreen(AnyOf(ControlType.Edit, ControlType.Document)));
          if (inner.Count == 1) el = inner[0];
          else if (inner.Count > 1) {
            var focus = AutomationElement.FocusedElement;
            if (focus == null || !Within(focus, el)) return null;
            el = focus;
          } else return null;
        }
      } else {
        if (!string.IsNullOrEmpty(name)) return null;
        el = x != 0 || y != 0 ? AutomationElement.FromPoint(new Point(x, y)) : AutomationElement.FocusedElement;
      }
    } catch { return null; }
    if (el == null) return null;
    string value = "";
    bool password;
    string role;
    try {
      role = RoleOf(el.Current.ControlType);
      password = el.Current.IsPassword || SecretLabel(role, LiveName(el, role)) || SecretLabel(role, label);
    } catch { return null; }
    if (!password) {
      try {
        object raw;
        if (el.TryGetCurrentPattern(ValuePattern.Pattern, out raw)) {
          value = ((ValuePattern)raw).Current.Value ?? "";
        } else if (el.TryGetCurrentPattern(TextPattern.Pattern, out raw)) {
          value = ((TextPattern)raw).DocumentRange.GetText(-1) ?? "";
        }
      } catch { if (named) return null; }
    }
    bool focused = false;
    if (label.Length == 0) { try { label = Clean(el.Current.Name); } catch { } }
    try { focused = el.Current.HasKeyboardFocus; } catch { }
    return new HostFieldRead { value = value, name = label, focused = focused, isPassword = password };
  }
  public static string NameAt(int x, int y) {
    try {
      var e = AutomationElement.FromPoint(new System.Windows.Point(x, y));
      for (int i = 0; e != null && i < 3; i++) {
        string n = Clean(e.Current.Name);
        if (n.Length > 0) return n.Length > 120 ? n.Substring(0, 120) : n;
        e = TreeWalker.ControlViewWalker.GetParent(e);
      }
    } catch { }
    return "";
  }
  static List<Candidate> Candidates(IntPtr h, Condition cond) {
    var into = new List<Candidate>();
    if (h == IntPtr.Zero) return into;
    var found = FindCached(AutomationElement.FromHandle(h), NameCache(true), TreeScope.Descendants, cond);
    foreach (AutomationElement e in found) {
      var r = e.Cached.BoundingRectangle;
      if (!Usable(r) || r.Width < 2 || r.Height < 2) continue;
      into.Add(new Candidate { e = e, role = RoleOf(e.Cached.ControlType), r = r });
    }
    return into;
  }
  static int Rank(string role, bool typing) {
    if (typing && IsField(role)) return role == "Document" ? 1 : 0;
    if (role == "Document") return 4;
    if (role == "ListItem" || role == "TreeItem" || role == "DataItem") return 3;
    return 2;
  }
  static Point Middle(Rect r) { return new Point(r.X + r.Width / 2, r.Y + r.Height / 2); }
  // Same preference order as resolveHostActionTarget: nested copies are one control.
  static AutomationElement Choose(List<Candidate> hits, bool typing, bool atPoint, out string verdict) {
    verdict = "";
    if (hits.Count == 0) return null;
    if (hits.Count == 1) return hits[0].e;
    var pool = new List<Candidate>();
    foreach (var c in hits) if (typing ? IsField(c.role) : Rank(c.role, false) < 4) pool.Add(c);
    if (pool.Count == 0) pool = new List<Candidate>(hits);
    Candidate best = pool[0];
    foreach (var c in pool) {
      int a = Rank(c.role, typing), b = Rank(best.role, typing);
      if (a < b || (a == b && c.r.Width * c.r.Height < best.r.Width * best.r.Height)) best = c;
    }
    if (atPoint) return best.e;
    foreach (var c in pool) {
      if (c == best) continue;
      if (!c.r.Contains(Middle(best.r)) && !best.r.Contains(Middle(c.r))) { verdict = "ambiguous"; return null; }
    }
    return best.e;
  }
  static IntPtr RootUnder(int x, int y) {
    IntPtr raw = WindowFromPoint(new POINT { X = x, Y = y });
    if (raw == IntPtr.Zero) return IntPtr.Zero;
    IntPtr root = GetAncestor(raw, 2);
    return root == IntPtr.Zero ? raw : root;
  }
  static AutomationElement FindNamed(IntPtr front, int ignorePid, string name, int x, int y, string purpose, out string verdict) {
    verdict = "";
    string wanted = Norm(name);
    bool atPoint = x != 0 || y != 0;
    bool typing = purpose == "setvalue" || purpose == "read";
    var point = new Point(x, y);
    if (wanted.Length == 0) return null;
    IntPtr under = atPoint ? RootUnder(x, y) : IntPtr.Zero;
    if (under != IntPtr.Zero && ignorePid > 0 && PidOf(under) == (uint)ignorePid) under = IntPtr.Zero;
    if (atPoint) {
      // The point usually lands on a child of the named control.
      try {
        var e = under != IntPtr.Zero ? AutomationElement.FromPoint(point) : null;
        for (int i = 0; e != null && i < 8; i++) {
          var kind = e.Current.ControlType;
          if (kind == ControlType.Window) break;
          string role = RoleOf(kind);
          string n = Norm(LiveName(e, role));
          if (n.Length > 0 && n == wanted) {
            var r = e.Current.BoundingRectangle;
            if (IsInteractive(kind) && Usable(r) && r.Contains(point)) {
              // A same-named row around the control is settled by the full search below.
              if (Rank(role, typing) < 3 || (typing && IsField(role))) return e;
              break;
            }
          }
          if (kind == ControlType.Document) break;
          e = TreeWalker.ControlViewWalker.GetParent(e);
        }
      } catch (ElementNotAvailableException) { }
    }
    var scopes = new List<IntPtr>();
    IntPtr tray = TrayHandle();
    if (atPoint) {
      if (under != IntPtr.Zero) scopes.Add(under);
      if (front != IntPtr.Zero && under == IntPtr.Zero) scopes.Add(front);
    } else {
      if (front != IntPtr.Zero) scopes.Add(front);
      if (tray != IntPtr.Zero && tray != front) scopes.Add(tray);
    }
    foreach (IntPtr scope in scopes) {
      var hits = new List<Candidate>();
      foreach (var c in Candidates(scope, Interactive())) {
        if (atPoint && !c.r.Contains(point)) continue;
        string n = Norm(CachedName(c.e, c.role));
        if (n == wanted) hits.Add(c);
      }
      if (hits.Count == 0) continue;
      return Choose(hits, typing, atPoint, out verdict);
    }
    return null;
  }
  public static string Act(IntPtr front, int ignorePid, string name, string pattern, string value, int x, int y) {
    Action run = null;
    string used = "";
    try {
      string verdict;
      var el = FindNamed(front, ignorePid, name ?? "", x, y, pattern, out verdict);
      if (verdict == "ambiguous") return "ambiguous";
      if (el == null) return "fallback";
      if (!el.Current.IsEnabled) return "blocked";
      object raw;
      if (pattern == "setvalue") {
        if (!el.TryGetCurrentPattern(ValuePattern.Pattern, out raw)) return "fallback";
        var vp = (ValuePattern)raw;
        if (vp.Current.IsReadOnly) return "fallback";
        run = delegate () { vp.SetValue(value ?? ""); };
        used = "setvalue";
      } else if (pattern == "select") {
        if (!el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out raw)) return "fallback";
        var sp = (SelectionItemPattern)raw;
        run = delegate () { sp.Select(); };
        used = "select";
      } else if (el.TryGetCurrentPattern(InvokePattern.Pattern, out raw)) {
        var ip = (InvokePattern)raw;
        run = delegate () { ip.Invoke(); };
        used = "invoke";
      } else if (el.TryGetCurrentPattern(TogglePattern.Pattern, out raw)) {
        var tp = (TogglePattern)raw;
        run = delegate () { tp.Toggle(); };
        used = "invoke";
      } else if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out raw)) {
        var sp = (SelectionItemPattern)raw;
        run = delegate () { sp.Select(); };
        used = "select";
      } else return "none";
    } catch { return "fallback"; }
    try {
      run();
      return used;
    } catch { return "unknown"; }
  }
}
"@
} catch {
  $uiaError = $_.Exception.Message
}
# Scroll panes are optional and compiled apart from HostUia.
$paneError = ""
try {
Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Windows.Automation;
public class HostPane {
  public string id { get; set; }
  public string name { get; set; }
  public string role { get; set; }
  public int x { get; set; }
  public int y { get; set; }
  public int w { get; set; }
  public int h { get; set; }
  public double vPercent { get; set; }
  public double vView { get; set; }
  public double hPercent { get; set; }
  public double hView { get; set; }
}
public class HostCell {
  public string text { get; set; }
  public string role { get; set; }
  public string rowId { get; set; }
  public int x { get; set; }
  public int y { get; set; }
  public int w { get; set; }
  public int h { get; set; }
}
public static class HostPanes {
  static Dictionary<string, AutomationElement> known = new Dictionary<string, AutomationElement>();
  static string IdOf(AutomationElement e) {
    int[] rid = e.GetRuntimeId();
    var parts = new string[rid.Length];
    for (int i = 0; i < rid.Length; i++) parts[i] = rid[i].ToString();
    return string.Join(".", parts);
  }
  static string RoleOf(ControlType t) { return t.ProgrammaticName.Replace("ControlType.", ""); }
  static string Clip(string s, int n) {
    if (s == null) return "";
    s = s.Trim();
    return s.Length > n ? s.Substring(0, n) : s;
  }
  public static HostPane[] List(IntPtr front) {
    var into = new List<HostPane>();
    known = new Dictionary<string, AutomationElement>();
    if (front == IntPtr.Zero) return into.ToArray();
    var root = AutomationElement.FromHandle(front);
    var cond = new AndCondition(
      new PropertyCondition(AutomationElement.IsScrollPatternAvailableProperty, true),
      new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
    foreach (AutomationElement e in root.FindAll(TreeScope.Subtree, cond)) {
      if (into.Count >= 40) break;
      try {
        object raw;
        if (!e.TryGetCurrentPattern(ScrollPattern.Pattern, out raw)) continue;
        var sp = ((ScrollPattern)raw).Current;
        var r = e.Current.BoundingRectangle;
        if (r.IsEmpty || r.Width < 80 || r.Height < 60) continue;
        string paneKind = RoleOf(e.Current.ControlType);
        if (paneKind == "Button" || paneKind == "ComboBox" || paneKind == "ScrollBar" || paneKind == "Slider") continue;
        string id = IdOf(e);
        known[id] = e;
        into.Add(new HostPane {
          id = id, name = Clip(e.Current.Name, 120), role = RoleOf(e.Current.ControlType),
          x = (int)r.X, y = (int)r.Y, w = (int)r.Width, h = (int)r.Height,
          vPercent = sp.VerticallyScrollable ? sp.VerticalScrollPercent : -1,
          vView = sp.VerticalViewSize,
          hPercent = sp.HorizontallyScrollable ? sp.HorizontalScrollPercent : -1,
          hView = sp.HorizontalViewSize
        });
      } catch { }
    }
    return into.ToArray();
  }
  public static string Scroll(string id, double fraction, string axis) {
    AutomationElement e;
    if (!known.TryGetValue(id, out e)) return "missing";
    bool attempted = false;
    try {
      object raw;
      if (!e.TryGetCurrentPattern(ScrollPattern.Pattern, out raw)) return "unsupported";
      var pattern = (ScrollPattern)raw;
      var sp = pattern.Current;
      bool horizontal = axis == "horizontal";
      if (horizontal ? !sp.HorizontallyScrollable : !sp.VerticallyScrollable) return "fixed";
      double now = horizontal ? sp.HorizontalScrollPercent : sp.VerticalScrollPercent;
      double view = horizontal ? sp.HorizontalViewSize : sp.VerticalViewSize;
      if (view <= 0 || view >= 100) return "fixed";
      double step = fraction * view / (100 - view) * 100;
      double next = Math.Max(0, Math.Min(100, now + step));
      attempted = true;
      if (horizontal) pattern.SetScrollPercent(next, ScrollPattern.NoScroll);
      else pattern.SetScrollPercent(ScrollPattern.NoScroll, next);
      return "moved";
    } catch {
      // The pane may have moved, so the caller must not scroll again another way.
      if (attempted) throw;
      return "unsupported";
    }
  }
  public static HostCell[] Read(string id) {
    var into = new List<HostCell>();
    AutomationElement pane;
    if (!known.TryGetValue(id, out pane)) return into.ToArray();
    var bounds = pane.Current.BoundingRectangle;
    string paneRole = RoleOf(pane.Current.ControlType);
    if (paneRole == "Edit") {
      ReadText(pane, bounds, into);
      if (into.Count > 0) return into.ToArray();
    }
    var kinds = new ControlType[] {
      ControlType.Text, ControlType.DataItem, ControlType.ListItem, ControlType.TreeItem,
      ControlType.HeaderItem, ControlType.Hyperlink, ControlType.Button, ControlType.Edit, ControlType.Custom
    };
    var any = new List<Condition>();
    foreach (var kind in kinds) any.Add(new PropertyCondition(AutomationElement.ControlTypeProperty, kind));
    var cond = new AndCondition(new OrCondition(any.ToArray()),
      new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
    var cache = new CacheRequest();
    cache.Add(AutomationElement.NameProperty);
    cache.Add(AutomationElement.ControlTypeProperty);
    cache.Add(AutomationElement.BoundingRectangleProperty);
    cache.Add(AutomationElement.IsPasswordProperty);
    cache.Add(ValuePattern.ValueProperty);
    cache.AutomationElementMode = AutomationElementMode.Full;
    AutomationElementCollection found;
    using (cache.Activate()) { found = pane.FindAll(TreeScope.Descendants, cond); }
    foreach (AutomationElement e in found) {
      if (into.Count >= 800) break;
      try {
        if (e.Cached.IsPassword) continue;
        var r = e.Cached.BoundingRectangle;
        if (r.IsEmpty || r.Width < 1 || r.Height < 1 || !r.IntersectsWith(bounds)) continue;
        string role = RoleOf(e.Cached.ControlType);
        string text = Clip(e.Cached.Name, 400);
        if (role == "Edit" || (text.Length == 0 && (role == "DataItem" || role == "Custom"))) {
          object vp = e.GetCachedPropertyValue(ValuePattern.ValueProperty, true);
          if (vp != null && vp != AutomationElement.NotSupported && vp.ToString().Trim().Length > 0) text = Clip(vp.ToString(), 400);
        }
        if (text.Length == 0) continue;
        into.Add(new HostCell { text = text, role = role, rowId = "", x = (int)r.X, y = (int)r.Y, w = (int)r.Width, h = (int)r.Height });
      } catch { }
    }
    if (into.Count == 0) ReadText(pane, bounds, into);
    else if (paneRole == "Document" && into.Count < 3) {
      var text = new List<HostCell>();
      ReadText(pane, bounds, text);
      if (text.Count > into.Count) into = text;
    }
    return into.ToArray();
  }
  static void ReadText(AutomationElement pane, System.Windows.Rect bounds, List<HostCell> into) {
    try {
      if (pane.Current.IsPassword) return;
      object raw;
      if (!pane.TryGetCurrentPattern(TextPattern.Pattern, out raw)) return;
      foreach (var range in ((TextPattern)raw).GetVisibleRanges()) {
        var rects = range.GetBoundingRectangles();
        string text = range.GetText(20000) ?? "";
        if (rects.Length == 0 || text.Trim().Length == 0) continue;
        var lines = text.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n');
        double top = rects[0].Y;
        double bottom = rects[rects.Length - 1].Bottom;
        double each = Math.Max(1, (bottom - top) / Math.Max(1, lines.Length));
        for (int i = 0; i < lines.Length && into.Count < 800; i++) {
          string line = Clip(lines[i], 400);
          if (line.Length == 0) continue;
          double y = rects.Length == lines.Length ? rects[i].Y : top + i * each;
          double h = rects.Length == lines.Length ? rects[i].Height : each;
          into.Add(new HostCell { text = line, role = "Text", rowId = "", x = (int)bounds.X, y = (int)y, w = (int)bounds.Width, h = (int)Math.Max(1, h) });
        }
      }
    } catch { }
  }
}
"@
} catch {
  $paneError = $_.Exception.Message
}
[HostInput]::Write('{"ok":true,"ready":true}')
$script:helperRequestId = $null
$script:ocrBudgetMs = 8000
$script:ocrDeadline = $null
function Emit($obj) {
  if ($null -ne $script:helperRequestId) { $obj.requestId = $script:helperRequestId }
  [HostInput]::Write(($obj | ConvertTo-Json -Compress -Depth 4))
}
# People say "OBS Studio", not a full path to obs64.exe. Exact files,
# commands on PATH and URI schemes launch as given; anything else is looked up in the Start menu.
function Resolve-LaunchTarget([string]$name) {
  $name = $name.Trim()
  if ((Test-Path -LiteralPath $name) -or (Get-Command $name -ErrorAction SilentlyContinue) -or ($name -match '^[A-Za-z][A-Za-z0-9+.-]*:')) { return $name }
  $needle = [WildcardPattern]::Escape(($name -replace '\.(exe|lnk)$', '').Trim())
  $apps = @(Get-StartApps | Where-Object { $_.Name })
  $hit = @($apps | Where-Object { $_.Name -like $needle }) + @($apps | Where-Object { $_.Name -like "$needle*" }) + @($apps | Where-Object { $_.Name -like "*$needle*" }) | Select-Object -First 1
  if ($hit) { return "shell:AppsFolder\$($hit.AppID)" }
  $near = ($apps | Select-Object -First 400 | Where-Object { $_.Name.Substring(0, 1) -eq $name.Substring(0, 1) } | Select-Object -First 6 -ExpandProperty Name) -join ", "
  throw "No installed app matches '$name'." + $(if ($near) { " Apps starting with the same letter: $near." } else { "" })
}
function Find-MatchingWindow([string]$name, [int]$ignorePid = 0) {
  $clean = ($name -replace '\.(exe|lnk)$', '').Trim()
  if (-not $clean -or ($clean -match '^[A-Za-z][A-Za-z0-9+.-]*:') -or ($clean -match '[\\/]')) { return $null }
  $tokens = @($clean -split '\s+' | Where-Object { $_.Length -ge 3 -and $_ -notmatch '^(studio|app|desktop|microsoft|google|for|windows)$' })
  $procs = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -and ($ignorePid -le 0 -or $_.Id -ne $ignorePid) })
  foreach ($p in $procs) {
    if ($p.ProcessName -ieq $clean -or $p.MainWindowTitle -like "*$clean*") { return $p }
  }
  foreach ($tok in $tokens) {
    foreach ($p in $procs) {
      if ($p.ProcessName -like "*$tok*" -or $p.MainWindowTitle -match "(?i)\b$([Regex]::Escape($tok))\b") { return $p }
    }
  }
  return $null
}
function Get-TargetProcessName([string]$resolved) {
  # Start menu ids such as "{GUID}\Vendor\app.exe" name the executable too.
  $leaf = ($resolved -split '[\\/]')[-1]
  if ($leaf -match '\.exe$') { return [IO.Path]::GetFileNameWithoutExtension($leaf) }
  return ""
}
$script:launched = $null
function Set-Launched([IntPtr]$handle) {
  try {
    $id = [HostInput]::Identify($handle)
    if ($id.key) { $script:launched = @{ app = $id.app; pid = $id.pid; key = $id.key } }
  } catch {}
}
# When the exe is known, match running copies by process name: a window title such as
# a browser tab "OBS tutorial" must not count as OBS being open.
function Invoke-Launch([string]$name, [int]$ignorePid = 0) {
  $script:launched = $null
  $resolved = $null
  $resolveError = $null
  try { $resolved = Resolve-LaunchTarget $name } catch { $resolveError = $_.Exception.Message }
  $procName = if ($resolved) { Get-TargetProcessName $resolved } else { "" }
  if ($procName) {
    $running = @(Get-Process -Name $procName -ErrorAction SilentlyContinue | Where-Object { $ignorePid -le 0 -or $_.Id -ne $ignorePid })
    $shown = $running | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | Select-Object -First 1
    if ($shown) {
      Set-Launched $shown.MainWindowHandle
      [void][HostInput]::FocusHandle($shown.MainWindowHandle)
      Start-Sleep -Milliseconds 120
      return "already open; brought it to the front ($($shown.MainWindowTitle))"
    }
    if ($running.Count -gt 0) {
      $title = [HostInput]::RestoreProcessWindow([int[]]@($running | ForEach-Object { $_.Id }))
      if ($title) {
        Set-Launched ([HostInput]::LastRestored)
        Start-Sleep -Milliseconds 200
        return "was already running (hidden in the tray); brought its window back ($title)"
      }
    }
  } else {
    $existing = Find-MatchingWindow $name $ignorePid
    if ($existing) {
      Set-Launched $existing.MainWindowHandle
      [void][HostInput]::FocusHandle($existing.MainWindowHandle)
      Start-Sleep -Milliseconds 120
      return "already open; brought it to the front ($($existing.MainWindowTitle))"
    }
  }
  if (-not $resolved) { throw $resolveError }
  Start-Process -FilePath $resolved | Out-Null
  for ($i = 0; $i -lt 25; $i++) {
    Start-Sleep -Milliseconds 100
    $win = if ($procName) {
      Get-Process -Name $procName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -and ($ignorePid -le 0 -or $_.Id -ne $ignorePid) } | Select-Object -First 1
    } else { Find-MatchingWindow $name $ignorePid }
    if ($win) {
      Set-Launched $win.MainWindowHandle
      [void][HostInput]::FocusHandle($win.MainWindowHandle)
      Start-Sleep -Milliseconds 120
      return "opened ($($win.MainWindowTitle))"
    }
  }
  # Launchers hand over to another process, so their own name proves nothing.
  if ($procName -and $procName -notmatch '^(calc|wt|update|launcher|setup|rundll32|control|explorer|cmd|wscript|msiexec|.*launcher.*)$') {
    $script:launched = @{ app = $procName }
    $started = @(Get-Process -Name $procName -ErrorAction SilentlyContinue | Where-Object { $ignorePid -le 0 -or $_.Id -ne $ignorePid })
    if ($started.Count -eq 1) { $script:launched.pid = [int]$started[0].Id }
  }
  return "started; its window has not appeared yet, take a screenshot to check"
}
function Get-Identity($front, $job) {
  $id = [HostInput]::Identify($front)
  $out = @{ title = $id.title; key = $id.key; pid = $id.pid; app = $id.app; document = ""; documentState = "none" }
  if ($null -ne $job) {
    $doc = $job.Wait([HostUia]::DocumentBudget($front, (Get-ReadBudget)))
    if ($doc.status -eq "ok") { $out.document = $doc.text; $out.documentState = "ok" }
    elseif ($doc.status -ne "none") { $out.documentState = "failed" }
  }
  return $out
}
function Read-OcrOutcome([string]$path, [string]$frameId, $region) {
  if ($ocrError -or -not $ocrEngine) { return @{ status = "unavailable"; lines = @() } }
  try {
    $lines = @(Read-OcrLines $path $frameId $region)
    $status = if ($script:ocrClipped) { "truncated" } elseif ($lines.Count -eq 0) { "empty" } else { "complete" }
    return @{ status = $status; lines = $lines }
  } catch {
    $status = if ("$($_.Exception.Message)" -match "timed out") { "timeout" } else { "failed" }
    return @{ status = $status; lines = @(); error = "$($_.Exception.Message)" }
  }
}
function Emit-Listing($front, [int]$fPid, [string]$fTitle) {
  $listing = [HostUia]::ListAsync($front, $fPid, $fTitle).Wait((Get-ReadBudget))
  Emit @{ ok = $true; elements = @($listing.elements); uiaStatus = $listing.status; truncated = $listing.truncated; error = $listing.error }
}
while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  try {
    $msg = $line | ConvertFrom-Json
    $script:helperRequestId = $msg.requestId
    $script:ocrBudgetMs = 8000
    if ($null -ne $msg.deadlineMs) {
      $script:ocrBudgetMs = [int]$msg.deadlineMs
      if ($null -ne $msg.deadlineAt) {
        # Time spent queued behind other requests is already gone.
        $left = [double]$msg.deadlineAt - [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        if ($left -lt $script:ocrBudgetMs) { $script:ocrBudgetMs = [int][Math]::Max(0, $left) }
      }
    }
    $script:ocrDeadline = [datetime]::UtcNow.AddMilliseconds($script:ocrBudgetMs)
    $ignorePid = if ($null -ne $msg.ignorePid) { [int]$msg.ignorePid } else { 0 }
    switch ($msg.op) {
      "move" { [HostInput]::Move([int]$msg.x, [int]$msg.y); Emit @{ ok = $true } }
      "click" { [HostInput]::Click([string]$msg.button, [int]$msg.count); Emit @{ ok = $true } }
      "scroll" { [HostInput]::Wheel([int]$msg.dx, [int]$msg.dy); Emit @{ ok = $true } }
      "type" { [HostInput]::Type([string]$msg.text); Emit @{ ok = $true } }
      "key" { [HostInput]::Key(@($msg.tokens)); Emit @{ ok = $true } }
      "drag" {
        $encoded = (@($msg.points) | ForEach-Object { "$([int]$_.x),$([int]$_.y)" }) -join ";"
        [HostInput]::WatchDrag([string]$msg.cancel)
        [HostInput]::DragPath($encoded)
        Emit @{ ok = $true }
      }
      "windows" {
        $rows = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -and ($ignorePid -le 0 -or $_.Id -ne $ignorePid) } | ForEach-Object {
          $b = [HostInput]::BoundsOf($_.MainWindowHandle)
          @{ id = "$($_.Id)"; title = $_.MainWindowTitle; app = $_.ProcessName; x = $b[0]; y = $b[1]; w = $b[2]; h = $b[3] }
        })
        Emit @{ ok = $true; windows = $rows }
      }
      "front" { Emit @{ ok = $true; title = [HostInput]::FrontTitle($ignorePid) } }
      "identity" {
        $front = [HostInput]::FrontHandle($ignorePid)
        $docJob = $null
        if (-not $uiaError -and $front -ne [IntPtr]::Zero) { $docJob = [HostUia]::DocumentAsync($front, [HostInput]::WindowTitleOf($front).Trim()) }
        Emit @{ ok = $true; identity = (Get-Identity $front $docJob) }
      }
      "focus" { [HostInput]::Focus([int]$msg.id); Emit @{ ok = $true } }
      "launch" { $detail = Invoke-Launch ([string]$msg.target) $ignorePid; Emit @{ ok = $true; detail = "$detail"; launched = $script:launched } }
      "nameat" {
        if ($uiaError) { throw "UI Automation is unavailable: $uiaError" }
        $named = [HostUia]::NameAtAsync([int]$msg.x, [int]$msg.y).Wait((Get-ReadBudget))
        Emit @{ ok = $true; name = [string]$named.text; status = $named.status }
      }
      "readfield" {
        if ($uiaError) { throw "UI Automation is unavailable: $uiaError" }
        $front = [HostInput]::FrontHandle($ignorePid)
        $read = [HostUia]::ReadFieldAsync($front, $ignorePid, [string]$msg.name, [int]$msg.x, [int]$msg.y).Wait((Get-ReadBudget))
        Emit @{ ok = $true; field = $read.field; status = $read.status }
      }
      "uiact" {
        if ($uiaError) { Emit @{ ok = $true; detail = "fallback" }; break }
        $front = [HostInput]::FrontHandle($ignorePid)
        $used = [string][HostUia]::Act($front, $ignorePid, [string]$msg.name, [string]$msg.pattern, [string]$msg.value, [int]$msg.x, [int]$msg.y)
        Emit @{ ok = $true; detail = $used }
      }
      "windowat" {
        Emit @{ ok = $true; window = [HostInput]::InspectPoint([int]$msg.x, [int]$msg.y, $ignorePid) }
      }
      "windowsat" {
        $encoded = (@($msg.points) | ForEach-Object { "$([int]$_.x),$([int]$_.y)" }) -join ";"
        $hits = @([HostInput]::InspectPoints($encoded, $ignorePid))
        Emit @{ ok = $true; hits = $hits }
      }
      "elements" {
        if ($uiaError) { throw "UI Automation is unavailable: $uiaError" }
        $fPid = 0
        $fTitle = ""
        $front = [HostInput]::ActiveAppWindow($ignorePid, [ref]$fPid, [ref]$fTitle)
        Emit-Listing $front $fPid $fTitle
      }
      "findelements" {
        if ($uiaError) { Emit @{ ok = $true; elements = @(); status = "unavailable" }; break }
        $fPid = 0
        $fTitle = ""
        $front = [HostInput]::ActiveAppWindow($ignorePid, [ref]$fPid, [ref]$fTitle)
        $found = [HostUia]::FindAsync($front, $fPid, $fTitle, [string]$msg.name).Wait((Get-ReadBudget))
        Emit @{ ok = $true; elements = @($found.elements); status = $found.status }
      }
      "visibletext" {
        if ($uiaError) { Emit @{ ok = $true; cells = @(); status = "unavailable" }; break }
        $front = [HostInput]::FrontHandle($ignorePid)
        $seen = [HostUia]::TextAsync($front, (Get-ReadBudget)).Wait((Get-ReadBudget))
        Emit @{ ok = $true; cells = @($seen.cells); status = $seen.status; error = $seen.error }
      }
      "ocr" {
        $frameId = [string]$msg.frameId
        if ([string]$msg.path -eq "@frame") { [HostInput]::RequireFrame($frameId) }
        if ($ocrError -or -not $ocrEngine) { throw "OCR is unavailable: $ocrError" }
        $ocr = Read-OcrOutcome ([string]$msg.path) $frameId $null
        if ($ocr.status -eq "failed") { throw $ocr.error }
        Emit @{ ok = $true; lines = @($ocr.lines); ocrStatus = $ocr.status; frameId = $frameId }
      }
      "ocrregion" {
        $frameId = [string]$msg.frameId
        [HostInput]::RequireFrame($frameId)
        $ocr = Read-OcrOutcome "@frame" $frameId @([int]$msg.x, [int]$msg.y, [int]$msg.w, [int]$msg.h)
        Emit @{ ok = $true; lines = @($ocr.lines); ocrStatus = $ocr.status; frameId = $frameId }
      }
      "perceive" {
        $frameId = [string]$msg.frameId
        if ([string]$msg.path -eq "@frame") { [HostInput]::RequireFrame($frameId) }
        $fTitle = ""
        $fPid = 0
        $front = [HostInput]::ActiveAppWindow($ignorePid, [ref]$fPid, [ref]$fTitle)
        $uiaStatus = "unavailable"
        $ocrStatus = "unavailable"
        $maskStatus = "unavailable"
        $truncated = $false
        $uiaTask = $null
        $maskTask = $null
        $docJob = $null
        $reply = @{ ok = $true; frameId = $frameId }
        if (-not $uiaError) {
          $uiaTask = [HostUia]::ListAsync($front, $fPid, $fTitle)
          $maskTask = [HostUia]::ListMasksAsync($front, $fPid, $fTitle, $ignorePid)
          if ($front -ne [IntPtr]::Zero) { $docJob = [HostUia]::DocumentAsync($front, $fTitle) }
        }
        $ocrLines = @()
        if ($ocrError -or -not $ocrEngine) { $ocrStatus = "unavailable" }
        elseif (-not $msg.path) { $ocrStatus = "empty" }
        else {
          $clock = [System.Diagnostics.Stopwatch]::StartNew()
          $ocr = Read-OcrOutcome ([string]$msg.path) $frameId $null
          $ocrLines = @($ocr.lines)
          $ocrStatus = $ocr.status
          $reply.ocrMs = [int]$clock.ElapsedMilliseconds
        }
        $els = @()
        $masks = @()
        if ($null -ne $uiaTask) {
          $listing = $uiaTask.Wait((Get-ReadBudget))
          $els = @($listing.elements)
          $uiaStatus = $listing.status
          $truncated = [bool]$listing.truncated
          $reply.uiaMs = [int]$listing.ms
          $masked = $maskTask.Wait((Get-ReadBudget))
          $masks = @($masked.elements)
          $maskStatus = $masked.status
        }
        $reply.identity = Get-Identity $front $docJob
        $reply.elements = $els
        $reply.lines = $ocrLines
        $reply.title = $fTitle
        $reply.masks = $masks
        $reply.uiaStatus = $uiaStatus
        $reply.ocrStatus = $ocrStatus
        $reply.maskStatus = $maskStatus
        $reply.truncated = $truncated
        Emit $reply
      }
      "grab" {
        $fTitle = [HostInput]::FrontTitle($ignorePid)
        [HostInput]::Grab([int]$msg.x, [int]$msg.y, [int]$msg.w, [int]$msg.h, [string]$msg.path)
        [HostInput]::FrameId = [string]$msg.frameId
        Emit @{ ok = $true; title = $fTitle; frameId = [HostInput]::FrameId }
      }
      "settle" {
        $how = [HostInput]::Settle([int]$msg.x, [int]$msg.y, [int]$msg.w, [int]$msg.h, [int]$msg.ms)
        Emit @{ ok = $true; detail = $how }
      }
      "openurl" {
        $info = New-Object System.Diagnostics.ProcessStartInfo
        $info.UseShellExecute = $true
        if ($msg.browser) {
          $info.FileName = [string]$msg.browser
          $browser = ([string]$msg.browser).ToLowerInvariant()
          if ($browser -eq "chrome" -or $browser -eq "msedge" -or $browser -eq "brave") {
            $info.Arguments = "--remote-debugging-port=9222 " + [char]34 + [string]$msg.url + [char]34
          } else {
            $info.Arguments = [char]34 + [string]$msg.url + [char]34
          }
        } else {
          $info.FileName = [string]$msg.url
        }
        $proc = [System.Diagnostics.Process]::Start($info)
        if ($proc) { $proc.Dispose() }
        if ($msg.browser) {
          for ($i = 0; $i -lt 20; $i++) {
            Start-Sleep -Milliseconds 50
            $win = Get-Process -Name ([string]$msg.browser) -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | Select-Object -First 1
            if ($win) { [void][HostInput]::FocusHandle($win.MainWindowHandle); break }
          }
        }
        Emit @{ ok = $true }
      }
      "elementsat" {
        if ($uiaError) { throw "UI Automation is unavailable: $uiaError" }
        $aPid = 0
        $aTitle = ""
        $root = [HostInput]::RootAt([int]$msg.x, [int]$msg.y, [ref]$aPid, [ref]$aTitle)
        if ($ignorePid -gt 0 -and $aPid -eq $ignorePid) { Emit @{ ok = $true; elements = @(); uiaStatus = "empty" }; break }
        Emit-Listing $root $aPid $aTitle
      }
      "panes" {
        if ($paneError) { throw "Scroll panes are unavailable: $paneError" }
        $fPid = 0
        $fTitle = ""
        $front = [HostInput]::ActiveAppWindow($ignorePid, [ref]$fPid, [ref]$fTitle)
        Emit @{ ok = $true; panes = @([HostPanes]::List($front)) }
      }
      "scrollpane" {
        if ($paneError) { throw "Scroll panes are unavailable: $paneError" }
        Emit @{ ok = $true; detail = [string][HostPanes]::Scroll([string]$msg.id, [double]$msg.fraction, [string]$msg.axis) }
      }
      "readpane" {
        if ($paneError) { throw "Scroll panes are unavailable: $paneError" }
        Emit @{ ok = $true; cells = @([HostPanes]::Read([string]$msg.id)) }
      }
      "releaseinput" { [HostInput]::ReleaseInput([bool]$msg.force); Emit @{ ok = $true } }
      "release" { [HostInput]::Release(); Emit @{ ok = $true } }
      default { Emit @{ ok = $false; error = "unknown op" } }
    }
  } catch {
    Emit @{ ok = $false; error = $_.Exception.Message }
  }
}
`;

const POSIX_HELPER = String.raw`
import json, sys, subprocess, shutil, os, signal
platform = sys.platform

def on_terminate(signum, frame):
    # Unwind so an in-flight drag releases the button.
    raise SystemExit(0)

signal.signal(signal.SIGTERM, on_terminate)
last = [0.0, 0.0]
cg = None
if platform == "darwin":
    import ctypes
    cg = ctypes.cdll.LoadLibrary("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
    cf = ctypes.cdll.LoadLibrary("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    class CGPoint(ctypes.Structure):
        _fields_ = [("x", ctypes.c_double), ("y", ctypes.c_double)]
    cg.CGEventCreateMouseEvent.restype = ctypes.c_void_p
    cg.CGEventCreateMouseEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint32, CGPoint, ctypes.c_uint32]
    cg.CGEventPost.argtypes = [ctypes.c_uint32, ctypes.c_void_p]
    cg.CFRelease.argtypes = [ctypes.c_void_p]
    cg.CGEventCreateKeyboardEvent.restype = ctypes.c_void_p
    cg.CGEventCreateKeyboardEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint16, ctypes.c_bool]
    cg.CGEventKeyboardSetUnicodeString.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_void_p]
    cg.CGEventSetFlags.argtypes = [ctypes.c_void_p, ctypes.c_uint64]

_request_id = None

def emit(obj):
    if _request_id is not None:
        obj = dict(obj)
        obj["requestId"] = _request_id
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

def post_mouse(kind, x, y, button=0):
    ev = cg.CGEventCreateMouseEvent(None, kind, CGPoint(float(x), float(y)), button)
    cg.CGEventPost(0, ev)
    cg.CFRelease(ev)

MAC_KEY = {
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
    "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "o": 31, "u": 32,
    "i": 34, "p": 35, "l": 37, "j": 38, "k": 40, "n": 45, "m": 46,
    "1": 18, "2": 19, "3": 20, "4": 21, "5": 23, "6": 22, "7": 26, "8": 28, "9": 25, "0": 29,
    "return": 36, "enter": 36, "tab": 48, "space": 49, "delete": 51, "backspace": 51,
    "escape": 53, "esc": 53, "left": 123, "right": 124, "down": 125, "up": 126,
}
MAC_MOD = {"ctrl": 1 << 18, "shift": 1 << 17, "alt": 1 << 19, "meta": 1 << 20}

def darwin_key(tokens):
    flags = 0
    for token in tokens[:-1]:
        flags |= MAC_MOD.get(token, 0)
    code = MAC_KEY.get(tokens[-1], 0)
    for down in (True, False):
        ev = cg.CGEventCreateKeyboardEvent(None, code, down)
        cg.CGEventSetFlags(ev, flags)
        cg.CGEventPost(0, ev)
        cg.CFRelease(ev)

def darwin_type(text):
    for ch in text:
        encoded = ch.encode("utf-16-le")
        buf = ctypes_buf(encoded)
        ev = cg.CGEventCreateKeyboardEvent(None, 0, True)
        cg.CGEventKeyboardSetUnicodeString(ev, 1, buf)
        cg.CGEventPost(0, ev)
        cg.CFRelease(ev)

def ctypes_buf(encoded):
    import ctypes
    return ctypes.create_string_buffer(encoded)

def xdo(*args):
    if not shutil.which("xdotool"):
        raise RuntimeError("xdotool is not installed")
    subprocess.run(["xdotool", *args], check=True)

def handle(msg):
    global _request_id
    _request_id = msg.get("requestId")
    op = msg.get("op")
    if op == "move":
        last[0], last[1] = float(msg["x"]), float(msg["y"])
        if platform == "darwin":
            post_mouse(5, last[0], last[1])
        else:
            xdo("mousemove", str(int(last[0])), str(int(last[1])))
    elif op == "click":
        count = int(msg.get("count") or 1)
        button = msg.get("button") or "left"
        if platform == "darwin":
            down, up = (3, 4) if button == "right" else (1, 2)
            b = 1 if button == "right" else 0
            for _ in range(count):
                post_mouse(down, last[0], last[1], b)
                post_mouse(up, last[0], last[1], b)
        else:
            code = "3" if button == "right" else "1"
            for _ in range(count):
                xdo("click", code)
    elif op == "drag":
        points = [(float(point["x"]), float(point["y"])) for point in (msg.get("points") or [])]
        cancel = str(msg.get("cancel") or "")
        def drag_stopped():
            return bool(cancel) and os.path.exists(cancel)
        if points and drag_stopped():
            raise RuntimeError("drag cancelled")
        if platform == "darwin" and points:
            x, y = points[0]
            post_mouse(5, x, y)
            last[0], last[1] = x, y
            try:
                post_mouse(1, x, y)
                for px, py in points:
                    if drag_stopped():
                        raise RuntimeError("drag cancelled")
                    post_mouse(6, px, py)
                    last[0], last[1] = px, py
            finally:
                post_mouse(2, last[0], last[1])
        elif points:
            x, y = points[0]
            xdo("mousemove", str(int(x)), str(int(y)))
            last[0], last[1] = x, y
            try:
                xdo("mousedown", "1")
                for px, py in points:
                    if drag_stopped():
                        raise RuntimeError("drag cancelled")
                    xdo("mousemove", str(int(px)), str(int(py)))
                    last[0], last[1] = px, py
            finally:
                xdo("mouseup", "1")
    elif op == "scroll":
        dy = int(msg.get("dy") or 0)
        if platform == "darwin":
            import ctypes
            cg.CGEventCreateScrollWheelEvent.restype = ctypes.c_void_p
            cg.CGEventCreateScrollWheelEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_int32]
            ev = cg.CGEventCreateScrollWheelEvent(None, 0, 1, int(dy / 120) or (1 if dy > 0 else -1))
            cg.CGEventPost(0, ev)
            cg.CFRelease(ev)
        else:
            xdo("click", "--repeat", str(max(1, abs(dy) // 120)), "4" if dy > 0 else "5")
    elif op == "type":
        if platform == "darwin":
            darwin_type(str(msg.get("text") or ""))
        else:
            xdo("type", "--delay", "0", "--", str(msg.get("text") or ""))
    elif op == "key":
        tokens = [str(token) for token in (msg.get("tokens") or [])]
        if platform == "darwin":
            darwin_key(tokens)
        else:
            xdo("key", "--", "+".join(tokens))
    elif op == "windows":
        emit({"ok": True, "windows": list_windows()})
        return
    elif op == "front":
        emit({"ok": True, "title": front_title()})
        return
    elif op == "focus":
        focus(str(msg.get("id") or ""))
    elif op == "launch":
        launch(str(msg.get("target") or ""))
    elif op == "release":
        pass
    elif op == "releaseinput":
        if msg.get("force"):
            if platform == "darwin":
                post_mouse(2, last[0], last[1])
            elif shutil.which("xdotool"):
                xdo("mouseup", "1")
    else:
        raise RuntimeError("unknown op")
    emit({"ok": True})

def list_windows():
    if platform == "darwin":
        script = 'tell application "System Events" to get {unix id, name} of processes whose background only is false'
        raw = subprocess.run(["osascript", "-e", script], capture_output=True, text=True)
        rows = []
        if raw.returncode == 0:
            text = raw.stdout.strip()
            # osascript returns two lists; fall back to names only when parsing is awkward
            names = subprocess.run(["osascript", "-e", 'tell application "System Events" to get name of processes whose background only is false'], capture_output=True, text=True)
            ids = subprocess.run(["osascript", "-e", 'tell application "System Events" to get unix id of processes whose background only is false'], capture_output=True, text=True)
            name_list = [part.strip() for part in names.stdout.split(",") if part.strip()]
            id_list = [part.strip() for part in ids.stdout.split(",") if part.strip()]
            for index, name in enumerate(name_list):
                rows.append({"id": id_list[index] if index < len(id_list) else name, "title": name, "app": name})
        return rows
    if not shutil.which("wmctrl"):
        return []
    raw = subprocess.run(["wmctrl", "-lp"], capture_output=True, text=True)
    rows = []
    for line in raw.stdout.splitlines():
        parts = line.split(None, 4)
        if len(parts) >= 5:
            rows.append({"id": parts[0], "title": parts[4], "app": parts[2]})
    return rows

def front_title():
    if platform == "darwin":
        raw = subprocess.run(["osascript", "-e", 'tell application "System Events" to get name of first process whose frontmost is true'], capture_output=True, text=True)
        return raw.stdout.strip()
    if not shutil.which("xdotool"):
        return ""
    raw = subprocess.run(["xdotool", "getactivewindow", "getwindowname"], capture_output=True, text=True)
    return raw.stdout.strip()

def focus(window_id):
    if platform == "darwin":
        subprocess.run(["osascript", "-e", f'tell application "System Events" to set frontmost of (first process whose unix id is {int(window_id)}) to true'], check=True)
        return
    if shutil.which("wmctrl"):
        subprocess.run(["wmctrl", "-ia", window_id], check=True)
        return
    raise RuntimeError("cannot focus windows on this system")

def launch(target):
    if platform == "darwin":
        if target.startswith("/"):
            subprocess.run(["open", target], check=True)
        else:
            subprocess.run(["open", "-a", target], check=True)
        return
    if shutil.which(target):
        subprocess.Popen([target], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return
    if shutil.which("gtk-launch"):
        subprocess.Popen(["gtk-launch", target], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return
    raise RuntimeError("cannot launch " + target)

emit({"ok": True, "ready": True})
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    payload = {}
    try:
        payload = json.loads(line)
        handle(payload)
    except Exception as exc:
        emit({"ok": False, "error": str(exc)[:300], "requestId": payload.get("requestId")})
`;
