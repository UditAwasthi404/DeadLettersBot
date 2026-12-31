/// <reference lib="dom" />
/** Unique targets, document coverage, file landing, and effect stages for the VM browser. */

import { statSync } from "node:fs";
import { basename } from "node:path";
import type { ActionFailureClass, ObservationCoverage, ObservedEffect } from "@agentos/shared";
import type { CDPSession, ElementHandle, Frame, Locator, Page } from "playwright";
import type { AxRef } from "./a11y-snapshot.ts";
import { normalizeLabel } from "./computer-use.ts";

async function frameClient(page: Page, frame: Frame): Promise<CDPSession | null> {
  for (let next: Frame | null = frame; next; next = next.parentFrame()) {
    const client = await page
      .context()
      .newCDPSession(next)
      .catch(() => null);
    if (client) return client;
  }
  return null;
}

export interface LiveRef {
  connected: boolean;
  name: string;
  role: string;
  /** Text of the nearest row, list item, dialog, or section around the control. */
  context: string;
  /** Position inside the control's document, independent of scrolling. */
  docX: number;
  docY: number;
  width: number;
  height: number;
}

const LIVE_REF_FN = `function() {
  if (!(this instanceof Element) || !this.isConnected) return { connected: false };
  const rect = this.getBoundingClientRect();
  let x = rect.x, y = rect.y;
  for (let node = this.parentElement; node; node = node.parentElement) {
    if (node === document.documentElement || node === document.body) break;
    x += node.scrollLeft; y += node.scrollTop;
  }
  const view = this.ownerDocument.defaultView;
  if (view) { x += view.scrollX; y += view.scrollY; }
  const holder = this.closest("tr, [role='row'], li, [role='listitem'], [role='option'], article, [role='article'], dialog, [role='dialog'], [role='alertdialog'], form, fieldset, section, [role='region'], [role='group'], [role='tabpanel']");
  const parts = [];
  for (let node = holder; node && parts.length < 3; node = node.parentElement && node.parentElement.closest("tr, [role='row'], li, [role='listitem'], article, dialog, [role='dialog'], [role='alertdialog'], form, fieldset, section, [role='region'], [role='tabpanel']")) {
    const label = node.getAttribute("aria-label") || "";
    const text = (node.innerText || node.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 400);
    parts.push((label + " " + text).trim());
  }
  if (!parts.length && this.parentElement) {
    parts.push((this.parentElement.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 300));
  }
  return { connected: true, context: parts.join(" | "), docX: x, docY: y, width: rect.width, height: rect.height };
}`;

/** Live identity and surroundings of accessibility refs. Missing entries could not be read. */
export async function readLiveRefs(page: Page, refs: readonly AxRef[]): Promise<Map<string, LiveRef>> {
  const out = new Map<string, LiveRef>();
  const frames = page.frames();
  const grouped = new Map<number, AxRef[]>();
  for (const ref of refs.slice(0, 24)) {
    if (ref.backendNodeId === undefined) continue;
    const list = grouped.get(ref.frameIndex) ?? [];
    list.push(ref);
    grouped.set(ref.frameIndex, list);
  }
  for (const [index, list] of grouped) {
    const frame = frames[index];
    if (!frame) continue;
    const client = await frameClient(page, frame);
    if (!client) continue;
    try {
      await client.send("DOM.enable").catch(() => {});
      for (const ref of list) {
        const resolved = (await client
          .send("DOM.resolveNode", { backendNodeId: ref.backendNodeId })
          .catch(() => null)) as { object?: { objectId?: string } } | null;
        const objectId = resolved?.object?.objectId;
        if (!objectId) {
          out.set(ref.ref, emptyLive());
          continue;
        }
        const read = (await client
          .send("Runtime.callFunctionOn", {
            objectId,
            functionDeclaration: LIVE_REF_FN,
            returnByValue: true,
          })
          .catch(() => null)) as { result?: { value?: Partial<LiveRef> } } | null;
        const value = read?.result?.value;
        if (!value) continue;
        if (!value.connected) {
          out.set(ref.ref, emptyLive());
          continue;
        }
        const ax = (await client
          .send("Accessibility.getPartialAXTree", {
            backendNodeId: ref.backendNodeId,
            fetchRelatives: false,
          })
          .catch(() => null)) as {
          nodes?: Array<{
            backendDOMNodeId?: number;
            name?: { value?: unknown };
            role?: { value?: unknown };
          }>;
        } | null;
        const node = ax?.nodes?.find((item) => item.backendDOMNodeId === ref.backendNodeId);
        out.set(ref.ref, {
          connected: true,
          name: String(node?.name?.value ?? "").trim().slice(0, 120),
          role: String(node?.role?.value ?? "").toLowerCase(),
          context: value.context ?? "",
          docX: value.docX ?? 0,
          docY: value.docY ?? 0,
          width: value.width ?? 0,
          height: value.height ?? 0,
        });
      }
    } finally {
      await client.detach().catch(() => {});
    }
  }
  return out;
}

function emptyLive(): LiveRef {
  return { connected: false, name: "", role: "", context: "", docX: 0, docY: 0, width: 0, height: 0 };
}

/** True when the same node now carries a different label, as a recycled list row does. */
export function identityChanged(before: string, after: string): boolean {
  const was = normalizeLabel(before);
  const now = normalizeLabel(after);
  if (!was || !now || was === now) return false;
  if (was.includes(now) || now.includes(was)) return false;
  // Counters and clocks inside a label are the same control.
  const strip = (value: string) => value.replace(/\p{N}+/gu, "#");
  return strip(was) !== strip(now) || /\b(row|item|invoice|order|inv)\b/.test(was);
}

export function contextMatches(context: string, scope: string): boolean {
  const wanted = normalizeLabel(scope);
  return Boolean(wanted) && ` ${normalizeLabel(context)} `.includes(` ${wanted} `);
}

export function boxMoved(
  before: { x: number; y: number; width: number; height: number },
  after: { x: number; y: number; width: number; height: number },
  tolerance = 24,
): boolean {
  const dx = after.x + after.width / 2 - (before.x + before.width / 2);
  const dy = after.y + after.height / 2 - (before.y + before.height / 2);
  return Math.hypot(dx, dy) > tolerance;
}

export function documentKey(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url;
  }
}

/** A single visible locator for text, preferring an exact match. */
export async function uniqueTextLocator(
  page: Page,
  text: string,
): Promise<{ kind: "unique"; locator: Locator } | { kind: "ambiguous"; count: number } | { kind: "none" }> {
  for (const exact of [true, false]) {
    const all = page.getByText(text, { exact }).filter({ visible: true });
    const count = await all.count().catch(() => 0);
    if (count === 1) return { kind: "unique", locator: all };
    if (count > 1) return { kind: "ambiguous", count };
  }
  return { kind: "none" };
}

export async function uniqueSelector(
  page: Page,
  selector: string,
): Promise<{ kind: "unique"; locator: Locator } | { kind: "ambiguous"; count: number } | { kind: "none" }> {
  const all = page.locator(selector);
  const count = await all.count().catch(() => 0);
  if (count === 0) return { kind: "none" };
  if (count === 1) return { kind: "unique", locator: all };
  const visible = all.filter({ visible: true });
  const shown = await visible.count().catch(() => count);
  if (shown === 1) return { kind: "unique", locator: visible };
  return { kind: "ambiguous", count: shown || count };
}

/* ------------------------------------------------------------------ coverage */

export interface DocumentCoverage extends ObservationCoverage {
  complete: boolean;
  container: string;
  rowsRead: number;
  scrolls: number;
  stop: "end" | "found" | "repetition" | "budget" | "blocked" | "visible" | "unreadable";
  range?: { from: number; to: number; total: number };
}

export function absenceReport(needle: string, coverage: Pick<DocumentCoverage, "complete" | "rowsRead">): string {
  const label = `"${needle.trim().slice(0, 120)}"`;
  if (coverage.complete) return `There is no ${label}.`;
  const count = coverage.rowsRead;
  const rows = count === 1 ? "the 1 row I could read" : `the ${count} rows I could read`;
  return `No matching ${label} in ${rows}.`;
}

export function coverageOf(input: {
  stop: DocumentCoverage["stop"];
  container: string;
  rowsRead: number;
  scrolls: number;
  gaps?: readonly string[];
  range?: DocumentCoverage["range"];
}): DocumentCoverage {
  const gaps = (input.gaps ?? []).filter(Boolean);
  const complete = input.stop === "end" && gaps.length === 0 && input.rowsRead > 0;
  const status: ObservationCoverage["status"] = complete
    ? "end_reached"
    : input.stop === "unreadable" || (input.rowsRead === 0 && input.stop !== "found")
      ? "unreadable"
      : input.stop === "blocked"
        ? "blocked"
        : input.stop === "visible" || input.stop === "found"
          ? "visible"
          : "partially_read";
  const why: Record<DocumentCoverage["stop"], string> = {
    end: "reached the end of the document",
    found: "stopped when the text was found",
    repetition: "scrolling stopped revealing new content",
    budget: "scroll budget ran out before the end",
    blocked: "the scroll container could not be moved",
    visible: "only the current view was read",
    unreadable: "no readable content",
  };
  const detail = [why[input.stop], ...gaps].join("; ");
  return {
    status,
    detail,
    ...(complete || status === "unreadable"
      ? {}
      : { continuation: 'read with direction "down" to scan the document' }),
    complete,
    container: input.container,
    rowsRead: input.rowsRead,
    scrolls: input.scrolls,
    stop: input.stop,
    ...(input.range ? { range: input.range } : {}),
  };
}

interface ScanRow {
  key: string;
  text: string;
}

interface ScanView {
  container: string;
  top: number;
  height: number;
  visible: number;
  total: number;
  rows: ScanRow[];
  gaps: string[];
  others: number;
  scoped: boolean;
}

interface ScanWindow extends Window {
  __agentosScan?: { list: Element[]; index: number; dropped: number; scoped: boolean };
}

/** Rank the page's vertical scroll containers and remember them for later steps. */
async function openScan(page: Page, scope: string): Promise<number> {
  return page.evaluate((scopeText) => {
    const win = window as ScanWindow;
    const root = document.scrollingElement ?? document.documentElement;
    const rootStyle = getComputedStyle(document.documentElement);
    const bodyStyle = document.body ? getComputedStyle(document.body) : null;
    const windowLocked =
      rootStyle.overflowY === "hidden" ||
      (rootStyle.overflowY === "visible" && bodyStyle?.overflowY === "hidden");
    const scored: Array<{ el: Element; score: number }> = [];
    const want = scopeText.trim().toLowerCase();
    const all = document.body ? Array.from(document.body.querySelectorAll("*")) : [];
    for (const el of all.slice(0, 6_000)) {
      if (!(el instanceof HTMLElement)) continue;
      if (el.scrollHeight <= el.clientHeight + 24 || el.clientHeight < 40) continue;
      const style = getComputedStyle(el);
      if (!/auto|scroll|overlay/.test(style.overflowY)) continue;
      if (style.visibility === "hidden" || style.display === "none") continue;
      if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") continue;
      const rect = el.getBoundingClientRect();
      const width = Math.min(rect.right, innerWidth) - Math.max(rect.left, 0);
      const height = Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0);
      if (width <= 0 || height <= 0) continue;
      let score = width * height;
      if (el.closest("main, article, [role='main']")) score *= 1.5;
      if (el.closest("nav, aside, [role='navigation'], [role='complementary']")) score *= 0.4;
      const label = `${el.id} ${el.getAttribute("aria-label") ?? ""}`.toLowerCase();
      if (want && label.includes(want)) score += 1e9;
      if (want && /^[#.\[]/.test(want)) {
        try {
          if (el.matches(scopeText)) score += 1e9;
        } catch {
          // Not a selector.
        }
      }
      scored.push({ el, score });
    }
    if (!windowLocked && root.scrollHeight > innerHeight + 24) {
      scored.push({ el: root, score: innerWidth * innerHeight * 0.9 });
    }
    scored.sort((a, b) => b.score - a.score);
    const scoped = Boolean(want) && (scored[0]?.score ?? 0) >= 1e9;
    const list = scored.map((item) => item.el).slice(0, 4);
    if (!list.length) list.push(root);
    win.__agentosScan = { list, index: 0, dropped: Math.max(0, scored.length - 4), scoped };
    return list.length;
  }, scope);
}

async function readScan(page: Page, index: number): Promise<ScanView | null> {
  return page
    .evaluate((at) => {
      const scan = (window as ScanWindow).__agentosScan;
      const el = scan?.list[at];
      if (!scan || !el || !el.isConnected) return null;
      scan.index = at;
      const root = document.scrollingElement ?? document.documentElement;
      const isRoot = el === root;
      const box = isRoot
        ? { top: 0, bottom: innerHeight, left: 0, right: innerWidth }
        : el.getBoundingClientRect();
      const top = Math.max(0, box.top);
      const bottom = Math.min(innerHeight, box.bottom);
      const holder = isRoot ? document.body : (el as HTMLElement);
      const rows: Array<{ key: string; text: string }> = [];
      const seen = new Set<Element>();
      const gaps: string[] = [];
      const rowSelector =
        "tr, [role='row'], li, [role='listitem'], [role='option'], [role='treeitem'], article, [role='article'], p, h1, h2, h3, h4, h5, h6, dt, dd, pre, blockquote, [data-row-id], [data-index], [aria-rowindex]";
      const walker = document.createTreeWalker(holder, NodeFilter.SHOW_TEXT);
      let visited = 0;
      for (let node = walker.nextNode(); node && visited < 20_000; node = walker.nextNode()) {
        visited += 1;
        const data = (node as Text).data;
        if (!data.trim()) continue;
        const parent = node.parentElement;
        if (!parent) continue;
        if (parent.closest("script, style, noscript, template, #__kitty_marks, #__agentos_marks, #__agentos_cursor")) {
          continue;
        }
        let row = parent.closest(rowSelector) ?? parent;
        if (!holder.contains(row)) row = parent;
        if (seen.has(row)) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const rect = range.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1) continue;
        if (rect.bottom <= top || rect.top >= bottom) continue;
        if (rect.right <= Math.max(0, box.left) || rect.left >= Math.min(innerWidth, box.right)) continue;
        const style = getComputedStyle(parent);
        if (style.visibility === "hidden" || style.opacity === "0") continue;
        seen.add(row);
        const whole = ((row as HTMLElement).innerText || row.textContent || "").replace(/\s+/g, " ").trim();
        if (whole.length > 2_000 && !gaps.includes("a long row was cut short")) {
          gaps.push("a long row was cut short");
        }
        const text = whole.slice(0, 2_000);
        if (!text) continue;
        const stable =
          row.getAttribute("data-row-id") ||
          row.getAttribute("data-id") ||
          row.getAttribute("data-key") ||
          row.getAttribute("aria-rowindex") ||
          row.getAttribute("data-index") ||
          row.id;
        const offset = Math.round((row.getBoundingClientRect().top - box.top + el.scrollTop) / 8);
        rows.push({ key: stable ? `id:${stable}:${text.slice(0, 80)}` : `at:${offset}:${text}`, text });
        if (rows.length >= 400) {
          gaps.push("too many rows in one view");
          break;
        }
      }
      if (visited >= 20_000) gaps.push("the document has more text than one read covers");
      const scopeEl = isRoot ? document : el;
      const media = Array.from(scopeEl.querySelectorAll("canvas, iframe, embed, object, video")).some(
        (item) => {
          const rect = item.getBoundingClientRect();
          return rect.width * rect.height > 20_000;
        },
      );
      if (media) gaps.push("part of the page is a frame, canvas, or embedded object");
      if (!isRoot && (box.top < -2 || box.bottom > innerHeight + 2)) {
        gaps.push("part of the scroll container is outside the viewport");
      }
      if (scopeEl.querySelector("[aria-busy='true']")) gaps.push("content is still loading");
      const more = Array.from(scopeEl.querySelectorAll("button, a, [role='button']")).some((item) =>
        /^(load|show|see|view) more\b|^next( page)?$|^more results$/i.test(
          (item.getAttribute("aria-label") || item.textContent || "").trim(),
        ),
      );
      if (more) gaps.push("a load-more or next-page control remains");
      const sized = Array.from(scopeEl.querySelectorAll("[aria-rowcount], [aria-setsize]")).some((item) => {
        const declared = Number(item.getAttribute("aria-rowcount") ?? item.getAttribute("aria-setsize"));
        if (declared === -1) return true;
        if (item.hasAttribute("aria-rowcount")) {
          return declared > item.querySelectorAll("tr, [role='row']").length;
        }
        return false;
      });
      if (sized) gaps.push("the list declares more rows than are rendered");
      const container = isRoot
        ? "window"
        : el.id
          ? `#${el.id}`
          : `${el.tagName.toLowerCase()}${el.getAttribute("aria-label") ? ` "${el.getAttribute("aria-label")}"` : ""}`;
      return {
        container,
        top: Math.round(el.scrollTop),
        height: Math.round(isRoot ? innerHeight : el.clientHeight),
        visible: Math.max(0, Math.round(bottom - top)),
        total: Math.round(el.scrollHeight),
        rows,
        gaps,
        others: scan.list.length - 1 + scan.dropped,
        scoped: scan.scoped,
      };
    }, index)
    .catch(() => null);
}

async function moveScan(page: Page, index: number, top: number): Promise<void> {
  await page
    .evaluate(
      ({ at, to }) => {
        const el = (window as ScanWindow).__agentosScan?.list[at];
        el?.scrollTo({ top: to, behavior: "instant" });
      },
      { at: index, to: top },
    )
    .catch(() => {});
}

/** 80% of the visible height, so each step keeps a fifth of the previous rows. */
export function overlapStep(height: number): number {
  return Math.max(40, Math.floor(height * 0.8));
}

export interface ScanResult {
  found: boolean;
  text: string;
  rows: string[];
  coverage: DocumentCoverage;
}

/**
 * Walk the real scroll container from the top with overlapping steps.
 * Stops on the needle, a confirmed end, repeated content, or the budget.
 */
export async function scanDocument(
  page: Page,
  options: {
    needle?: string;
    scope?: string;
    maxSteps?: number;
    budgetMs?: number;
    settleMs?: number;
    fromTop?: boolean;
    restore?: boolean;
    allContainers?: boolean;
    locate?: () => Promise<boolean>;
  } = {},
): Promise<ScanResult> {
  const maxSteps = options.maxSteps ?? 16;
  const deadline = Date.now() + (options.budgetMs ?? 8_000);
  const settleMs = options.settleMs ?? 80;
  const needle = normalizeLabel(options.needle ?? "");
  const count = await openScan(page, options.scope ?? "").catch(() => 0);
  if (!count) {
    return {
      found: false,
      text: "",
      rows: [],
      coverage: coverageOf({ stop: "unreadable", container: "window", rowsRead: 0, scrolls: 0 }),
    };
  }
  const collected = new Map<string, string>();
  const gaps = new Set<string>();
  let scrolls = 0;
  let stop: DocumentCoverage["stop"] = "end";
  let container = "window";
  let range: DocumentCoverage["range"];
  const containers = options.allContainers ? count : 1;
  const finish = (found: boolean): ScanResult => {
    const rows = [...collected.values()];
    const joined = rows.join("\n");
    if (joined.length > 40_000) gaps.add("the returned text was cut at 40000 characters");
    return {
      found,
      rows,
      text: joined.slice(0, 40_000),
      coverage: coverageOf({
        stop: found ? "found" : stop,
        container,
        rowsRead: rows.length,
        scrolls,
        gaps: [...gaps],
        ...(range ? { range } : {}),
      }),
    };
  };
  const hit = async (view: ScanView) => {
    if (!needle) return false;
    if (options.locate) return options.locate();
    return view.rows.some((row) => normalizeLabel(row.text).includes(needle));
  };
  const take = (view: ScanView, index: number) => {
    let added = 0;
    for (const row of view.rows) {
      const key = `${index}:${row.key}`;
      if (collected.has(key)) continue;
      collected.set(key, row.text);
      added += 1;
    }
    for (const gap of view.gaps) gaps.add(gap);
    return added;
  };
  for (let index = 0; index < containers; index += 1) {
    let view = await readScan(page, index);
    if (!view) {
      gaps.add("a scroll container disappeared");
      continue;
    }
    const startTop = view.top;
    if (index === 0) {
      container = view.container;
      if (options.scope && !view.scoped) gaps.add(`no scroll area matched "${options.scope.slice(0, 60)}"`);
      if (view.others + 1 > count) gaps.add(`${view.others + 1 - count} more scroll area(s) were not scanned`);
    }
    if (view.visible < view.height - 2) {
      await page
        .evaluate((at) => {
          (window as ScanWindow).__agentosScan?.list[at]?.scrollIntoView({ block: "nearest", behavior: "instant" });
        }, index)
        .catch(() => {});
      view = (await readScan(page, index)) ?? view;
    }
    if (options.fromTop !== false && view.top > 0) {
      await moveScan(page, index, 0);
      await page.waitForTimeout(settleMs).catch(() => {});
      view = (await readScan(page, index)) ?? view;
    }
    if (view.top > 2) gaps.add("content above the starting position was not read");
    const from = view.top;
    take(view, index);
    const seenViews = new Set<string>([view.rows.map((row) => row.key).join("|")]);
    let repeats = 0;
    let local: DocumentCoverage["stop"] = "end";
    for (;;) {
      range = { from, to: Math.min(view.total, view.top + view.height), total: view.total };
      if (await hit(view)) return finish(true);
      const atEnd = view.top + view.height >= view.total - 2;
      if (atEnd) {
        await page.waitForTimeout(settleMs * 2).catch(() => {});
        const again = await readScan(page, index);
        if (!again) {
          local = "blocked";
          break;
        }
        take(again, index);
        if (again.top + again.height >= again.total - 2) {
          view = again;
          if (await hit(view)) return finish(true);
          range = { from, to: view.total, total: view.total };
          break;
        }
        view = again;
        continue;
      }
      if (scrolls >= maxSteps || Date.now() > deadline) {
        local = "budget";
        break;
      }
      const before = view.top;
      await moveScan(page, index, before + overlapStep(view.visible || view.height));
      scrolls += 1;
      await page.waitForTimeout(settleMs).catch(() => {});
      const next = await readScan(page, index);
      if (!next) {
        local = "blocked";
        break;
      }
      if (next.top <= before) {
        local = "blocked";
        break;
      }
      if (next.top > before + (view.visible || view.height)) gaps.add("a scroll step skipped part of the document");
      const signature = next.rows.map((row) => row.key).join("|");
      const added = take(next, index);
      view = next;
      if (next.rows.length > 1 && (seenViews.has(signature) || added === 0)) {
        repeats += 1;
        if (repeats >= 2) {
          local = "repetition";
          break;
        }
      } else {
        repeats = 0;
      }
      seenViews.add(signature);
    }
    if (options.restore && startTop !== view.top) await moveScan(page, index, startTop);
    if (local !== "end") {
      stop = local;
      if (local === "budget") break;
    }
  }
  if (containers < count && !options.scope) {
    gaps.add(`${count - containers} other scroll area(s) were not scanned`);
  }
  return finish(false);
}

/** Coverage of a single read that did not scroll. */
export async function visibleCoverage(
  page: Page,
  options: { rowsRead: number; wholeDom?: boolean; poor?: boolean },
): Promise<DocumentCoverage> {
  if (options.poor) {
    return coverageOf({ stop: "unreadable", container: "window", rowsRead: options.rowsRead, scrolls: 0 });
  }
  const count = await openScan(page, "").catch(() => 0);
  const view = count ? await readScan(page, 0) : null;
  if (!view) {
    return coverageOf({ stop: "unreadable", container: "window", rowsRead: options.rowsRead, scrolls: 0 });
  }
  const scrollable = view.total > view.height + 24;
  const gaps = [...view.gaps];
  if (view.others > 0) gaps.push(`${view.others} other scroll area(s) were not scanned`);
  if (scrollable) {
    gaps.push(options.wholeDom ? "lazy or virtualized rows may not be rendered" : "content continues off screen");
  }
  return coverageOf({
    stop: scrollable ? "visible" : "end",
    container: view.container,
    rowsRead: options.rowsRead,
    scrolls: 0,
    gaps,
    range: { from: view.top, to: Math.min(view.total, view.top + view.height), total: view.total },
  });
}

/** Bring an already rendered needle into view. Returns whether it is now visible. */
export async function revealNeedle(page: Page, needle: string, jump: boolean): Promise<"visible" | "scrolled" | "missing"> {
  const words = needle.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "missing";
  return page
    .evaluate(
      ({ parts, move }) => {
        const body = document.body;
        if (!body) return "missing" as const;
        const nodes: Text[] = [];
        const starts: number[] = [];
        let text = "";
        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const parent = node.parentElement;
          if (!parent || parent.closest("script, style, noscript, template, textarea, #__kitty_marks, #__agentos_marks")) {
            continue;
          }
          const data = (node as Text).data;
          if (!data) continue;
          nodes.push(node as Text);
          starts.push(text.length);
          text += data;
        }
        const at = (offset: number) => {
          let lo = 0;
          let hi = starts.length - 1;
          while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if ((starts[mid] ?? 0) <= offset) lo = mid;
            else hi = mid - 1;
          }
          return lo;
        };
        const rootStyle = getComputedStyle(document.documentElement);
        const bodyClips = rootStyle.overflowX !== "visible" || rootStyle.overflowY !== "visible";
        const pattern = new RegExp(
          parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"),
          "giu",
        );
        let below: Range | null = null;
        let above: Range | null = null;
        for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
          const end = match.index + match[0].length;
          const first = at(match.index);
          const last = at(end - 1);
          for (let index = first; index <= last; index += 1) {
            const node = nodes[index];
            const start = starts[index] ?? 0;
            if (!node) continue;
            const from = index === first ? match.index - start : 0;
            const to = index === last ? end - start : node.data.length;
            if (to <= from || !node.data.slice(from, to).trim()) continue;
            const holder = node.parentElement;
            if (!holder || getComputedStyle(holder).visibility !== "visible") continue;
            const clip = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
            let hidden = false;
            for (let el: Element | null = holder; el && el !== document.documentElement; el = el.parentElement) {
              const style = getComputedStyle(el);
              if (style.opacity === "0" || style.getPropertyValue("content-visibility") === "hidden") {
                hidden = true;
                break;
              }
              if (/^inset\((50|100)%/.test(style.clipPath) || style.clip === "rect(0px, 0px, 0px, 0px)") {
                hidden = true;
                break;
              }
              if (el !== body || bodyClips) {
                const rect = el.getBoundingClientRect();
                if (style.overflowX !== "visible") {
                  clip.left = Math.max(clip.left, rect.left);
                  clip.right = Math.min(clip.right, rect.right);
                }
                if (style.overflowY !== "visible") {
                  clip.top = Math.max(clip.top, rect.top);
                  clip.bottom = Math.min(clip.bottom, rect.bottom);
                }
              }
              if (style.position === "fixed") break;
            }
            if (hidden) continue;
            const range = document.createRange();
            range.setStart(node, from);
            range.setEnd(node, to);
            const rects = Array.from(range.getClientRects()).filter((r) => r.width >= 1 && r.height >= 1);
            const rect = rects[0];
            if (!rect) continue;
            const shows = rects.some((r) => {
              const width = Math.min(r.right, clip.right) - Math.max(r.left, clip.left);
              const height = Math.min(r.bottom, clip.bottom) - Math.max(r.top, clip.top);
              return width >= 2 && height >= 2 && height >= r.height / 2;
            });
            if (shows) return "visible" as const;
            if (rect.right + scrollX <= 0 || rect.bottom + scrollY <= 0) continue;
            if (rect.top >= 0) below ??= range;
            else above ??= range;
            break;
          }
        }
        const goal = below ?? above;
        if (!goal || !move) return "missing" as const;
        for (let el = goal.startContainer.parentElement; el && el !== body; el = el.parentElement) {
          const style = getComputedStyle(el);
          const scrollsY = /auto|scroll|overlay/.test(style.overflowY) && el.scrollHeight > el.clientHeight;
          const scrollsX = /auto|scroll|overlay/.test(style.overflowX) && el.scrollWidth > el.clientWidth;
          if (!scrollsY && !scrollsX) continue;
          const pane = el.getBoundingClientRect();
          const now = goal.getBoundingClientRect();
          el.scrollTo({
            top: scrollsY ? el.scrollTop + (now.top + now.bottom - pane.top - pane.bottom) / 2 : el.scrollTop,
            left:
              scrollsX && (now.right > pane.right || now.left < pane.left)
                ? el.scrollLeft + now.left - pane.left - 16
                : el.scrollLeft,
            behavior: "instant",
          });
        }
        const now = goal.getBoundingClientRect();
        window.scrollTo({
          top: scrollY + (now.top + now.bottom - innerHeight) / 2,
          left: now.right > innerWidth || now.left < 0 ? scrollX + now.left - 16 : scrollX,
          behavior: "instant",
        });
        return "scrolled" as const;
      },
      { parts: words, move: jump },
    )
    .catch(() => "missing" as const);
}

/** Find a needle by revealing it when rendered, otherwise by scanning each scroll container. */
export async function scanUntil(
  page: Page,
  needle: string,
  options: { scope?: string; maxSteps?: number } = {},
): Promise<ScanResult> {
  let jumps = 0;
  for (;;) {
    const state = await revealNeedle(page, needle, jumps < 3);
    if (state === "visible") {
      return {
        found: true,
        text: needle,
        rows: [needle],
        coverage: coverageOf({ stop: "found", container: "page", rowsRead: 1, scrolls: jumps }),
      };
    }
    if (state !== "scrolled") break;
    jumps += 1;
    await page.waitForTimeout(60).catch(() => {});
  }
  const result = await scanDocument(page, {
    needle,
    ...(options.scope ? { scope: options.scope } : {}),
    maxSteps: options.maxSteps ?? 14,
    allContainers: !options.scope,
    locate: async () => (await revealNeedle(page, needle, false)) === "visible",
  });
  if (!result.found && (await revealNeedle(page, needle, true)) === "scrolled") {
    await page.waitForTimeout(60).catch(() => {});
    if ((await revealNeedle(page, needle, false)) === "visible") {
      return {
        ...result,
        found: true,
        coverage: coverageOf({
          stop: "found",
          container: result.coverage.container,
          rowsRead: result.coverage.rowsRead,
          scrolls: result.coverage.scrolls + jumps + 1,
        }),
      };
    }
  }
  const scrolls = result.coverage.scrolls + jumps;
  if (!result.found && result.coverage.complete) {
    const wanted = normalizeLabel(needle);
    const body = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
    if (wanted && normalizeLabel(body).includes(wanted)) {
      return {
        ...result,
        coverage: coverageOf({
          stop: "blocked",
          container: result.coverage.container,
          rowsRead: result.coverage.rowsRead,
          scrolls,
          gaps: ["the text is in the page but could not be brought into view"],
        }),
      };
    }
  }
  return { ...result, coverage: { ...result.coverage, scrolls } };
}

/* ------------------------------------------------------------------ files */

export function landedFile(path: string): { ok: true; bytes: number } | { ok: false; reason: string } {
  if (!path || path.includes("\0")) return { ok: false, reason: "no file path" };
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return { ok: false, reason: "path is not a file" };
    if (stat.size <= 0) return { ok: false, reason: "file is empty" };
    return { ok: true, bytes: stat.size };
  } catch {
    return { ok: false, reason: "file does not exist" };
  }
}

export function uploadNames(paths: readonly string[]): string[] {
  return paths.map((path) => basename(path.replace(/\\/g, "/")));
}

export function uploadAccepted(input: {
  wanted: readonly string[];
  held: readonly string[];
  before: string;
  after: string;
}): { ok: boolean; detail: string } {
  const { wanted, held } = input;
  if (wanted.length && wanted.every((name) => held.includes(name))) {
    return { ok: true, detail: `file input holds ${wanted.join(", ")}` };
  }
  const count = (text: string, name: string) => text.split(name).length - 1;
  if (wanted.length && wanted.every((name) => count(input.after, name) > count(input.before, name))) {
    return { ok: true, detail: `page now shows ${wanted.join(", ")}` };
  }
  return { ok: false, detail: "the file input did not keep the files and the page did not show them" };
}

export async function heldFiles(input: ElementHandle): Promise<string[]> {
  return input
    .evaluate((node) => Array.from((node as HTMLInputElement).files ?? []).map((file) => file.name))
    .catch(() => []);
}

/* ------------------------------------------------------------------ effects */

export interface PageState {
  url: string;
  text: string;
  fields: string;
  aria: string;
  scroll: string;
  dialogs: number;
  focus: string;
}

const CLOCK = /\b\d{1,2}:\d{2}(?::\d{2})?(?:\s?[ap]m)?\b/gi;

export function stripClock(text: string): string {
  return text.replace(CLOCK, "#:#");
}

export async function readPageState(page: Page): Promise<PageState | null> {
  const state = await page
    .evaluate(() => {
      const hash = (value: string) => {
        let h = 5381;
        for (let i = 0; i < value.length; i += 1) h = (Math.imul(h, 33) + value.charCodeAt(i)) | 0;
        return `${value.length}:${h >>> 0}`;
      };
      const body = (document.body?.innerText ?? "").slice(0, 200_000);
      const text = body.replace(/\b\d{1,2}:\d{2}(?::\d{2})?(?:\s?[ap]m)?\b/gi, "#:#");
      const fields = Array.from(document.querySelectorAll("input, textarea, select, [contenteditable='true']"))
        .slice(0, 200)
        .map((node) => {
          const field = node as HTMLInputElement;
          if (field.type === "checkbox" || field.type === "radio") return field.checked ? "1" : "0";
          if (field.type === "password") return String(field.value.length);
          return typeof field.value === "string" ? field.value : (node as HTMLElement).innerText;
        })
        .join("|");
      const aria = Array.from(
        document.querySelectorAll(
          "[aria-expanded],[aria-selected],[aria-checked],[aria-pressed],[aria-hidden],[aria-current],[aria-valuenow],details,dialog,[hidden]",
        ),
      )
        .filter((node) => !node.closest("#__kitty_marks, #__agentos_marks, #__agentos_cursor"))
        .slice(0, 300)
        .map((node) =>
          ["aria-expanded", "aria-selected", "aria-checked", "aria-pressed", "aria-hidden", "aria-current", "aria-valuenow", "open", "hidden"]
            .map((name) => node.getAttribute(name) ?? "-")
            .join(","),
        )
        .join("|");
      const scrolls = [`${Math.round(scrollX)},${Math.round(scrollY)}`];
      const nodes = document.body ? document.body.querySelectorAll("*") : [];
      for (let i = 0; i < nodes.length && i < 4_000; i += 1) {
        const node = nodes[i];
        if (node && (node.scrollTop || node.scrollLeft)) {
          scrolls.push(`${i}:${Math.round(node.scrollLeft)},${Math.round(node.scrollTop)}`);
        }
      }
      const dialogs = Array.from(document.querySelectorAll("dialog[open], [role='dialog'], [role='alertdialog'], [aria-modal='true']")).filter(
        (node) => {
          const rect = node.getBoundingClientRect();
          const style = getComputedStyle(node);
          return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
        },
      ).length;
      const active = document.activeElement as HTMLElement | null;
      return {
        url: location.href,
        text: hash(`${document.title}\n${text}`),
        fields: hash(fields),
        aria: hash(aria),
        scroll: scrolls.join("|"),
        dialogs,
        focus: active ? `${active.tagName}#${active.id}|${active.getAttribute("aria-label") ?? ""}` : "",
      };
    })
    .catch(() => null);
  if (!state) return null;
  const frames = page.frames().slice(1, 6);
  for (const frame of frames) {
    const inner = await frame
      .evaluate(() => `${location.href}\n${(document.body?.innerText ?? "").slice(0, 20_000)}`)
      .catch(() => "");
    state.text += `|${inner.length}:${inner.slice(-40)}`;
  }
  return state;
}

export function stateEffect(before: PageState | null, after: PageState | null, action: string): ObservedEffect {
  if (!before || !after) return { status: "unknown", detail: "page state could not be read" };
  if (action === "scroll") {
    return before.scroll !== after.scroll
      ? { status: "verified", detail: "scroll position changed" }
      : { status: "none", detail: "scroll position did not change" };
  }
  const changes: string[] = [];
  if (before.url !== after.url) changes.push("url");
  if (before.text !== after.text) changes.push("text");
  if (before.fields !== after.fields) changes.push("fields");
  if (before.aria !== after.aria) changes.push("control state");
  if (before.dialogs !== after.dialogs) changes.push("dialog");
  if ((action === "key" || action === "focus") && before.focus !== after.focus) changes.push("focus");
  if (action === "key" && before.scroll !== after.scroll) changes.push("scroll");
  if (action === "drag" && before.scroll !== after.scroll) changes.push("scroll");
  return changes.length
    ? { status: "verified", detail: `${changes.join(", ")} changed` }
    : { status: "none", detail: "no page state changed" };
}

function withoutFocus(line: string): string {
  if (/^(textbox|searchbox|combobox|spinbutton|date|time)\b/.test(line)) return line;
  return line.replace(/\s\[([^\]]*)\]$/, (_all, states: string) => {
    const left = states.split(" ").filter((state) => state && state !== "focused");
    return left.length ? ` [${left.join(" ")}]` : "";
  });
}

/**
 * True when an outline diff holds only clock ticks or progress noise.
 * With ignoreFocus, focus moving between buttons and links is noise too.
 */
export function noiseOnlyDiff(diff: string, ignoreFocus = false): boolean {
  if (!diff || diff === "no change") return false;
  const lines = diff.split("\n").filter(Boolean);
  const removed = new Set<string>();
  const added = new Set<string>();
  for (const line of lines) {
    let body = line.slice(2).trim().replace(/^@e\d+\s+/, "");
    if (/^(timer|progressbar|meter)\b/.test(body)) continue;
    body = stripClock(body);
    if (ignoreFocus) body = withoutFocus(body);
    (line.startsWith("- ") ? removed : added).add(body);
  }
  if (!removed.size && !added.size) return true;
  return removed.size === added.size && [...removed].every((line) => added.has(line));
}

export function dialogAppeared(diff: string): boolean {
  if (!diff || diff === "no change") return false;
  return diff.split("\n").some((line) => /^\+\s+(?:@e\d+\s+)?(?:alert)?dialog\b/.test(line));
}

export type EffectStage = "not_issued" | "input_dispatched" | "effect_observed" | "task_completed";

const OBSERVING = new Set([
  "plan",
  "tabs",
  "snapshot",
  "look",
  "screenshot",
  "zoom",
  "find",
  "read",
  "reader",
  "extract",
  "wait",
  "wait_for",
  "marks",
  "form_model",
  "read_pdf",
  "desktop",
  "print_pdf",
  "download",
]);

const DELIVERABLES = new Set([
  "type",
  "select",
  "select_option",
  "set_checked",
  "set_date",
  "set_time",
  "set_field",
  "fill_form",
  "upload",
  "download",
  "navigate",
  "new_tab",
  "scroll_until",
  "wait_for",
  "dialog",
  "vault_fill",
]);

export function failureClassOf(row: Record<string, unknown>): ActionFailureClass {
  if (typeof row.failureClass === "string") return row.failureClass as ActionFailureClass;
  const error = typeof row.error === "string" ? row.error : "";
  if (error.startsWith("OCCLUDED")) return "occluded";
  if (error.startsWith("STALE_REF") || error.startsWith("MOVED")) return "stale_ref";
  if (error.startsWith("AMBIGUOUS")) return "ambiguous_target";
  if (row.blockedSignature) return "loop";
  if (typeof row.expectation === "string" && /^did not see/i.test(row.expectation)) return "expect_miss";
  if (row.askUser === true) return "auth_required";
  return "none";
}

/**
 * Label how far an action got. Input being sent, a change being seen, and the
 * intended result being confirmed are separate stages.
 */
export function withEffectStage(
  request: { action: string; expect?: string },
  result: unknown,
): unknown {
  if (!result || typeof result !== "object" || Array.isArray(result)) return result;
  const row = { ...(result as Record<string, unknown>) };
  if (!("ok" in row) && !("action" in row)) return result;
  const action = request.action;
  if (action === "plan" || action === "tabs") return result;
  const observing = OBSERVING.has(action) || (action === "dialog" && row.armed === true && row.ok === true);
  if (row.pendingDialog) row.verified = false;
  const error = typeof row.error === "string" ? row.error : "";
  const refused =
    row.refused === true ||
    row.askUser === true ||
    row.stopped === true ||
    /^(STALE_REF|OCCLUDED|AMBIGUOUS|MOVED|DIALOG_PENDING|submit blocked)/.test(error);
  const inputIssued =
    typeof row.inputIssued === "boolean"
      ? row.inputIssued
      : !observing && !refused && (row.ok === true || row.changed !== undefined || Boolean(row.pendingDialog));
  const verified = row.verified === true;
  let effect = row.observedEffect as ObservedEffect | undefined;
  if (!effect || typeof effect !== "object") {
    if (row.pendingDialog) effect = { status: "unexpected", detail: "a dialog is waiting for an answer" };
    else if (verified) effect = { status: "verified", detail: String(row.expectation ?? "effect observed") };
    else if (row.verified === false) effect = { status: "none", detail: String(row.expectation ?? "no confirming effect") };
    else if (row.changed === true) effect = { status: "verified", detail: "page changed" };
    else effect = { status: "unknown", detail: "no effect check ran" };
  } else if (row.pendingDialog) {
    effect = { status: "unexpected", detail: "a dialog is waiting for an answer" };
  } else if (row.verified === false && effect.status === "verified") {
    effect = { status: "unexpected", detail: effect.detail };
  }
  const expectSeen =
    Boolean(request.expect) && verified && typeof row.expectation === "string" && /^saw /i.test(row.expectation);
  const deliverable = DELIVERABLES.has(action) && verified && row.ok !== false;
  const taskCompleted =
    !row.pendingDialog &&
    row.ok !== false &&
    !row.dialogOpened &&
    (expectSeen || (deliverable && !request.expect) || (Boolean(row.downloadLanded) && verified && !request.expect));
  const stage: EffectStage = taskCompleted
    ? "task_completed"
    : effect.status === "verified"
      ? "effect_observed"
      : inputIssued
        ? "input_dispatched"
        : "not_issued";
  const failureClass = failureClassOf(row);
  return {
    ...row,
    inputIssued,
    observedEffect: effect,
    taskCompleted,
    stage,
    ...(failureClass !== "none" ? { failureClass } : {}),
  };
}
