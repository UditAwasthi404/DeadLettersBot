/**
 * Default-on Playwright CDP attach for a focused Chrome/Edge window.
 * Set AGENTOS_HOST_BROWSER_CDP=0 to disable. A fixed debugging URL is optional.
 */

import { createHash } from "node:crypto";
import type { Browser, Locator, Page } from "playwright";
import {
  type InvoiceLookup,
  type OcrInput,
  type OcrTableOptions,
  type RawTable,
  type TableRead,
  emptyTableRead,
  fieldForHeader,
  findInvoice,
  readInvoiceTable,
  redactTable,
  tableFromRaw,
} from "./invoice-read";

export const HOST_CDP_PORTS = [9222, 9229, 9333] as const;

export function hostBrowserCdpEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.AGENTOS_HOST_BROWSER_CDP !== "0";
}

export function hostBrowserCdpUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const url = env.AGENTOS_HOST_BROWSER_CDP_URL?.trim() ?? "";
  return url || null;
}

export function looksLikeChromiumWindow(title: string, app = ""): boolean {
  // "Ledger" and "Knowledge" are common non-browser titles containing "edge".
  return /\b(chrome|chromium|edge|brave|msedge)\b/i.test(`${title} ${app}`);
}

export async function discoverHostBrowserCdpUrl(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const fixed = hostBrowserCdpUrl(env);
  if (fixed) return fixed;
  // Start together but select in port order, so a faster background browser cannot win.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 250);
  const candidates = HOST_CDP_PORTS.map(async (port) => {
    try {
      const response = await fetchImpl(`http://127.0.0.1:${port}/json/version`, {
        signal: controller.signal,
        redirect: "error",
      });
      if (!response.ok) return null;
      // Port 9229 can also be a Node inspector. Only use a browser socket on
      // the probed port, and pass it directly to Playwright to avoid another GET.
      const version = (await response.json()) as { webSocketDebuggerUrl?: string };
      if (!version.webSocketDebuggerUrl) return null;
      const socket = new URL(version.webSocketDebuggerUrl);
      if (
        socket.protocol !== "ws:" ||
        !["127.0.0.1", "localhost"].includes(socket.hostname) ||
        socket.port !== String(port) ||
        socket.username ||
        socket.password ||
        !socket.pathname.startsWith("/devtools/browser/")
      )
        return null;
      socket.hostname = "127.0.0.1";
      return socket.href;
    } catch {
      return null;
    }
  });
  try {
    for (const candidate of candidates) {
      const socket = await candidate;
      if (socket) return socket;
    }
    return null;
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}

export interface HostCdpAction {
  action: "click" | "type" | "snapshot";
  element?: string;
  text?: string;
}

const PAGE_PROBE_TIMEOUT_MS = 1_500;
const CONTROL_TIMEOUT_MS = 4_000;
const MAX_CONTROL_MATCHES = 20;

/** A string expression so this module typechecks without the DOM lib. */
const PAGE_STATE_EXPRESSION = `({
  visibilityState: document.visibilityState,
  hidden: document.hidden,
  focused: document.hasFocus(),
  title: document.title,
  url: location.href
})`;

type AriaRole = Parameters<Page["getByRole"]>[0];

const CLICK_ROLES: readonly AriaRole[] = [
  "button",
  "link",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "tab",
  "checkbox",
  "radio",
  "switch",
  "option",
  "treeitem",
  "combobox",
  "textbox",
  "searchbox",
  "spinbutton",
  "slider",
];

const TYPE_ROLES: readonly AriaRole[] = ["textbox", "searchbox", "combobox", "spinbutton"];

interface PageProbe {
  page: Page;
  readable: boolean;
  visible: boolean;
  focused: boolean;
  title: string;
  url: string;
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("CDP probe timed out")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function openPages(browser: Browser): Page[] {
  return browser
    .contexts()
    .flatMap((context) => context.pages())
    .filter((page) => !page.isClosed() && !page.url().startsWith("devtools://"));
}

async function probePage(page: Page): Promise<PageProbe> {
  const url = page.url();
  try {
    const state = (await withTimeout(
      page.evaluate(PAGE_STATE_EXPRESSION),
      PAGE_PROBE_TIMEOUT_MS,
    )) as Record<string, unknown> | null;
    if (!state || typeof state.visibilityState !== "string" || typeof state.hidden !== "boolean") {
      throw new Error("CDP page state unavailable");
    }
    return {
      page,
      readable: true,
      visible: state.visibilityState === "visible" && state.hidden === false,
      focused: state.focused === true,
      title: typeof state.title === "string" ? state.title : "",
      url: typeof state.url === "string" && state.url ? state.url : url,
    };
  } catch {
    const title = await withTimeout(page.title(), PAGE_PROBE_TIMEOUT_MS).catch(() => null);
    return {
      page,
      readable: false,
      visible: false,
      focused: false,
      title: title ?? "",
      url,
    };
  }
}

function normalizeTitle(value: string): string {
  return value
    .replace(/\u200b|\ufeff/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Length of the page title when the front window title begins with it, else 0. */
function titleMatch(front: string, candidate: string): number {
  const title = normalizeTitle(candidate);
  if (!title) return 0;
  if (front === title) return title.length;
  if (!front.startsWith(title)) return 0;
  const rest = front.slice(title.length);
  if (/^ [-–—|] /.test(rest)) return title.length;
  if (/^ and \d+ more (pages?|tabs?)\b/.test(rest)) return title.length;
  return 0;
}

function pageTitleMatch(front: string, probe: PageProbe): number {
  if (normalizeTitle(probe.title)) return titleMatch(front, probe.title);
  const bare = probe.url.replace(/^[a-z]+:\/\//i, "").replace(/\/$/, "");
  return titleMatch(front, probe.url) || titleMatch(front, bare);
}

function isGenericBrowserTitle(front: string): boolean {
  return /^(google chrome|chrome|chromium|microsoft edge|msedge|edge|brave)( browser)?$/.test(
    front,
  );
}

/**
 * The one tab that is visible and agrees with the front window title.
 * Returns null when that tab cannot be identified uniquely.
 */
async function foregroundPage(pages: Page[], frontWindow: string): Promise<PageProbe | null> {
  const front = normalizeTitle(frontWindow);
  const probes = (await Promise.all(pages.map(probePage))).map((probe) => ({
    ...probe,
    match: pageTitleMatch(front, probe),
  }));
  const visible = probes.filter((probe) => probe.visible);
  if (!visible.length) return null;

  const best = Math.max(0, ...probes.map((probe) => probe.match));
  let pool: typeof probes;
  if (best > 0) {
    const named = probes.filter((probe) => probe.match === best);
    if (named.some((probe) => !probe.readable)) return null;
    pool = named.filter((probe) => probe.visible);
  } else {
    if (!isGenericBrowserTitle(front)) return null;
    if (probes.some((probe) => !probe.readable)) return null;
    pool = visible;
  }

  if (pool.length === 1) {
    const [candidate] = pool;
    // A stale window title must not override positive focus on a different page.
    if (!candidate?.focused && visible.some((probe) => probe.focused)) return null;
    return candidate ?? null;
  }
  const focused = pool.filter((probe) => probe.focused);
  return focused.length === 1 ? (focused[0] ?? null) : null;
}

function sameForeground(current: PageProbe | null, previous: PageProbe): boolean {
  return current?.page === previous.page && sameTab(current, previous);
}

type ControlMatch = { kind: "one"; locator: Locator } | { kind: "none" } | { kind: "many" };

async function visibleMatches(locator: Locator): Promise<Locator[] | "many"> {
  const count = await locator.count();
  if (count === 0) return [];
  if (count > MAX_CONTROL_MATCHES) return "many";
  const items = count === 1 ? [locator] : await locator.all();
  const visible: Locator[] = [];
  for (const item of items) {
    if (await item.isVisible()) visible.push(item);
    if (visible.length > 1) return "many";
  }
  return visible;
}

async function uniqueControl(locators: Locator[]): Promise<ControlMatch> {
  // One strict, live locator across all roles. A duplicate that appears after
  // counting must still fail the input, even if it has a different role.
  const [first] = locators;
  if (first && typeof first.or === "function" && typeof first.filter === "function") {
    const locator = locators
      .reduce((combined, next) => combined.or(next))
      .filter({ visible: true });
    const count = await locator.count();
    if (count === 1) return { kind: "one", locator };
    return { kind: count > 1 ? "many" : "none" };
  }
  // Older adapters do not support locator unions.
  const found: Locator[] = [];
  for (const matches of await Promise.all(locators.map(visibleMatches))) {
    if (matches === "many") return { kind: "many" };
    found.push(...matches);
    if (found.length > 1) return { kind: "many" };
  }
  const [locator] = found;
  return locator ? { kind: "one", locator } : { kind: "none" };
}

async function firstControlMatch(tiers: Array<() => Locator[]>): Promise<ControlMatch> {
  for (const tier of tiers) {
    const match = await uniqueControl(tier());
    if (match.kind !== "none") return match;
  }
  return { kind: "none" };
}

function clickControl(page: Page, name: string): Promise<ControlMatch> {
  return firstControlMatch([
    () => CLICK_ROLES.map((role) => page.getByRole(role, { name, exact: true })),
    () => [page.getByLabel(name, { exact: true })],
    () => [page.getByText(name, { exact: true })],
  ]);
}

function typeControl(page: Page, name: string): Promise<ControlMatch> {
  return firstControlMatch([
    () => [page.getByLabel(name, { exact: true })],
    () => TYPE_ROLES.map((role) => page.getByRole(role, { name, exact: true })),
    () =>
      typeof page.getByPlaceholder === "function"
        ? [page.getByPlaceholder(name, { exact: true })]
        : [],
  ]);
}

function controlRefusal(
  name: string,
  match: ControlMatch,
): {
  ok: false;
  summary: string;
  blocked: boolean;
  disposition: "ambiguous" | "unsupported";
  issued: false;
} {
  const many = match.kind === "many";
  return {
    ok: false,
    blocked: many,
    issued: false,
    disposition: many ? "ambiguous" : "unsupported",
    summary: many
      ? `More than one control is named "${name}". Inspect the row or dialog before continuing.`
      : `No control is named exactly "${name}" in the host browser; falling back to UIA.`,
  };
}

type CdpRect = { x: number; y: number; w: number; h: number };

/** Visible DOM text of the confirmed foreground tab, in physical desktop pixels. */
export interface HostCdpVisibleText {
  document: string;
  cells: Array<{
    text: string;
    role?: string;
    x: number;
    y: number;
    w: number;
    h: number;
    clipped?: boolean;
  }>;
  /** Physical bounds of the page viewport. */
  viewport: { x: number; y: number; w: number; h: number };
  /** Areas the DOM cannot describe, such as canvases and embedded frames. */
  uncovered: Array<{ x: number; y: number; w: number; h: number }>;
  complete: boolean;
  /** Protected fields whose values were left out. Mask these before OCR. */
  masked?: Array<{ x: number; y: number; w: number; h: number }>;
}

const DOCUMENT_EXPRESSION = `({
  visible: document.visibilityState === "visible" && !document.hidden,
  url: location.href,
  timeOrigin: typeof performance === "object" && performance ? performance.timeOrigin : null
})`;

const VISIBLE_TIMEOUT_MS = 3_000;
const VISIBLE_LIMITS = { maxCells: 1_000, maxChars: 60_000, maxNodes: 30_000, maxMs: 1_500 };

/** Collects rendered text in CSS pixels. Reads only; never changes the page. */
const VISIBLE_READER = String.raw`(function hostVisibleReader(options) {
  const started = Date.now();
  const page = {
    title: document.title,
    url: location.href,
    visible: document.visibilityState === "visible" && !document.hidden,
    timeOrigin: performance.timeOrigin,
  };
  const vv = window.visualViewport;
  const metrics = {
    dpr: window.devicePixelRatio || 1,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    outerWidth: window.outerWidth,
    outerHeight: window.outerHeight,
    screenX: window.screenX,
    screenY: window.screenY,
    pinch: vv ? vv.scale : 1,
    offsetX: vv ? vv.offsetLeft : 0,
    offsetY: vv ? vv.offsetTop : 0,
  };
  const cells = [], uncovered = [], masked = [];
  let complete = true, chars = 0, nodes = 0, stopped = false;
  const result = (sensitive) => ({ page, metrics, sensitive, cells, uncovered, masked, complete });

  const styles = new Map();
  const styleOf = (el) => {
    let s = styles.get(el);
    if (!s) { s = getComputedStyle(el); styles.set(el, s); }
    return s;
  };
  const parentOf = (el) => el.parentElement || (el.parentNode && el.parentNode.host) || null;
  const rectOf = (r) => ({ l: r.left, t: r.top, r: r.right, b: r.bottom });
  const cut = (a, b) => {
    const o = { l: Math.max(a.l, b.l), t: Math.max(a.t, b.t), r: Math.min(a.r, b.r), b: Math.min(a.b, b.b) };
    return o.r > o.l && o.b > o.t ? o : null;
  };
  const join = (a, b) => (a ? { l: Math.min(a.l, b.l), t: Math.min(a.t, b.t), r: Math.max(a.r, b.r), b: Math.max(a.b, b.b) } : b);
  const out = (a) => ({ x: a.l, y: a.t, w: a.r - a.l, h: a.b - a.t });
  const areaOf = (a) => (a.r - a.l) * (a.b - a.t);
  const view = vv && vv.scale > 1.01
    ? { l: vv.offsetLeft, t: vv.offsetTop, r: vv.offsetLeft + vv.width, b: vv.offsetTop + vv.height }
    : { l: 0, t: 0, r: window.innerWidth, b: window.innerHeight };

  const shown = (el) => {
    for (let n = el; n; n = parentOf(n)) {
      const s = styleOf(n);
      if (s.display === "none" || Number(s.opacity) === 0) return false;
    }
    const s = styleOf(el);
    return s.visibility !== "hidden" && s.visibility !== "collapse";
  };
  for (const el of document.querySelectorAll('input[type="password"], input[autocomplete="one-time-code"], input[autocomplete="cc-number"], input[autocomplete="cc-csc"]')) {
    if (shown(el)) return result(true);
  }

  const SECRET = /(^|[^a-z])(pass(word|wd|code|phrase)?|pwd|otp|totp|mfa|2fa|one.?time.?(code|pass\w*)|verification.?code|security.?code|auth(entication)?.?code|cvv2?|cvc2?|csc|card.?(number|num|no)|cc.?(num\w*|exp\w*|csc|name)|credit.?card|ssn|pin|secret|api.?key)([^a-z]|$)/i;
  const attr = (el, name) => el.getAttribute(name) || "";
  const isSecret = (el, s) => {
    const type = attr(el, "type").toLowerCase();
    if (type === "password") return true;
    const auto = attr(el, "autocomplete").toLowerCase();
    if (/(^|\s)(cc-\S+|one-time-code|current-password|new-password)(\s|$)/.test(auto)) return true;
    const security = s.getPropertyValue("-webkit-text-security");
    if (security && security !== "none") return true;
    const labels = el.labels ? Array.from(el.labels).map((l) => l.textContent || "").join(" ") : "";
    const hint = [attr(el, "name"), attr(el, "id"), attr(el, "aria-label"), attr(el, "placeholder"), attr(el, "data-testid"), labels]
      .join(" ").replace(/([a-z])([A-Z])/g, "$1 $2");
    return SECRET.test(hint);
  };

  const SKIP = new Set(["script", "style", "template", "noscript", "head", "meta", "link", "title", "datalist", "option", "optgroup", "source", "track", "param", "map", "area"]);
  const ROLES = {
    h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading",
    button: "button", summary: "button", th: "columnheader", td: "cell", li: "listitem", label: "label",
  };
  const KEEP_ROLES = new Set(["heading", "button", "link", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "checkbox", "radio", "switch", "option", "treeitem", "cell", "gridcell", "columnheader", "rowheader", "listitem", "textbox", "combobox", "searchbox"]);
  const CONTROL = new Set(["button", "link", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "checkbox", "radio", "switch", "option"]);
  const roleFor = (el, tag) => {
    const role = attr(el, "role").toLowerCase().split(/\s+/)[0];
    if (role && KEEP_ROLES.has(role)) return role;
    if (tag === "a") return el.hasAttribute("href") ? "link" : "";
    if (tag === "th" && attr(el, "scope") === "row") return "rowheader";
    return ROLES[tag] || "";
  };

  const opaque = (el) => {
    const s = styleOf(el);
    if (Number(s.opacity) < 0.9) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === "img" || tag === "video" || tag === "iframe" || tag === "canvas") return true;
    const m = /rgba?\(([^)]+)\)/.exec(s.backgroundColor || "");
    if (!m) return false;
    const parts = m[1].split(/[\s,\/]+/).filter(Boolean);
    return parts.length < 4 || Number(parts[3]) >= 0.9;
  };
  const covered = (el, box) => {
    const root = el.getRootNode();
    const from = root && root.elementFromPoint ? root : document;
    const y = (box.t + box.b) / 2;
    for (const f of [0.5, 0.15, 0.85]) {
      const hit = from.elementFromPoint(box.l + (box.r - box.l) * f, y);
      if (!hit || hit === el || el.contains(hit) || hit.contains(el)) return false;
      if (hit.shadowRoot && hit.shadowRoot.contains(el)) return false;
      let solid = false;
      for (let n = hit; n && !n.contains(el); n = n.parentElement) {
        if (opaque(n)) { solid = true; break; }
      }
      if (!solid) return false;
    }
    return true;
  };

  const stop = () => { complete = false; stopped = true; };
  const emit = (text, box, role, clipped) => {
    if (stopped || !text || !box) return;
    if (cells.length >= options.maxCells || chars + text.length > options.maxChars) { stop(); return; }
    chars += text.length;
    const cell = Object.assign({ text }, out(box));
    if (role) cell.role = role;
    if (clipped) cell.clipped = true;
    cells.push(cell);
  };

  let run = null;
  const flush = () => {
    if (!run) return;
    const r = run;
    run = null;
    const text = r.text.replace(/[ \t\n\r\f]+/g, " ").trim();
    if (text && r.box) emit(text, r.box, r.role, r.clipped);
  };
  const add = (ctx, text, box, clipped) => {
    if (run && run.owner !== ctx.owner) flush();
    if (!run) run = { owner: ctx.owner, role: ctx.role, text: "", box: null, clipped: false };
    run.text += text;
    if (box) run.box = join(run.box, box);
    if (clipped) run.clipped = true;
  };

  const range = document.createRange();
  const spanBox = (node, a, b) => {
    range.setStart(node, a);
    range.setEnd(node, b);
    return rectOf(range.getBoundingClientRect());
  };
  const lineVisible = (r, clip) => {
    const h = r.b - r.t, w = r.r - r.l;
    if (h <= 0 || w <= 0) return false;
    const ih = Math.min(r.b, clip.b) - Math.max(r.t, clip.t);
    const iw = Math.min(r.r, clip.r) - Math.max(r.l, clip.l);
    return ih >= h * 0.5 && iw >= w * 0.5;
  };

  // The part of a text node inside the clip, found word by word.
  const visiblePart = (node, value, clip) => {
    let lo = 0;
    if (value.length > 2000) {
      let a = 0, b = value.length;
      while (b - a > 200) {
        const mid = (a + b) >> 1;
        const r = spanBox(node, mid, Math.min(value.length, mid + 1));
        if (r.b > r.t && r.b < clip.t) a = mid; else b = mid;
      }
      lo = a;
    }
    const re = /\s+|[^\s]{1,24}/g;
    re.lastIndex = lo;
    let text = "", box = null, seen = false, gap = false, m, steps = 0;
    while ((m = re.exec(value))) {
      const piece = m[0];
      if (/^\s/.test(piece)) { if (seen) gap = true; continue; }
      if (++steps > 4000) { complete = false; break; }
      const r = spanBox(node, m.index, m.index + piece.length);
      if (r.r - r.l <= 0) continue;
      if (lineVisible(r, clip)) {
        if (gap) text += " ";
        text += piece;
        gap = false;
        seen = true;
        box = join(box, cut(r, clip));
      } else if (seen && r.t >= clip.b) break;
      else if (seen) gap = true;
    }
    return { text, box };
  };

  const readText = (node, parent, ctx) => {
    const value = node.nodeValue || "";
    if (!value) return;
    const s = styleOf(parent);
    if (!value.trim()) {
      if (run && run.owner === ctx.owner) {
        if (ctx.pre && value.includes("\n")) flush(); else run.text += " ";
      }
      return;
    }
    if (s.visibility === "hidden" || s.visibility === "collapse" || parseFloat(s.fontSize) === 0) return;
    range.selectNodeContents(node);
    const rects = Array.from(range.getClientRects()).map(rectOf).filter((r) => r.r > r.l && r.b > r.t);
    if (!rects.length) return;
    let all = null;
    for (const r of rects) all = join(all, r);
    const inside = cut(all, ctx.clip);
    if (!inside) {
      if (run && run.owner === ctx.owner && run.box) run.clipped = true;
      return;
    }
    const whole = rects.every((r) => r.t >= ctx.clip.t - (r.b - r.t) * 0.4 && r.b <= ctx.clip.b + (r.b - r.t) * 0.4 && r.l >= ctx.clip.l - 2 && r.r <= ctx.clip.r + 2);
    if (covered(parent, inside)) return;
    if (!whole) {
      const part = visiblePart(node, value, ctx.clip);
      if (part.box) add(ctx, (/^\s/.test(value) ? " " : "") + part.text + (/\s$/.test(value) ? " " : ""), part.box, true);
      else if (run && run.owner === ctx.owner) run.clipped = true;
      return;
    }
    if (ctx.pre && value.includes("\n")) {
      let at = 0;
      const lines = value.split("\n");
      lines.forEach((line, i) => {
        if (i > 0) flush();
        if (line.trim()) {
          const r = cut(spanBox(node, at, at + line.length), ctx.clip);
          if (r) add(ctx, line, r, ctx.ellipsis);
        }
        at += line.length + 1;
      });
      return;
    }
    add(ctx, value, inside, ctx.ellipsis);
  };

  const hide = (list, box) => {
    if (list.length >= 100) { complete = false; return; }
    list.push(out(box));
  };

  const field = (el, tag, s, box) => {
    const type = tag === "input" ? (el.type || "text").toLowerCase() : tag;
    if (type === "hidden") return;
    if (isSecret(el, s)) { hide(masked, box); return; }
    if (["checkbox", "radio", "range", "color", "file", "image"].includes(type)) return;
    let text = "", role = "textbox";
    if (tag === "select") {
      text = Array.from(el.selectedOptions || []).map((o) => o.label || o.text).join(", ");
      role = "combobox";
    } else {
      text = String(el.value || "");
      if (type === "submit" || type === "button" || type === "reset") role = "button";
      else if (type === "search") role = "searchbox";
      if (!text && el.placeholder) { text = el.placeholder; role = "placeholder"; }
    }
    text = text.replace(/[ \t\r\f]+/g, " ").trim();
    if (!text || covered(el, box)) return;
    const overflow = tag === "textarea" ? el.scrollHeight > el.clientHeight + 4 : el.scrollWidth > el.clientWidth + 4;
    emit(tag === "textarea" ? text : text.replace(/\n+/g, " "), box, role, overflow && role !== "placeholder");
  };

  const walk = (el, ctx) => {
    if (stopped) return;
    if (++nodes > options.maxNodes || ((nodes & 255) === 0 && Date.now() - started > options.maxMs)) { stop(); return; }
    const tag = el.tagName.toLowerCase();
    if (SKIP.has(tag)) return;
    const s = styleOf(el);
    if (s.display === "none" || Number(s.opacity) === 0 || s.contentVisibility === "hidden") return;
    if (tag === "br") { flush(); return; }
    const visible = s.visibility !== "hidden" && s.visibility !== "collapse";
    const rect = rectOf(el.getBoundingClientRect());
    const box = cut(rect, ctx.clip);

    if (tag === "input" || tag === "textarea" || tag === "select") {
      flush();
      if (visible && box && rect.r - rect.l > 2 && rect.b - rect.t > 2) field(el, tag, s, box);
      return;
    }
    if (tag === "iframe" || tag === "frame" || tag === "object" || tag === "embed" || tag === "canvas" || tag === "video") {
      flush();
      if (visible && box && box.r - box.l >= 16 && box.b - box.t >= 16) hide(uncovered, box);
      return;
    }
    if (tag === "img" || (tag === "svg" && !el.querySelector("text"))) {
      if (visible && box && box.r - box.l >= 120 && box.b - box.t >= 80) hide(uncovered, box);
      return;
    }

    let next = ctx;
    const own = roleFor(el, tag);
    const inline = s.display === "inline" || s.display === "contents";
    const fixed = s.position === "fixed";
    let clip = fixed ? view : ctx.clip;
    if (s.position === "absolute" && ctx.absClip) clip = ctx.absClip;
    if (/rect\(0(px)?,? 0(px)?,? 0(px)?,? 0(px)?\)/.test(s.clip || "") || /inset\(50%/.test(s.clipPath || "")) return;
    const root = el === document.documentElement || el === document.body;
    const clips = !root && s.display !== "contents" && s.display !== "inline" &&
      ((s.overflowX && s.overflowX !== "visible") || (s.overflowY && s.overflowY !== "visible") || /paint|strict|content/.test(s.contain || ""));
    let ellipsis = ctx.ellipsis;
    if (clips) {
      if (rect.r - rect.l <= 2 || rect.b - rect.t <= 2) return;
      const x = s.overflowX !== "visible", y = s.overflowY !== "visible";
      const limit = { l: x ? rect.l : -1e7, r: x ? rect.r : 1e7, t: y ? rect.t : -1e7, b: y ? rect.b : 1e7 };
      clip = cut(clip, limit);
      if (!clip) return;
      if ((s.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) ||
          (s.webkitLineClamp && s.webkitLineClamp !== "none" && el.scrollHeight > el.clientHeight + 1)) ellipsis = true;
    }
    const positioned = s.position !== "static";
    const pre = /^(pre|break-spaces)/.test(s.whiteSpace || "") || s.whiteSpaceCollapse === "preserve";
    const control = CONTROL.has(own);
    const inControl = CONTROL.has(ctx.role);
    const role = inControl ? ctx.role : own || (inline || ctx.inherit ? ctx.role : "");
    const block = (!inline && !inControl) || (control && !inControl);
    if (block || clip !== ctx.clip || positioned || role !== ctx.role || pre !== ctx.pre || ellipsis !== ctx.ellipsis) {
      next = {
        clip,
        absClip: positioned ? clip : ctx.absClip,
        owner: block ? el : ctx.owner,
        role,
        inherit: !!role && role !== "listitem" && role !== "label" ? true : ctx.inherit && !own,
        pre,
        ellipsis,
      };
    }
    if (el.isContentEditable && !(parentOf(el) && parentOf(el).isContentEditable)) {
      if (isSecret(el, s)) { flush(); if (box) hide(masked, box); return; }
    }
    if (block) flush();
    if (visible && box && !root && tag !== "svg" && /url\(/.test(s.backgroundImage || "") &&
        box.r - box.l >= 200 && box.b - box.t >= 150 && areaOf(box) < areaOf(view) * 0.6 && !(el.textContent || "").trim()) {
      hide(uncovered, box);
    }
    let children = el.childNodes;
    if (el.shadowRoot) children = el.shadowRoot.childNodes;
    else if (tag === "slot") {
      const assigned = el.assignedNodes({ flatten: true });
      if (assigned.length) children = assigned;
    }
    for (const child of children) {
      if (stopped) break;
      if (child.nodeType === 3) readText(child, el, next);
      else if (child.nodeType === 1) walk(child, next);
    }
    if (block) flush();
  };

  const body = document.body || document.documentElement;
  if (body) walk(body, { clip: view, absClip: view, owner: body, role: "", inherit: false, pre: false, ellipsis: false });
  flush();
  return result(false);
})`;

export interface HostCdpMetrics {
  /** Physical pixels per CSS pixel, including page zoom. */
  dpr: number;
  innerWidth: number;
  innerHeight: number;
  /** Window geometry in device-independent pixels, unaffected by page zoom. */
  outerWidth: number;
  outerHeight: number;
  screenX: number;
  screenY: number;
  /** Page zoom factor when known. */
  zoom?: number;
  pinch?: number;
  offsetX?: number;
  offsetY?: number;
}

function validRect(r: unknown): r is CdpRect {
  if (!r || typeof r !== "object") return false;
  const { x, y, w, h } = r as CdpRect;
  return [x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n)) && w > 0 && h > 0;
}

/**
 * Places the page viewport on the desktop. The viewport sits at the bottom of
 * the window, below the tab strip and toolbar, inside equal side borders.
 */
export function hostCdpViewportMapping(
  metrics: HostCdpMetrics,
  windowBounds?: CdpRect,
): { viewport: CdpRect; map: (rect: CdpRect) => CdpRect; uncertain: boolean } | null {
  if (!metrics) return null;
  const { dpr, innerWidth, innerHeight } = metrics;
  if (![dpr, innerWidth, innerHeight].every((n) => Number.isFinite(n) && n > 0)) return null;
  if (dpr < 0.1 || dpr > 20) return null;
  const zoom = metrics.zoom && Number.isFinite(metrics.zoom) && metrics.zoom > 0 ? metrics.zoom : 0;
  const width = innerWidth * dpr;
  const height = innerHeight * dpr;
  const hasOuter = metrics.outerWidth > 0 && metrics.outerHeight > 0;

  let frame: CdpRect;
  let os: number;
  if (windowBounds !== undefined && windowBounds !== null) {
    if (!validRect(windowBounds)) return null;
    frame = windowBounds;
    os = zoom ? dpr / zoom : hasOuter ? frame.w / metrics.outerWidth : dpr;
  } else {
    os = dpr / (zoom || 1);
    const sx = Number.isFinite(metrics.screenX) ? metrics.screenX : 0;
    const sy = Number.isFinite(metrics.screenY) ? metrics.screenY : 0;
    frame = hasOuter
      ? { x: sx * os, y: sy * os, w: metrics.outerWidth * os, h: metrics.outerHeight * os }
      : { x: sx * os, y: sy * os, w: width, h: height };
  }
  const slack = Math.max(4, 2 * dpr + 2);
  const extraW = frame.w - width;
  const extraH = frame.h - height;
  if (extraW < -slack || extraH < -slack) return null;
  const maxBorder = 12 * os;
  // A wide gap is a docked panel or developer tools on an unknown side.
  const uncertain = extraW > maxBorder * 2 + slack;
  const side = uncertain ? 0 : Math.max(0, extraW / 2);
  const bottom = Math.min(side, Math.max(0, extraH));
  const left = frame.x + side;
  const top = frame.y + Math.max(0, extraH - bottom);

  const pinch = metrics.pinch && metrics.pinch > 1.01 ? metrics.pinch : 1;
  const ox = pinch > 1 ? (metrics.offsetX ?? 0) : 0;
  const oy = pinch > 1 ? (metrics.offsetY ?? 0) : 0;
  const scale = dpr * pinch;
  const edges = (x0: number, y0: number, x1: number, y1: number): CdpRect => {
    const x = Math.round(x0);
    const y = Math.round(y0);
    return { x, y, w: Math.max(1, Math.round(x1) - x), h: Math.max(1, Math.round(y1) - y) };
  };
  return {
    viewport: edges(left, top, left + width, top + height),
    uncertain,
    map: (r) =>
      edges(
        left + (r.x - ox) * scale,
        top + (r.y - oy) * scale,
        left + (r.x - ox + r.w) * scale,
        top + (r.y - oy + r.h) * scale,
      ),
  };
}

interface DocumentStamp {
  target: string;
  loader: string;
  origin: number;
  url: string;
  token: string;
  zoom?: number;
  scale?: number;
  innerWidth?: number;
  innerHeight?: number;
}

function documentToken(target: string, loader: string, origin: number, url: string): string {
  const sum = createHash("sha256")
    .update(JSON.stringify([target, loader, origin, url]))
    .digest("hex");
  return `cdp-${sum.slice(0, 32)}`;
}

async function documentStamp(page: Page, withLayout = false): Promise<DocumentStamp | null> {
  const session = await withTimeout(page.context().newCDPSession(page), PAGE_PROBE_TIMEOUT_MS);
  try {
    const [info, tree, state, layout] = await withTimeout(
      Promise.all([
        session.send("Target.getTargetInfo"),
        session.send("Page.getFrameTree"),
        page.evaluate(DOCUMENT_EXPRESSION) as Promise<Record<string, unknown> | null>,
        withLayout ? session.send("Page.getLayoutMetrics").catch(() => null) : null,
      ]),
      PAGE_PROBE_TIMEOUT_MS,
    );
    const target = info?.targetInfo?.targetId;
    const loader = tree?.frameTree?.frame?.loaderId;
    const origin = state?.timeOrigin;
    const url = state?.url;
    if (!target || typeof loader !== "string" || state?.visible !== true) return null;
    if (typeof origin !== "number" || !Number.isFinite(origin) || typeof url !== "string") {
      return null;
    }
    const stamp: DocumentStamp = {
      target,
      loader,
      origin,
      url,
      token: documentToken(target, loader, origin, url),
    };
    const css = layout?.cssVisualViewport as
      | { clientWidth: number; clientHeight: number; scale: number; zoom?: number }
      | undefined;
    const device = layout?.visualViewport;
    if (css && device && css.clientWidth > 0 && css.clientHeight > 0) {
      if (typeof css.zoom === "number" && css.zoom > 0) stamp.zoom = css.zoom;
      if (Math.abs((css.scale || 1) - 1) < 0.01 && device.clientWidth > 0) {
        stamp.scale = device.clientWidth / css.clientWidth;
        stamp.innerWidth = css.clientWidth;
        stamp.innerHeight = css.clientHeight;
      }
    }
    return stamp;
  } finally {
    void session.detach().catch(() => undefined);
  }
}

interface VisibleRead {
  page?: { title?: string; url?: string; visible?: boolean; timeOrigin?: number };
  metrics?: HostCdpMetrics;
  sensitive?: boolean;
  cells?: Array<CdpRect & { text?: unknown; role?: unknown; clipped?: unknown }>;
  uncovered?: CdpRect[];
  masked?: CdpRect[];
  complete?: boolean;
}

const documentChanged = () => ({
  ok: false,
  blocked: true,
  issued: false,
  disposition: "changed" as const,
  summary: "The browser document changed since it was read. Take a fresh look.",
});

async function pageSensitivity(
  { page, title, url }: PageProbe,
  strict: boolean,
): Promise<{ reason: "password" | "2fa" | "payment"; detail: string } | null> {
  const count = (selector: string) =>
    page
      .locator(selector)
      .count()
      .catch((error) => {
        if (strict) throw error;
        return 0;
      });
  const [password, otp, payment] = await Promise.all([
    count('input[type="password"]'),
    count('input[autocomplete="one-time-code"]'),
    count('input[autocomplete="cc-number"], input[autocomplete="cc-csc"]'),
  ]);
  if (password > 0) return { reason: "password", detail: "input[type=password]" };
  if (otp > 0) return { reason: "2fa", detail: "autocomplete=one-time-code" };
  if (payment > 0) return { reason: "payment", detail: "autocomplete=cc-number|cc-csc" };
  const blob = `${title} ${url}`;
  if (/\b(2fa|mfa|otp|one[-\s]?time|verification code)\b/i.test(blob)) {
    return { reason: "2fa", detail: "2FA URL or title" };
  }
  if (/\b(checkout|payment|billing|card number)\b/i.test(blob)) {
    return { reason: "payment", detail: "payment URL or title" };
  }
  if (/\b(password|sign[\s-]?in|log[\s-]?in)\b/i.test(blob)) {
    return { detail: "credential URL or title", reason: "password" };
  }
  return null;
}

/** One request can inspect and act on the same connection. Never reuse a tab
 * selection or a missing endpoint across requests. */
export class HostCdpSession {
  private connection?: Promise<Browser | null>;
  private inspected?: PageProbe | null;
  private bound: string | null = null;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  private async connect(): Promise<Browser | null> {
    const endpoint = await discoverHostBrowserCdpUrl(this.env);
    if (!endpoint) return null;
    const { chromium } = await import("playwright");
    return chromium.connectOverCDP(endpoint, { timeout: CONTROL_TIMEOUT_MS });
  }

  private browser(): Promise<Browser | null> {
    this.connection ??= this.connect();
    return this.connection;
  }

  async close(): Promise<void> {
    const browser = await this.connection?.catch(() => null);
    this.connection = undefined;
    this.inspected = undefined;
    await browser?.close().catch(() => undefined);
  }

  /** Opaque identity of the confirmed foreground tab and its document. */
  async identity(frontWindow: string): Promise<{ document: string } | null> {
    if (!hostBrowserCdpEnabled(this.env) || !looksLikeChromiumWindow(frontWindow)) return null;
    try {
      const browser = await this.browser();
      if (!browser) return null;
      const current = await foregroundPage(openPages(browser), frontWindow);
      if (!current) return null;
      const stamp = await documentStamp(current.page);
      return stamp && stamp.url === current.url ? { document: stamp.token } : null;
    } catch {
      return null;
    }
  }

  /** Refuse later input unless the foreground tab still has this document identity. */
  bindDocument(document: string | null): void {
    this.bound = document ?? null;
  }

  private async stillBound(page: Page): Promise<boolean> {
    if (this.bound === null) return true;
    const stamp = await documentStamp(page).catch(() => null);
    return stamp?.token === this.bound;
  }

  /**
   * Visible text of the confirmed foreground tab. The input binding does not
   * apply here, so callers can read the page their input opened; compare
   * `document` with the expected identity.
   */
  async readVisible(
    frontWindow: string,
    windowBounds?: { x: number; y: number; w: number; h: number },
  ): Promise<HostCdpVisibleText | null> {
    if (!hostBrowserCdpEnabled(this.env) || !looksLikeChromiumWindow(frontWindow)) return null;
    try {
      const browser = await this.browser();
      if (!browser) return null;
      const current = await foregroundPage(openPages(browser), frontWindow);
      if (!current) return null;
      const { page } = current;
      const unsafe = async () =>
        (await withTimeout(pageSensitivity(current, true), PAGE_PROBE_TIMEOUT_MS)) !== null;
      if (await unsafe()) return null;
      const before = await documentStamp(page, true);
      if (!before || before.url !== current.url) return null;

      const read = (await withTimeout(
        page.evaluate(`${VISIBLE_READER}(${JSON.stringify(VISIBLE_LIMITS)})`),
        VISIBLE_TIMEOUT_MS,
      )) as VisibleRead | null;
      if (!read?.page || read.sensitive !== false || !read.metrics) return null;
      if (!Array.isArray(read.cells) || !Array.isArray(read.uncovered)) return null;
      if (read.page.visible !== true || read.page.url !== before.url) return null;
      if (read.page.timeOrigin !== before.origin) return null;
      if (!sameTab({ title: String(read.page.title ?? ""), url: before.url }, current)) return null;

      const after = await documentStamp(page);
      if (after?.token !== before.token) return null;
      if (await unsafe()) return null;
      if (!sameForeground(await foregroundPage(openPages(browser), frontWindow), current)) {
        return null;
      }

      const metrics: HostCdpMetrics = { ...read.metrics, zoom: before.zoom };
      if (
        before.scale &&
        before.innerWidth &&
        before.innerHeight &&
        Math.abs(before.scale - metrics.dpr) / metrics.dpr < 0.02
      ) {
        // innerWidth includes scrollbars; keep it unless rounding explains the gap.
        if (Math.abs(before.innerWidth - metrics.innerWidth) <= 1) {
          metrics.innerWidth = before.innerWidth;
        }
        if (Math.abs(before.innerHeight - metrics.innerHeight) <= 1) {
          metrics.innerHeight = before.innerHeight;
        }
        metrics.dpr = before.scale;
      }
      const mapping = hostCdpViewportMapping(metrics, windowBounds);
      if (!mapping) return null;

      let complete = read.complete === true && !mapping.uncertain;
      const cells: HostCdpVisibleText["cells"] = [];
      for (const cell of read.cells.slice(0, VISIBLE_LIMITS.maxCells)) {
        if (!validRect(cell) || typeof cell.text !== "string") {
          complete = false;
          continue;
        }
        if (!cell.text.trim()) continue;
        cells.push({
          text: cell.text,
          ...(typeof cell.role === "string" && cell.role ? { role: cell.role.slice(0, 40) } : {}),
          ...mapping.map(cell),
          ...(cell.clipped === true ? { clipped: true } : {}),
        });
      }
      if (read.cells.length > VISIBLE_LIMITS.maxCells) complete = false;
      const masked = Array.isArray(read.masked) ? read.masked : [];
      // A protected field that cannot be located makes the whole read unsafe.
      if (!masked.every(validRect)) return null;
      if (!read.uncovered.every(validRect)) complete = false;
      return {
        document: before.token,
        cells,
        viewport: mapping.viewport,
        uncovered: read.uncovered.filter(validRect).map(mapping.map),
        complete,
        masked: masked.map(mapping.map),
      };
    } catch {
      return null;
    }
  }

  async inspectSensitive(frontWindow: string): Promise<{
    sensitive: boolean;
    reason: "password" | "2fa" | "payment" | null;
    detail: string;
  }> {
    const idle = { sensitive: false, reason: null, detail: "" };
    if (!hostBrowserCdpEnabled(this.env) || !looksLikeChromiumWindow(frontWindow)) return idle;
    try {
      const browser = await this.browser();
      if (!browser) return idle;
      this.inspected = null;
      const current = await foregroundPage(openPages(browser), frontWindow);
      if (!current) return idle;
      const found = await pageSensitivity(current, false);
      if (found) return { sensitive: true, ...found };
      this.inspected = current;
      return idle;
    } catch {
      return idle;
    }
  }

  async act(
    frontWindow: string,
    action: HostCdpAction,
    beforeInput?: () => Promise<void>,
  ): Promise<{
    ok: boolean;
    summary: string;
    outline?: string;
    blocked?: boolean;
    uncertain?: boolean;
    disposition?: "ok" | "unsupported" | "blocked" | "changed" | "ambiguous" | "unknown";
    issued?: boolean;
  } | null> {
    if (!hostBrowserCdpEnabled(this.env) || !looksLikeChromiumWindow(frontWindow)) {
      return this.bound !== null ? documentChanged() : null;
    }
    let checking = false;
    let issued = false;
    try {
      const browser = await this.browser();
      if (!browser) {
        if (this.bound !== null) return documentChanged();
        return {
          ok: false,
          issued: false,
          disposition: "unsupported",
          summary: "No Chromium debugging port is open; falling back to UIA.",
        };
      }
      const pages = openPages(browser);
      if (!pages.length && !this.inspected) {
        if (this.bound !== null) return documentChanged();
        return {
          ok: false,
          issued: false,
          disposition: "unsupported",
          summary: "CDP attached but no page was open.",
        };
      }
      const current = await foregroundPage(pages, frontWindow);
      if (
        !current ||
        this.inspected === null ||
        (this.inspected && !sameForeground(current, this.inspected))
      ) {
        return {
          ok: false,
          blocked: true,
          issued: false,
          disposition: "changed",
          summary: "Could not identify the foreground browser tab. Take a fresh screenshot.",
        };
      }
      const { page } = current;
      if (!(await this.stillBound(page))) return documentChanged();
      if (action.action === "snapshot") {
        const snapshot = await page.accessibility.snapshot().catch(() => null);
        const outline = snapshot
          ? JSON.stringify(snapshot).slice(0, 4000)
          : await page
              .locator("body")
              .innerText()
              .catch(() => "");
        if (
          !sameForeground(await foregroundPage(openPages(browser), frontWindow), current) ||
          !(await this.stillBound(page))
        ) {
          return {
            ok: false,
            blocked: true,
            issued: false,
            disposition: "changed",
            summary: "The browser tab changed during the read.",
          };
        }
        return {
          ok: true,
          issued: false,
          disposition: "ok",
          summary: "Read the host browser accessibility tree over CDP.",
          outline: outline.slice(0, 4000),
        };
      }
      const name = action.element?.trim() ?? "";
      const guardInput = async () => {
        checking = true;
        if (!sameForeground(await foregroundPage(openPages(browser), frontWindow), current)) {
          throw new Error("The active browser tab changed during target resolution.");
        }
        // Before the caller's guard, which may record the input as issued.
        if (!(await this.stillBound(page))) {
          throw new Error("The browser document changed during target resolution.");
        }
        await beforeInput?.();
        issued = true;
      };
      if (action.action === "click" && name) {
        const match = await clickControl(page, name);
        if (match.kind !== "one") {
          return (await this.stillBound(page)) ? controlRefusal(name, match) : documentChanged();
        }
        await guardInput();
        await match.locator.click({ timeout: CONTROL_TIMEOUT_MS });
        return {
          ok: true,
          issued: true,
          disposition: "ok",
          summary: `Clicked "${action.element}" in the host browser over CDP.`,
        };
      }
      if (action.action === "type" && action.text) {
        if (action.element) {
          const match = name ? await typeControl(page, name) : ({ kind: "none" } as const);
          if (match.kind !== "one") {
            return (await this.stillBound(page))
              ? controlRefusal(action.element, match)
              : documentChanged();
          }
          await guardInput();
          await match.locator.fill(action.text, { timeout: CONTROL_TIMEOUT_MS });
        } else {
          await guardInput();
          await page.keyboard.type(action.text);
        }
        return {
          ok: true,
          issued: true,
          disposition: "ok",
          summary: "Typed into the host browser over CDP.",
        };
      }
      return {
        ok: false,
        issued: false,
        disposition: "unsupported",
        summary: "CDP attach does not handle that host action.",
      };
    } catch (error) {
      if (issued) {
        return {
          ok: false,
          uncertain: true,
          issued: true,
          disposition: "unknown",
          summary:
            "The browser may have received the input. Inspect the destination before retrying.",
        };
      }
      if (checking)
        return {
          ok: false,
          blocked: true,
          issued: false,
          disposition: "changed",
          summary: "The active browser target changed or control was interrupted.",
        };
      // An unconfirmed bound document must not turn into a native fallback.
      if (this.bound !== null) return documentChanged();
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        issued: false,
        disposition: "unsupported",
        summary: `CDP attach failed (${message.slice(0, 160)}); falling back to UIA.`,
      };
    }
  }
}

export async function withHostCdpSession<T>(
  run: (session: HostCdpSession) => Promise<T>,
  env: NodeJS.ProcessEnv = process.env,
): Promise<T> {
  const session = new HostCdpSession(env);
  try {
    return await run(session);
  } finally {
    await session.close();
  }
}

export function inspectHostCdpSensitive(frontWindow: string, env: NodeJS.ProcessEnv = process.env) {
  return withHostCdpSession((session) => session.inspectSensitive(frontWindow), env);
}

export function tryHostBrowserCdp(
  frontWindow: string,
  action: HostCdpAction,
  env: NodeJS.ProcessEnv = process.env,
  beforeInput?: () => Promise<void>,
) {
  return withHostCdpSession((session) => session.act(frontWindow, action, beforeInput), env);
}

const TABLE_TIMEOUT_MS = 5_000;
const DEFAULT_TABLE_ROWS = 500;

/** Reads tables from the page without changing it. */
const TABLE_READER = String.raw`(function (options) {
  const clean = (value) => String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  const styleOf = (el) => (typeof getComputedStyle === "function" ? getComputedStyle(el) : null);
  const hiddenSelf = (el) => {
    if (el.hidden || el.getAttribute("aria-hidden") === "true") return true;
    const style = styleOf(el);
    return !!style && (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse");
  };
  const hidden = (el) => {
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      if (hiddenSelf(node)) return true;
    }
    return false;
  };
  const box = (el) => {
    const r = el.getBoundingClientRect();
    if (!r || (r.width === 0 && r.height === 0)) return null;
    return { left: r.left, top: r.top, w: r.width, h: r.height };
  };
  const vw = window.innerWidth || 0;
  const vh = window.innerHeight || 0;
  const inView = (b) => (b ? b.top < vh && b.top + b.h > 0 && b.left < vw && b.left + b.w > 0 : null);
  const page = {
    title: document.title,
    url: location.href,
    visible: document.visibilityState === "visible" && !document.hidden,
  };
  const sensitive = Array.from(
    document.querySelectorAll('input[type="password"], input[autocomplete="one-time-code"], input[autocomplete="cc-number"], input[autocomplete="cc-csc"]'),
  ).some((el) => !hidden(el));
  if (sensitive) return { page, sensitive: true, tables: [] };

  const textOf = (root) => {
    let out = "";
    const walk = (node) => {
      if (node.nodeType === 3) {
        out += node.nodeValue || "";
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = node.tagName.toLowerCase();
      if (tag === "script" || tag === "style" || tag === "template" || tag === "noscript") return;
      if (node !== root && hiddenSelf(node)) return;
      if (tag === "input") {
        const type = (node.getAttribute("type") || "text").toLowerCase();
        if (type === "checkbox" || type === "radio") out += node.checked ? "checked" : "unchecked";
        else if (type !== "hidden" && type !== "password") out += node.value || "";
        return;
      }
      if (tag === "select") {
        const chosen = node.options[node.selectedIndex];
        out += chosen ? chosen.text : "";
        return;
      }
      if (tag === "textarea") {
        out += node.value || "";
        return;
      }
      if (tag === "br") {
        out += " ";
        return;
      }
      const style = node === root ? null : styleOf(node);
      const block = !!style && /^(block|flex|grid|list-item|table)/.test(style.display || "");
      if (block) out += " ";
      for (const child of Array.from(node.childNodes)) walk(child);
      if (block) out += " ";
    };
    walk(root);
    return clean(out);
  };
  const labelOf = (el) => clean(el.getAttribute("aria-label")) || textOf(el) || clean(el.getAttribute("title"));
  const TABLE = 'table, [role="table"], [role="grid"], [role="treegrid"]';
  const ROW = 'tr, [role="row"]';
  const CELL = 'th, td, [role="cell"], [role="gridcell"], [role="columnheader"], [role="rowheader"]';
  const isHeaderCell = (el) => {
    const role = el.getAttribute("role");
    if (role) return role === "columnheader";
    return el.tagName.toLowerCase() === "th" && el.getAttribute("scope") !== "row";
  };
  const own = (root, selector, owner) =>
    Array.from(root.querySelectorAll(selector)).filter((el) => el.parentElement && el.parentElement.closest(owner) === root);

  const tables = [];
  for (const table of Array.from(document.querySelectorAll(TABLE))) {
    if (hidden(table)) continue;
    const rows = own(table, ROW, TABLE).filter((row) => !hidden(row));
    const grid = [];
    const carry = [];
    rows.forEach((row, r) => {
      const line = [];
      let c = 0;
      for (const cell of own(row, CELL, ROW)) {
        if (hiddenSelf(cell)) continue;
        while (carry[c] && carry[c].until > r) {
          line[c] = carry[c].cell;
          c += 1;
        }
        const span = Math.max(1, Math.min(50, Number(cell.getAttribute("colspan") || cell.getAttribute("aria-colspan") || 1)));
        const down = Math.max(1, Math.min(500, Number(cell.getAttribute("rowspan") || cell.getAttribute("aria-rowspan") || 1)));
        for (let s = 0; s < span; s += 1) {
          line[c] = cell;
          if (down > 1) carry[c] = { cell, until: r + down };
          c += 1;
        }
      }
      for (; c < carry.length; c += 1) {
        if (carry[c] && carry[c].until > r) line[c] = carry[c].cell;
      }
      grid.push({ row, line });
    });
    const headerRows = grid.filter((entry) => {
      const parent = entry.row.parentElement;
      if (parent && parent.tagName.toLowerCase() === "thead") return true;
      return entry.line.length > 0 && entry.line.every((cell) => !cell || isHeaderCell(cell));
    });
    const head = headerRows[headerRows.length - 1];
    if (!head) continue;
    const headers = Array.from(head.line, (cell) => ({ text: cell ? labelOf(cell) : "", bounds: cell ? box(cell) : null }));
    const body = grid.filter((entry) => {
      if (headerRows.includes(entry)) return false;
      const parent = entry.row.parentElement;
      if (parent && parent.tagName.toLowerCase() === "tfoot") return false;
      return entry.line.some(Boolean);
    });
    const tableBox = box(table);
    let obstructed = !!table.closest("[inert]");
    for (const dialog of Array.from(document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]'))) {
      if (hidden(dialog) || dialog.contains(table)) continue;
      if (dialog.getAttribute("aria-modal") === "true" || (dialog.matches && dialog.tagName.toLowerCase() === "dialog" && (() => { try { return dialog.matches(":modal"); } catch (e) { return false; } })())) {
        obstructed = true;
      }
    }
    if (!obstructed && tableBox && typeof document.elementFromPoint === "function" && inView(tableBox)) {
      const x = Math.min(vw - 1, Math.max(0, tableBox.left + tableBox.w / 2));
      const top = Math.max(0, tableBox.top);
      const bottom = Math.min(vh, tableBox.top + tableBox.h);
      const hit = document.elementFromPoint(x, (top + bottom) / 2);
      if (hit && !table.contains(hit) && !hit.contains(table)) {
        const style = styleOf(hit);
        if (style && (style.position === "fixed" || hit.closest('[role="dialog"], [role="alertdialog"]'))) obstructed = true;
      }
    }
    const declared = Number(table.getAttribute("aria-rowcount"));
    let more = null;
    if (table.getAttribute("aria-busy") === "true" || table.closest('[aria-busy="true"]')) more = "The table is still loading.";
    if (declared === -1) more = "The table does not say how many rows it has.";
    const scope = table.closest("main, section, [role='main'], [role='region']") || document.body;
    for (const control of Array.from(scope.querySelectorAll('button, a, [role="button"], [role="link"]'))) {
      if (more || table.contains(control) || hidden(control)) continue;
      if (control.disabled || control.getAttribute("aria-disabled") === "true") continue;
      if (/^(next|next page|load more|show more|more results|›|»|>)$/i.test(labelOf(control)) || control.getAttribute("rel") === "next") {
        more = "The table has more pages.";
      }
    }
    const indexed = body.map((entry, index) => ({ entry, index, bounds: box(entry.row) }));
    let chosen = indexed;
    let fromRow = options.fromRow;
    if (options.scope === "visible") {
      chosen = indexed.filter((item) => inView(item.bounds) !== false);
      fromRow = chosen.length ? chosen[0].index : 0;
    } else {
      chosen = indexed.slice(fromRow);
    }
    const truncated = chosen.length > options.maxRows;
    chosen = chosen.slice(0, options.maxRows);
    const out = chosen.map(({ entry, bounds }) => {
      const cells = headers.map((_, c) => {
        const cell = entry.line[c];
        if (!cell) return { text: "", inaccessible: true, bounds: null };
        const text = textOf(cell);
        const media = !text && !!cell.querySelector("canvas, img, svg, video, iframe, object, embed");
        const alt = media ? clean((cell.querySelector("img[alt]") || { getAttribute: () => "" }).getAttribute("alt")) : "";
        return { text: text || alt, inaccessible: media && !alt, bounds: box(cell) };
      });
      const actions = Array.from(entry.row.querySelectorAll('button, a[href], [role="button"], [role="link"], input[type="button"], input[type="submit"]'))
        .filter((el) => !hidden(el))
        .map((el) => ({
          label: labelOf(el),
          role: el.getAttribute("role") || (el.tagName.toLowerCase() === "a" ? "link" : "button"),
          bounds: box(el),
        }));
      return { cells, actions, inView: inView(bounds), bounds };
    });
    const totalRows = declared > 0 ? Math.max(body.length, declared - headerRows.length) : body.length;
    tables.push({ headers, rows: out, totalRows, fromRow, truncated, more, scope: options.scope, obstructed });
  }
  return { page, sensitive: false, tables };
})`;

interface PageTable extends RawTable {
  obstructed?: boolean;
}

interface PageTables {
  page: { title: string; url: string; visible: boolean };
  sensitive: boolean;
  tables: PageTable[];
}

export interface HostCdpTableOptions {
  /** "page" reads every loaded row, including rows below the fold. */
  scope?: "page" | "visible";
  maxRows?: number;
  fromRow?: number;
  /** Refuse when the foreground tab is no longer this one. */
  expectedTab?: { title: string; url?: string };
  redactFields?: readonly string[];
}

export type HostCdpTableReason =
  | "ok"
  | "disabled"
  | "not-browser"
  | "no-endpoint"
  | "no-page"
  | "foreground-unknown"
  | "tab-changed"
  | "sensitive"
  | "obstructed"
  | "no-table"
  | "ambiguous-table"
  | "error";

export interface HostCdpTableRead {
  ok: boolean;
  reason: HostCdpTableReason;
  summary: string;
  tab: { title: string; url: string } | null;
  table: TableRead;
}

/** Reasons where screen OCR may stand in for the page read. */
const FALLBACK_REASONS = new Set<HostCdpTableReason>([
  "disabled",
  "not-browser",
  "no-endpoint",
  "no-page",
  "no-table",
  "error",
]);

function tableRefusal(
  reason: HostCdpTableReason,
  summary: string,
  tab: HostCdpTableRead["tab"] = null,
): HostCdpTableRead {
  const state = FALLBACK_REASONS.has(reason) ? "unreadable" : "blocked";
  return { ok: false, reason, summary, tab, table: emptyTableRead(state, summary, tab) };
}

function invoiceScore(table: PageTable): number {
  const fields = new Set(table.headers.map((header) => fieldForHeader(String(header.text ?? ""))));
  return ["id", "customer", "balance", "due", "action"].filter((field) => fields.has(field)).length;
}

function sameTab(tab: { title: string; url: string }, expected: { title: string; url?: string }) {
  return (
    normalizeTitle(tab.title) === normalizeTitle(expected.title) &&
    (expected.url === undefined || expected.url === tab.url)
  );
}

async function readCdpTableRaw(
  frontWindow: string,
  options: HostCdpTableOptions,
  env: NodeJS.ProcessEnv,
): Promise<HostCdpTableRead> {
  if (!hostBrowserCdpEnabled(env)) return tableRefusal("disabled", "Browser CDP is turned off.");
  if (!looksLikeChromiumWindow(frontWindow)) {
    return tableRefusal("not-browser", "The foreground window is not a Chromium browser.");
  }
  const endpoint = await discoverHostBrowserCdpUrl(env);
  if (!endpoint) return tableRefusal("no-endpoint", "No Chromium debugging port is open.");
  let browser: Browser;
  try {
    const { chromium } = await import("playwright");
    browser = await chromium.connectOverCDP(endpoint, { timeout: CONTROL_TIMEOUT_MS });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return tableRefusal("error", `CDP attach failed (${message.slice(0, 160)}).`);
  }
  try {
    const pages = openPages(browser);
    if (!pages.length) return tableRefusal("no-page", "CDP attached but no page was open.");
    const before = await foregroundPage(pages, frontWindow);
    if (!before) {
      return tableRefusal("foreground-unknown", "Could not identify the foreground browser tab.");
    }
    const { page } = before;
    const tab = { title: before.title, url: before.url };
    if (options.expectedTab && !sameTab(tab, options.expectedTab)) {
      return tableRefusal(
        "tab-changed",
        "The foreground browser tab is not the expected tab.",
        tab,
      );
    }
    const settings = {
      scope: options.scope === "visible" ? "visible" : "page",
      maxRows: Math.max(1, Math.floor(options.maxRows ?? DEFAULT_TABLE_ROWS)),
      fromRow: Math.max(0, Math.floor(options.fromRow ?? 0)),
    };
    const result = (await withTimeout(
      page.evaluate(`${TABLE_READER}(${JSON.stringify(settings)})`),
      TABLE_TIMEOUT_MS,
    )) as PageTables | null;
    if (!result?.page || !Array.isArray(result.tables)) {
      return tableRefusal("error", "The page did not return table content.", tab);
    }
    if (!result.page.visible || !sameTab(result.page, tab)) {
      return tableRefusal("tab-changed", "The foreground browser tab changed while it was read.");
    }
    const after = await foregroundPage(openPages(browser), frontWindow);
    if (!sameForeground(after, before)) {
      return tableRefusal("tab-changed", "The foreground browser tab changed while it was read.");
    }
    if (result.sensitive) {
      return tableRefusal(
        "sensitive",
        "The page has sensitive fields, so the table was not read.",
        tab,
      );
    }
    if (!result.tables.length)
      return tableRefusal("no-table", "No table was found on the page.", tab);
    const ranked = result.tables
      .map((table) => ({ table, score: invoiceScore(table) }))
      .sort((a, b) => b.score - a.score);
    const [top, next] = ranked;
    if (!top) return tableRefusal("no-table", "No table was found on the page.", tab);
    if (next && next.score === top.score) {
      return tableRefusal(
        "ambiguous-table",
        "More than one table on the page could be the one.",
        tab,
      );
    }
    if (top.table.obstructed) {
      return tableRefusal("obstructed", "Something is covering the table.", tab);
    }
    const table = tableFromRaw(top.table, tab);
    return {
      ok: table.coverage.state !== "unreadable",
      reason: table.coverage.state === "unreadable" ? "no-table" : "ok",
      summary: `Read ${table.rows.length} table rows from the foreground tab over CDP.`,
      tab,
      table,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return tableRefusal("error", `CDP table read failed (${message.slice(0, 160)}).`);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

/** Read the table on the confirmed foreground tab. Redacted by default. */
export async function readHostCdpTable(
  frontWindow: string,
  options: HostCdpTableOptions = {},
  env: NodeJS.ProcessEnv = process.env,
): Promise<HostCdpTableRead> {
  const read = await readCdpTableRaw(frontWindow, options, env);
  return { ...read, table: redactTable(read.table, options.redactFields) };
}

export interface HostInvoiceReadOptions extends HostCdpTableOptions {
  /** OCR of the same foreground window, used as a fallback and a cross-check. */
  ocr?: OcrInput | (() => Promise<OcrInput | null>);
  ocrOptions?: OcrTableOptions;
  invoiceId?: string;
}

export interface HostInvoiceRead {
  ok: boolean;
  reason: HostCdpTableReason;
  summary: string;
  tab: HostCdpTableRead["tab"];
  table: TableRead;
  lookup: InvoiceLookup | null;
}

/**
 * Read invoices from the foreground tab over CDP, with OCR as fallback and cross-check.
 * A refused foreground tab is never replaced by OCR.
 */
export async function readHostInvoices(
  frontWindow: string,
  options: HostInvoiceReadOptions = {},
  env: NodeJS.ProcessEnv = process.env,
): Promise<HostInvoiceRead> {
  const read = await readCdpTableRaw(frontWindow, options, env);
  const allowed = read.ok || FALLBACK_REASONS.has(read.reason);
  // An expected tab can only be confirmed over CDP.
  const unconfirmed = !read.ok && options.expectedTab !== undefined && read.tab === null;
  let ocr: OcrInput | null = null;
  if (allowed && !unconfirmed && options.ocr) {
    ocr = typeof options.ocr === "function" ? await options.ocr().catch(() => null) : options.ocr;
  }
  const table = readInvoiceTable({
    cdp: read.table,
    ocr,
    ...(options.ocrOptions ? { ocrOptions: options.ocrOptions } : {}),
    ...(options.redactFields ? { redactFields: options.redactFields } : {}),
  });
  const ok = table.columns.length > 0 && table.coverage.state !== "blocked";
  const lookup = options.invoiceId
    ? findInvoice(
        table,
        options.invoiceId,
        options.redactFields ? { redactFields: options.redactFields } : {},
      )
    : null;
  return {
    ok,
    reason: read.reason,
    summary:
      !read.ok && ok ? `Read ${table.rows.length} table rows from the screen text.` : read.summary,
    tab: read.tab,
    table,
    lookup,
  };
}
