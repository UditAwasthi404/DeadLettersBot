/**
 * Numbered screen marks for HostComputer.
 *
 * The model is poor at reading pixel coordinates off a screenshot, so each
 * capture is labelled with boxes from UI Automation, Windows OCR and the icon
 * detector. The model clicks a mark number; the desktop clicks that box.
 */

import { capturePixelDigest } from "./host-capture";

export type HostMarkSource = "uia" | "ocr" | "icon";

export interface HostMarkBox {
  name: string;
  source: HostMarkSource;
  role?: string;
  scope?: "window" | "taskbar";
  left: number;
  top: number;
  w: number;
  h: number;
}

export interface HostMark extends HostMarkBox {
  id: number;
  /** Center in screenshot pixels. */
  x: number;
  y: number;
}

export const HOST_MARK_LIMIT = 80;

/** Strip VS Code/Electron Private Use Area icon glyphs and Win32 '&' mnemonics. */
export function cleanMarkLabel(raw: string): string {
  const withoutGlyphs = raw
    .replace(/(?:[\uE000-\uF8FF]|\u200B|\u200C|\u200D|\uFEFF)/g, " ")
    .split("&&")
    .map((part) => part.replace(/&(?=[A-Za-z0-9])/g, ""))
    .join("&");
  return withoutGlyphs.replace(/\s+/g, " ").trim();
}

function area(box: HostMarkBox): number {
  return Math.max(0, box.w) * Math.max(0, box.h);
}

function overlapRatio(a: HostMarkBox, b: HostMarkBox): number {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.left + a.w, b.left + b.w);
  const bottom = Math.min(a.top + a.h, b.top + b.h);
  const inter = Math.max(0, right - left) * Math.max(0, bottom - top);
  const areaA = area(a);
  const areaB = area(b);
  const smaller = Math.min(areaA, areaB);
  const larger = Math.max(areaA, areaB);
  if (smaller <= 0) return 0;
  // A large editor/pane container must not swallow a small named UIA button inside it.
  if (a.source === "uia" && b.source === "uia" && larger > smaller * 5) {
    const union = areaA + areaB - inter;
    return union > 0 ? inter / union : 0;
  }
  return inter / smaller;
}

function centerInside(inner: HostMarkBox, outer: HostMarkBox): boolean {
  const x = inner.left + inner.w / 2;
  const y = inner.top + inner.h / 2;
  return x >= outer.left && y >= outer.top && x <= outer.left + outer.w && y <= outer.top + outer.h;
}

const WINDOW_CHROME =
  /^(minimi[sz]e|maximi[sz]e|restore|close|close tab|new tab|tab search|back|forward|reload|refresh|view site information|bookmark this tab|add this page to favou?rites.*|extensions|settings and more.*|workspace button|open gemini in chrome|ask google|control your music.*|enter reading mode.*)$/i;

/** Tab titles in the top strip, including OCR text UI Automation did not expose. */
function tabStripTitle(box: HostMarkBox): boolean {
  if (box.name === "icon" || box.name.length < 8) return false;
  if (box.top + box.h / 2 > 52) return false;
  return box.role === "TabItem" || box.source === "ocr";
}

/** Window buttons, browser toolbar, tabs and the taskbar go after the app's own content. */
function chromePriority(box: HostMarkBox): number {
  if (box.scope === "taskbar") return 2;
  if (box.source !== "uia") return 0;
  if (WINDOW_CHROME.test(box.name) || /\bmemory usage\b/i.test(box.name)) return 1;
  return 0;
}

function rolePriority(role: string | undefined): number {
  if (role === "Edit" || role === "ComboBox") return 0;
  if (
    role === "Button" ||
    role === "SplitButton" ||
    role === "CheckBox" ||
    role === "RadioButton" ||
    role === "MenuItem" ||
    role === "TabItem" ||
    role === "Hyperlink"
  ) {
    return 0;
  }
  if (role === "Document") return 2;
  return 3;
}

/**
 * UI Automation wins, then OCR text, then unnamed icons. A later box is dropped
 * when it sits on top of one already kept.
 */
export function mergeMarks(
  boxes: readonly HostMarkBox[],
  limit = HOST_MARK_LIMIT,
  bounds?: { width: number; height: number },
): HostMark[] {
  const rank: Record<HostMarkSource, number> = { uia: 0, ocr: 1, icon: 2 };
  const cleaned = boxes.map((box) => ({
    ...box,
    name: box.source === "icon" ? "icon" : cleanMarkLabel(box.name),
  }));
  const taskbar = cleaned.filter((box) => box.scope === "taskbar");
  let taskbarTop = taskbar.length
    ? Math.min(...taskbar.map((box) => box.top))
    : Number.POSITIVE_INFINITY;
  const taskbarBottom = taskbar.length ? Math.max(...taskbar.map((box) => box.top + box.h)) : 0;
  if (taskbarBottom - taskbarTop > 120) taskbarTop = Number.POSITIVE_INFINITY;
  const tier = (box: HostMarkBox): number => {
    const chrome = chromePriority(box);
    if (chrome === 2) return 4;
    if (box.source !== "uia" && box.top >= taskbarTop - 4 && box.top + box.h <= taskbarBottom + 4) {
      return 5;
    }
    if (chrome === 1) return 1.5;
    return rank[box.source];
  };
  // Overlap is resolved in source order so UIA still beats OCR on the same spot.
  const ordered = [...cleaned].sort(
    (a, b) => rank[a.source] - rank[b.source] || rolePriority(a.role) - rolePriority(b.role),
  );
  const kept: HostMarkBox[] = [];
  for (const box of ordered) {
    if (box.w < 6 || box.h < 6) continue;
    if (!box.name && box.source !== "icon") continue;
    if (bounds) {
      const cx = box.left + box.w / 2;
      const cy = box.top + box.h / 2;
      if (cx < 0 || cy < 0 || cx >= bounds.width || cy >= bounds.height) continue;
    }
    const covered = kept.some(
      (other) =>
        overlapRatio(box, other) > 0.55 || (box.source !== "uia" && centerInside(box, other)),
    );
    if (covered) continue;
    kept.push(box);
  }
  const ranked = kept
    .map((box, index) => ({ box, index, tier: tier(box) }))
    .sort((a, b) => a.tier - b.tier || a.index - b.index);
  // Keep a handful of window and taskbar controls even on a crowded screen.
  // Browser tab titles sit in the top strip and are easy to lose behind page links.
  const tabStrip = ranked
    .filter((row) => tabStripTitle(row.box))
    .slice(0, Math.min(12, Math.floor(limit / 6)));
  const chrome = ranked
    .filter((row) => row.tier === 1.5 || row.tier === 4)
    .slice(0, Math.min(8, Math.floor(limit / 8)));
  const reserved = [...tabStrip, ...chrome.filter((row) => !tabStrip.includes(row))];
  const reservedSet = new Set(reserved);
  const rest = ranked.filter((row) => !reservedSet.has(row)).slice(0, limit - reserved.length);
  const chosen = [...rest, ...reserved]
    .sort((a, b) => a.tier - b.tier || a.index - b.index)
    .map((row) => row.box);
  return chosen.map((box, index) => ({
    ...box,
    name: box.name.slice(0, 80) || "icon",
    id: index + 1,
    x: Math.round(box.left + box.w / 2),
    y: Math.round(box.top + box.h / 2),
  }));
}

export interface ScreenArea {
  left: number;
  top: number;
  w: number;
  h: number;
}

/** One piece of text read off the screen. */
export interface ScreenBlock {
  text: string;
  source: HostMarkSource;
  bounds: ScreenArea;
  /** Zero-based position in reading order. */
  readingOrder: number;
  /** Zero-based visual row. */
  row?: number;
  /** Zero-based position within the row. */
  column?: number;
  /** This block looks like a heading. */
  isHeading?: true;
  /** Text of the nearest heading above this block. */
  heading?: string;
  /** 0..1 doubt about this reading, present only when there is a reason. */
  uncertainty?: number;
  /** Caller's key, carried through in merged mode only. */
  key?: number;
}

/** A box for merged mode, which orders text from every source. */
export interface MergedScreenBox extends HostMarkBox {
  key?: number;
}

export interface ScreenReadOptions {
  /** Order boxes of every source together. Boxes are assumed already deduplicated. */
  merged?: boolean;
}

export const SCREEN_TEXT_LIMIT = 3_600;

/** Where the next page of screen text starts. */
export interface ScreenTextContinuation {
  /** `readingOrder` of the next block. */
  block: number;
  /** Character offset inside that block, when one block is longer than a page. */
  offset?: number;
}

export interface ScreenTextPage {
  text: string;
  truncated: boolean;
  continuation: ScreenTextContinuation | null;
}

function joinsRow(row: readonly HostMarkBox[], line: HostMarkBox): boolean {
  const head = row[0];
  if (!head) return false;
  if (Math.abs(line.top - head.top) <= Math.max(3, head.h / 2)) return true;
  // A lone "." or "-" is short and sits low, so match it against the row's tallest piece.
  const anchor = row.reduce((tallest, box) => (box.h > tallest.h ? box : tallest), head);
  const [short, tall] = line.h <= anchor.h ? [line, anchor] : [anchor, line];
  if (short.h <= 0 || short.h > tall.h * 0.6 || short.name.length > 1) return false;
  const middle = short.top + short.h / 2;
  return middle >= tall.top && middle <= tall.top + tall.h;
}

function comparableText(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function matchingControl(box: HostMarkBox, controls: readonly HostMarkBox[]): HostMarkBox | null {
  const size = area(box);
  if (size <= 0) return null;
  let best: HostMarkBox | null = null;
  for (const control of controls) {
    const ratio = area(control) / size;
    if (ratio < 0.25 || ratio > 4 || overlapRatio(box, control) < 0.6) continue;
    if (!best || area(control) < area(best)) best = control;
  }
  return best;
}

function blockUncertainty(box: HostMarkBox, control: HostMarkBox | null): number | undefined {
  if (box.name.includes("\uFFFD")) return 0.7;
  if (!control) return undefined;
  const read = comparableText(box.name);
  const named = comparableText(cleanMarkLabel(control.name));
  if (!read || !named || read.includes(named) || named.includes(read)) return undefined;
  return 0.5;
}

/**
 * Rows for mixed sources. Control boxes are taller than glyph boxes, so compare
 * centers, and never stack two boxes that sit above one another.
 */
function mergedRows(lines: readonly MergedScreenBox[]): MergedScreenBox[][] {
  const rows: MergedScreenBox[][] = [];
  const middle = (box: HostMarkBox) => box.top + box.h / 2;
  const sorted = [...lines].sort((a, b) => middle(a) - middle(b) || a.left - b.left);
  for (const line of sorted) {
    const row = rows[rows.length - 1];
    const head = row?.[0];
    if (row && head) {
      const anchor = row.reduce((tallest, box) => (box.h > tallest.h ? box : tallest), head);
      const short = Math.min(anchor.h, line.h);
      const tall = Math.max(anchor.h, line.h);
      const gap = Math.abs(middle(anchor) - middle(line));
      const stacked = row.some((box) => {
        const overlap = Math.min(box.left + box.w, line.left + line.w) - Math.max(box.left, line.left);
        return overlap > Math.min(box.w, line.w) * 0.5 && Math.abs(middle(box) - middle(line)) > short * 0.5;
      });
      const reach = tall > short * 3 ? Math.max(short, Math.min(tall / 2, short * 1.5)) : tall / 2;
      if (!stacked && gap <= Math.max(3, reach)) {
        row.push(line);
        continue;
      }
    }
    rows.push([line]);
  }
  return rows;
}

function mergedBlocks(boxes: readonly MergedScreenBox[]): ScreenBlock[] {
  const lines = boxes
    .map((box) => ({ ...box, name: box.name.replace(/\s+/g, " ").trim() }))
    .filter((box) => box.name.length > 0);
  const heights = lines
    .filter((line) => line.name.length > 1 && line.h > 0)
    .map((line) => line.h)
    .sort((a, b) => a - b);
  const median = heights[Math.floor(heights.length / 2)] ?? 0;
  const blocks: ScreenBlock[] = [];
  let heading: string | undefined;
  mergedRows(lines).forEach((row, rowIndex) => {
    row.sort((a, b) => a.left - b.left);
    row.forEach((box, column) => {
      const role = (box.role ?? "").toLowerCase();
      const isHeading =
        role === "heading" ||
        role === "header" ||
        (!role || role === "text") &&
          row.length === 1 &&
          heights.length >= 3 &&
          median > 0 &&
          box.h >= median * 1.4 &&
          box.h <= median * 3 &&
          box.name.length <= 120 &&
          /\p{L}/u.test(box.name);
      blocks.push({
        text: box.name,
        source: box.source,
        bounds: { left: box.left, top: box.top, w: box.w, h: box.h },
        readingOrder: blocks.length,
        row: rowIndex,
        column,
        ...(isHeading ? { isHeading: true as const } : heading ? { heading } : {}),
        ...(box.name.includes("\uFFFD") ? { uncertainty: 0.7 } : {}),
        ...(box.key !== undefined ? { key: box.key } : {}),
      });
      if (isHeading) heading = box.name;
    });
  });
  return blocks;
}

/** OCR text as structured blocks in reading order, without the taskbar. */
export function readScreenBlocks(
  boxes: readonly HostMarkBox[],
  options?: ScreenReadOptions,
): ScreenBlock[] {
  if (options?.merged) return mergedBlocks(boxes);
  const taskbar = boxes.filter((box) => box.scope === "taskbar");
  const taskbarTop = taskbar.length
    ? Math.min(...taskbar.map((box) => box.top))
    : Number.POSITIVE_INFINITY;
  const taskbarBottom = taskbar.length ? Math.max(...taskbar.map((box) => box.top + box.h)) : 0;
  const floor = taskbarBottom - taskbarTop > 120 ? Number.POSITIVE_INFINITY : taskbarTop;
  // Keep every non-empty piece: a single digit, sign or currency symbol is real content.
  const lines = boxes
    .filter((box) => box.source === "ocr" && box.scope !== "taskbar" && box.top < floor - 2)
    .map((box) => ({ ...box, name: box.name.replace(/\s+/g, " ").trim() }))
    .filter((box) => box.name.length > 0)
    .sort((a, b) => a.top - b.top || a.left - b.left);
  // Pieces on the same row stay together, so a label keeps its value.
  const rows: HostMarkBox[][] = [];
  for (const line of lines) {
    const row = rows[rows.length - 1];
    if (row && joinsRow(row, line)) row.push(line);
    else rows.push([line]);
  }
  const heights = lines
    .filter((line) => line.name.length > 1 && line.h > 0)
    .map((line) => line.h)
    .sort((a, b) => a - b);
  const median = heights[Math.floor(heights.length / 2)] ?? 0;
  const controls = boxes.filter(
    (box) => box.source === "uia" && box.scope !== "taskbar" && box.name.trim(),
  );
  const blocks: ScreenBlock[] = [];
  let heading: string | undefined;
  rows.forEach((row, rowIndex) => {
    row.sort((a, b) => a.left - b.left);
    row.forEach((box, column) => {
      const control = matchingControl(box, controls);
      const role = box.role ?? control?.role;
      const isHeading =
        role === "Header" ||
        role === "Heading" ||
        (row.length === 1 &&
          heights.length >= 3 &&
          median > 0 &&
          box.h >= median * 1.4 &&
          box.name.length <= 120 &&
          /\p{L}/u.test(box.name));
      const uncertainty = blockUncertainty(box, control);
      blocks.push({
        text: box.name,
        source: box.source,
        bounds: { left: box.left, top: box.top, w: box.w, h: box.h },
        readingOrder: blocks.length,
        row: rowIndex,
        column,
        ...(isHeading ? { isHeading: true as const } : heading ? { heading } : {}),
        ...(uncertainty !== undefined ? { uncertainty } : {}),
      });
      if (isHeading) heading = box.name;
    });
  });
  return blocks;
}

/** Screen blocks grouped by visual row, each row ordered left to right. */
export function screenBlockRows(blocks: readonly ScreenBlock[]): ScreenBlock[][] {
  const rows: ScreenBlock[][] = [];
  let last: number | undefined;
  for (const block of [...blocks].sort((a, b) => a.readingOrder - b.readingOrder)) {
    const row = rows[rows.length - 1];
    const head = row?.[0];
    const same =
      head !== undefined &&
      (block.row !== undefined && last !== undefined
        ? block.row === last
        : Math.abs(block.bounds.top - head.bounds.top) <= Math.max(3, head.bounds.h / 2));
    if (row && same) row.push(block);
    else rows.push([block]);
    last = block.row;
  }
  for (const row of rows) row.sort((a, b) => a.bounds.left - b.bounds.left);
  return rows;
}

export interface ScreenTableCells {
  /** Blocks under each header, in header order. */
  cells: ScreenBlock[][];
  /** Blocks that straddle two columns or sit outside the table. */
  unplaced: ScreenBlock[];
}

/** Place one row of screen blocks under the header blocks above them. */
export function placeScreenCells(
  headers: readonly ScreenBlock[],
  row: readonly ScreenBlock[],
): ScreenTableCells {
  const cells: ScreenBlock[][] = headers.map(() => []);
  const unplaced: ScreenBlock[] = [];
  const first = headers[0];
  const last = headers[headers.length - 1];
  if (!first || !last) return { cells, unplaced: [...row] };
  const edges: number[] = [];
  for (let i = 1; i < headers.length; i += 1) {
    const prev = headers[i - 1]?.bounds;
    const next = headers[i]?.bounds;
    if (!prev || !next) continue;
    const prevRight = prev.left + prev.w;
    edges.push(next.left > prevRight ? (prevRight + next.left) / 2 : next.left);
  }
  const spacing =
    headers.length > 1 ? (last.bounds.left - first.bounds.left) / (headers.length - 1) : 200;
  const minLeft = first.bounds.left - Math.max(24, spacing / 2);
  const maxRight = last.bounds.left + Math.max(last.bounds.w, spacing) + 24;
  for (const block of row) {
    const { left, w } = block.bounds;
    const right = left + w;
    const center = left + w / 2;
    if (center < minLeft || center > maxRight) {
      unplaced.push(block);
      continue;
    }
    // A block that covers the header text of two columns cannot be split reliably.
    const covered = headers.filter((header) => {
      const middle = header.bounds.left + header.bounds.w / 2;
      return left <= middle && right >= middle;
    }).length;
    if (covered > 1) {
      unplaced.push(block);
      continue;
    }
    let column = headers.findIndex(
      (header) => Math.abs(header.bounds.left - left) <= Math.max(8, header.bounds.h),
    );
    if (column < 0) {
      column = 0;
      while (column < edges.length && center >= (edges[column] ?? Number.POSITIVE_INFINITY)) {
        column += 1;
      }
    }
    cells[column]?.push(block);
  }
  return { cells, unplaced };
}

function pageLimit(limit: number): number {
  if (!Number.isFinite(limit)) return limit > 0 ? Number.POSITIVE_INFINITY : 1;
  return Math.max(1, Math.floor(limit));
}

function pageBlocks(
  blocks: readonly ScreenBlock[],
  limit: number,
  from?: ScreenTextContinuation | number | null,
): ScreenTextPage {
  const budget = pageLimit(limit);
  const start = typeof from === "number" ? { block: from } : from;
  let index = Math.min(blocks.length, Math.max(0, Math.floor(start?.block ?? 0) || 0));
  let offset = Math.max(0, Math.floor(start?.offset ?? 0) || 0);
  if (offset >= (blocks[index]?.text.length ?? 0) && offset > 0) {
    index = Math.min(blocks.length, index + 1);
    offset = 0;
  }
  let text = "";
  let lastRow: number | undefined;
  let rowStart = { index, offset, length: 0 };
  while (index < blocks.length) {
    const block = blocks[index];
    if (!block) break;
    const piece = block.text.slice(offset);
    const sameRow = text.length > 0 && block.row === lastRow;
    const separator = !text ? "" : sameRow ? " | " : "\n";
    if (text.length + separator.length + piece.length <= budget) {
      if (!sameRow) rowStart = { index, offset, length: text.length };
      text += separator + piece;
      lastRow = block.row;
      index += 1;
      offset = 0;
      continue;
    }
    if (text) {
      // Prefer ending on a whole row when that keeps most of the page.
      if (sameRow && rowStart.length >= budget / 2) {
        text = text.slice(0, rowStart.length);
        index = rowStart.index;
        offset = rowStart.offset;
      }
      break;
    }
    // One block is longer than a whole page: break at a space when there is one.
    const space = piece.lastIndexOf(" ", budget);
    const cut = space > 0 ? space : budget;
    text = piece.slice(0, cut);
    offset += cut;
    while (block.text[offset] === " ") offset += 1;
    if (offset >= block.text.length) {
      index += 1;
      offset = 0;
    }
    break;
  }
  const truncated = index < blocks.length;
  return {
    text,
    truncated,
    continuation: truncated ? { block: index, ...(offset ? { offset } : {}) } : null,
  };
}

/** One page of screen text. Pass `continuation` back to read the next page. */
export function readScreenTextPage(
  boxes: readonly HostMarkBox[],
  limit?: number,
  continuation?: ScreenTextContinuation | number | null,
  options?: ScreenReadOptions,
): ScreenTextPage;
/** One page of blocks that are already ordered. */
export function readScreenTextPage(
  blocks: readonly ScreenBlock[],
  limit: number | undefined,
  continuation: ScreenTextContinuation | number | null | undefined,
  options: { blocks: true },
): ScreenTextPage;
export function readScreenTextPage(
  input: readonly HostMarkBox[] | readonly ScreenBlock[],
  limit = SCREEN_TEXT_LIMIT,
  continuation?: ScreenTextContinuation | number | null,
  options?: ScreenReadOptions | { blocks: true },
): ScreenTextPage {
  if (options && "blocks" in options) {
    return wholeCharacterPage(input as readonly ScreenBlock[], limit, continuation);
  }
  return pageBlocks(readScreenBlocks(input as readonly HostMarkBox[], options), limit, continuation);
}

/** Like pageBlocks, but a cut inside a long block never splits a surrogate pair. */
function wholeCharacterPage(
  blocks: readonly ScreenBlock[],
  limit: number,
  from?: ScreenTextContinuation | number | null,
): ScreenTextPage {
  const page = pageBlocks(blocks, limit, from);
  const next = page.continuation;
  if (!next?.offset) return page;
  const text = blocks[next.block]?.text ?? "";
  const code = text.charCodeAt(next.offset - 1);
  if (code < 0xd800 || code > 0xdbff) return page;
  if (page.text.length > 1) {
    return { ...page, text: page.text.slice(0, -1), continuation: { ...next, offset: next.offset - 1 } };
  }
  const offset = next.offset + 1;
  const more = offset < text.length;
  const following = more ? { block: next.block, offset } : next.block + 1 < blocks.length ? { block: next.block + 1 } : null;
  return { text: page.text + text.charAt(next.offset), truncated: following !== null, continuation: following };
}

function continuationMarker(next: ScreenTextContinuation): string {
  const at = next.offset ? `${next.block}:${next.offset}` : String(next.block);
  return `\n[more screen text; continuation ${at}]`;
}

/** OCR lines in reading order, without the taskbar, for reading page content. */
export function readScreenText(boxes: readonly HostMarkBox[], limit = SCREEN_TEXT_LIMIT): string {
  const blocks = readScreenBlocks(boxes);
  const page = pageBlocks(blocks, limit);
  if (!page.continuation) return page.text;
  const budget = pageLimit(limit);
  const reserve = continuationMarker({ block: blocks.length, offset: budget }).length;
  // Leave room for the marker so the whole result stays within the limit.
  const fitted = budget > reserve * 2 ? pageBlocks(blocks, budget - reserve) : page;
  return fitted.continuation ? fitted.text + continuationMarker(fitted.continuation) : fitted.text;
}

function insideArea(x: number, y: number, areas: readonly ScreenArea[]): boolean {
  return areas.some((a) => x >= a.left && x < a.left + a.w && y >= a.top && y < a.top + a.h);
}

/**
 * Content fingerprint of a BGRA frame. Unlike a coarse average hash it changes
 * when the text on a page changes. `ignore` covers our own overlay.
 */
export function screenFingerprint(
  bgra: Uint8Array,
  width: number,
  height: number,
  ignore: readonly ScreenArea[] = [],
): string {
  if (!ignore.length) return capturePixelDigest(bgra).slice(0, 16);
  // The fingerprint must never alter the bitmap that will be redacted and
  // encoded. Buffer.slice() can alias its source, so take an explicit copy.
  const content = new Uint8Array(bgra);
  for (const area of ignore) {
    const x0 = Math.max(0, Math.floor(area.left));
    const y0 = Math.max(0, Math.floor(area.top));
    const x1 = Math.min(width, Math.ceil(area.left + area.w));
    const y1 = Math.min(height, Math.ceil(area.top + area.h));
    if (x1 <= x0 || y1 <= y0) continue;
    for (let y = y0; y < y1; y += 1) {
      content.fill(0, (y * width + x0) * 4, (y * width + x1) * 4);
    }
  }
  return capturePixelDigest(content).slice(0, 16);
}

/** Drop OCR lines that read our own control overlay. */
export function withoutOverlayText(
  boxes: readonly HostMarkBox[],
  areas: readonly ScreenArea[],
): HostMarkBox[] {
  if (!areas.length) return [...boxes];
  return boxes.filter(
    (box) => box.source !== "ocr" || !insideArea(box.left + box.w / 2, box.top + box.h / 2, areas),
  );
}

export function findMark(marks: readonly HostMark[], id: number): HostMark | null {
  return marks.find((mark) => mark.id === id) ?? null;
}

/** 5x7 digits, one bit per pixel, rows top to bottom. */
const DIGITS = [
  "01110 10001 10001 10001 10001 10001 01110",
  "00100 01100 00100 00100 00100 00100 01110",
  "01110 10001 00001 00010 00100 01000 11111",
  "11110 00001 00001 01110 00001 00001 11110",
  "00010 00110 01010 10010 11111 00010 00010",
  "11111 10000 11110 00001 00001 10001 01110",
  "01110 10000 10000 11110 10001 10001 01110",
  "11111 00001 00010 00100 01000 01000 01000",
  "01110 10001 10001 01110 10001 10001 01110",
  "01110 10001 10001 01111 00001 00001 01110",
];

function setPixel(
  bgra: Buffer,
  width: number,
  height: number,
  x: number,
  y: number,
  b: number,
  g: number,
  r: number,
): void {
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  const i = (y * width + x) * 4;
  bgra[i] = b;
  bgra[i + 1] = g;
  bgra[i + 2] = r;
  bgra[i + 3] = 255;
}

function drawDigit(
  bgra: Buffer,
  width: number,
  height: number,
  digit: number,
  ox: number,
  oy: number,
  scale: number,
): void {
  const rows = DIGITS[digit]?.split(" ") ?? [];
  for (let row = 0; row < rows.length; row += 1) {
    const bits = rows[row] ?? "";
    for (let col = 0; col < bits.length; col += 1) {
      if (bits[col] !== "1") continue;
      for (let dy = 0; dy < scale; dy += 1) {
        for (let dx = 0; dx < scale; dx += 1) {
          setPixel(bgra, width, height, ox + col * scale + dx, oy + row * scale + dy, 20, 20, 20);
        }
      }
    }
  }
}

/** Draw boxes and number badges onto a BGRA bitmap, in place. */
export function paintMarks(
  bgra: Buffer,
  width: number,
  height: number,
  marks: readonly HostMark[],
): void {
  for (const mark of marks) {
    const left = Math.round(mark.left);
    const top = Math.round(mark.top);
    const right = Math.round(mark.left + mark.w);
    const bottom = Math.round(mark.top + mark.h);
    for (let x = left; x <= right; x += 1) {
      setPixel(bgra, width, height, x, top, 0, 210, 255);
      setPixel(bgra, width, height, x, bottom, 0, 210, 255);
    }
    for (let y = top; y <= bottom; y += 1) {
      setPixel(bgra, width, height, left, y, 0, 210, 255);
      setPixel(bgra, width, height, right, y, 0, 210, 255);
    }
    const label = String(mark.id);
    const scale = 2;
    const badgeW = label.length * 6 * scale + 4;
    const badgeH = 7 * scale + 4;
    const bx = Math.max(0, Math.min(width - badgeW, left));
    const by = Math.max(0, top - badgeH);
    for (let y = by; y < by + badgeH; y += 1) {
      for (let x = bx; x < bx + badgeW; x += 1) {
        setPixel(bgra, width, height, x, y, 0, 220, 255);
      }
    }
    for (let i = 0; i < label.length; i += 1) {
      drawDigit(bgra, width, height, Number(label[i]), bx + 2 + i * 6 * scale, by + 2, scale);
    }
  }
}
