/**
 * Merges DOM, native and OCR text into ordered reading blocks.
 * Nothing here touches Electron.
 */
import { createHash } from "node:crypto";
import {
  type MergedScreenBox,
  SCREEN_TEXT_LIMIT,
  type ScreenArea,
  type ScreenBlock,
  type ScreenTextContinuation,
  type ScreenTextPage,
  placeScreenCells,
  readScreenBlocks,
  readScreenTextPage,
  screenBlockRows,
} from "./host-marks";

export type HostTextSource = "dom" | "uia" | "ocr";

/** One piece of text in canonical frame pixels. */
export interface HostTextCell {
  text: string;
  source: HostTextSource;
  role?: string;
  left: number;
  top: number;
  w: number;
  h: number;
  clipped?: boolean;
  /** A protected field. Its area is treated as a mask. */
  secret?: boolean;
  /** Taskbar cells are left out of the reading. */
  scope?: "window" | "taskbar";
}

export type HostReadStatus =
  | "complete"
  | "empty"
  | "truncated"
  | "timeout"
  | "unavailable"
  | "failed"
  | "skipped";

export interface HostReadBlock {
  id: string;
  text: string;
  source: HostTextSource;
  bounds: ScreenArea;
  readingOrder: number;
  row: number;
  column: number;
  /** Short relation code, such as `cell:2:1` or `heading`. */
  relation?: string;
  uncertainty?: number;
  /** Only part of this text was visible or captured. */
  clipped?: boolean;
}

export interface HostReadConflict {
  area: ScreenArea;
  primary: HostTextCell;
  other: HostTextCell;
  kind: "amount" | "identifier" | "target";
}

export interface HostReading {
  blocks: HostReadBlock[];
  /** First page of text, within SCREEN_TEXT_LIMIT. */
  text: string;
  coverage: "visible" | "partially_read";
  /** Short machine-readable reason when coverage is partial. */
  detail?: string;
  /** Opaque continuation token for the rest of the text. */
  continuation?: string;
  conflicts: HostReadConflict[];
  /** Conflicts a reread settled. */
  settled?: Array<HostReadConflict & { chosen: "primary" | "other" }>;
}

export interface HostReadingInput {
  dom?: {
    cells: readonly HostTextCell[];
    status: HostReadStatus;
    viewport?: ScreenArea;
    uncovered?: readonly ScreenArea[];
  };
  uia?: {
    cells: readonly HostTextCell[];
    status: HostReadStatus;
    uncovered?: readonly ScreenArea[];
  };
  ocr?: { cells: readonly HostTextCell[]; status: HostReadStatus };
  /** Areas already masked. Any cell touching one is dropped. */
  masks?: readonly ScreenArea[];
  limit?: number;
  /** Only cells centered inside this area are read. */
  area?: ScreenArea;
  /** When the expected and actual window or document differ, nothing is read. */
  focus?: { expected: string; actual: string };
  /**
   * Let the dissenting source overturn an intact trusted value by repeating
   * itself. Off by default, since a repeated OCR error is not new evidence.
   */
  acceptRepeatedReread?: boolean;
}

const RANK: Record<HostTextSource, number> = { dom: 0, uia: 1, ocr: 2 };
const SOURCES: readonly HostTextSource[] = ["dom", "uia", "ocr"];
const MAX_CELLS = 2_000;
const MAX_REREADS = 5;
const REREAD_TIMEOUT_MS = 2_000;
const MAX_LIMIT = 100_000;

const TARGET_ROLES = new Set([
  "button",
  "splitbutton",
  "link",
  "hyperlink",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "tab",
  "tabitem",
  "checkbox",
  "radio",
  "radiobutton",
  "switch",
  "option",
]);
const FIELD_ROLES = new Set([
  "edit",
  "textbox",
  "searchbox",
  "combobox",
  "spinbutton",
  "input",
  "textarea",
]);
const CONTROL_ROLES = new Set([
  ...TARGET_ROLES,
  ...FIELD_ROLES,
  "slider",
  "scrollbar",
  "thumb",
  "spinner",
  "progressbar",
  "image",
  "img",
  "separator",
  "tooltip",
]);
const CONTAINER_ROLES = new Set([
  "window",
  "pane",
  "group",
  "toolbar",
  "titlebar",
  "menubar",
  "menu",
  "statusbar",
  "appbar",
  "list",
  "listbox",
  "tree",
  "table",
  "datagrid",
  "grid",
  "treegrid",
  "calendar",
  "region",
  "main",
  "navigation",
  "banner",
  "complementary",
  "form",
  "dialog",
  "application",
  "tablist",
  "tabpanel",
]);
const HEADER_ROLES = new Set(["columnheader", "headeritem"]);
const CELL_ROLES = new Set(["cell", "gridcell", "rowheader", "dataitem", ...HEADER_ROLES]);
const SECRET_ROLE = /password|passwd|secure.?text/i;

// ---------- geometry ----------

function validArea(a: ScreenArea | null | undefined): a is ScreenArea {
  return (
    !!a &&
    Number.isFinite(a.left) &&
    Number.isFinite(a.top) &&
    Number.isFinite(a.w) &&
    Number.isFinite(a.h) &&
    a.w >= 0 &&
    a.h >= 0
  );
}

const box = (a: ScreenArea): ScreenArea => ({ left: a.left, top: a.top, w: a.w, h: a.h });
const size = (a: ScreenArea) => a.w * a.h;

function intersection(a: ScreenArea, b: ScreenArea): number {
  const w = Math.min(a.left + a.w, b.left + b.w) - Math.max(a.left, b.left);
  const h = Math.min(a.top + a.h, b.top + b.h) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

function overlap(a: ScreenArea, b: ScreenArea): number {
  const smaller = Math.min(size(a), size(b));
  return smaller > 0 ? intersection(a, b) / smaller : 0;
}

function centered(inner: ScreenArea, outer: ScreenArea): boolean {
  const x = inner.left + inner.w / 2;
  const y = inner.top + inner.h / 2;
  return x >= outer.left && x <= outer.left + outer.w && y >= outer.top && y <= outer.top + outer.h;
}

function union(a: ScreenArea, b: ScreenArea): ScreenArea {
  const left = Math.min(a.left, b.left);
  const top = Math.min(a.top, b.top);
  return {
    left,
    top,
    w: Math.max(a.left + a.w, b.left + b.w) - left,
    h: Math.max(a.top + a.h, b.top + b.h) - top,
  };
}

function grow(a: ScreenArea, by: number): ScreenArea {
  return { left: a.left - by, top: a.top - by, w: a.w + by * 2, h: a.h + by * 2 };
}

/** Buckets by vertical band so lookups stay cheap on dense screens. */
class Index<T extends ScreenArea> {
  private bands = new Map<number, T[]>();
  private static readonly BAND = 64;

  private range(a: ScreenArea): [number, number] {
    const from = Math.floor(a.top / Index.BAND);
    return [from, Math.min(from + 512, Math.floor((a.top + a.h) / Index.BAND))];
  }

  add(item: T): void {
    const [from, to] = this.range(item);
    for (let i = from; i <= to; i += 1) {
      const band = this.bands.get(i);
      if (band) band.push(item);
      else this.bands.set(i, [item]);
    }
  }

  near(a: ScreenArea): T[] {
    const [from, to] = this.range(a);
    const found = new Set<T>();
    for (let i = from; i <= to; i += 1) {
      for (const item of this.bands.get(i) ?? []) {
        if (intersection(item, a) > 0) found.add(item);
      }
    }
    return [...found];
  }
}

// ---------- text comparison (never changes output) ----------

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

function loose(text: string): string {
  const out = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
  return out || text.replace(/\s+/g, "");
}

function bigrams(text: string): string[] {
  const chars = [...text.slice(0, 400)];
  const out: string[] = [];
  for (let i = 0; i < chars.length - 1; i += 1) out.push(`${chars[i]}${chars[i + 1]}`);
  return out;
}

function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const left = bigrams(a);
  const right = bigrams(b);
  if (!left.length || !right.length) return 0;
  const pool = new Map<string, number>();
  for (const g of left) pool.set(g, (pool.get(g) ?? 0) + 1);
  let shared = 0;
  for (const g of right) {
    const n = pool.get(g) ?? 0;
    if (n > 0) {
      shared += 1;
      pool.set(g, n - 1);
    }
  }
  return (2 * shared) / (left.length + right.length);
}

/** Folds characters OCR commonly confuses. Used only to pair up tokens. */
function skeleton(text: string): string {
  return text
    .toLowerCase()
    .replace(/rn/g, "m")
    .replace(/[o]/g, "0")
    .replace(/[il|!]/g, "1")
    .replace(/s/g, "5")
    .replace(/b/g, "8")
    .replace(/z/g, "2")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

type ValueKind = "amount" | "identifier";

interface Token {
  raw: string;
  key: string;
  kind: ValueKind | null;
  owner: number;
}

const CURRENCY = /\p{Sc}/u;
const DIGIT = /\p{Nd}/u;
const LETTER = /\p{L}/u;

function valueKey(raw: string): string {
  let t = raw.replace(/^["'“”‘’«»\[{<]+/u, "").replace(/["'“”‘’»\]}>.,;:!?]+$/u, "");
  if (t.startsWith("(") && !t.includes(")")) t = t.slice(1);
  if (t.endsWith(")") && !t.includes("(")) t = t.slice(0, -1).replace(/[.,;:!?]+$/, "");
  return t;
}

function valueKind(key: string): ValueKind | null {
  if (!key) return null;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key) || /^[a-z][a-z0-9+.-]*:\/\/\S+/i.test(key)) {
    return "identifier";
  }
  if (!DIGIT.test(key)) return null;
  const body = key.replace(/^\((.*)\)$/, "$1");
  if (/^#/.test(body)) return "identifier";
  if (/^0\d+$/.test(body)) return "identifier";
  if (/^\d+([/:-]\d+)+$/.test(body)) return "identifier";
  if (/^\d{7,}$/.test(body)) return "identifier";
  const numeric = body.replace(/^(usd|eur|gbp|inr|rs\.?|jpy|cad|aud|chf)/i, "");
  const stripped = numeric.replace(/(\p{Sc}|%|‰|usd|eur|gbp|inr|cr|dr)$/iu, "");
  if (/^[-+−–±]?\p{Sc}?[-+−–]?\p{Nd}[\p{Nd}.,'’٫٬]*[-−]?$/u.test(stripped)) return "amount";
  if (
    /^[-+−]?\p{Sc}?\p{Nd}[\p{Nd}.,]*(k|m|b|bn|kb|mb|gb|tb|ms|s|kg|g|km|px|x|h|min)$/iu.test(body)
  ) {
    return "amount";
  }
  if (CURRENCY.test(body) && !LETTER.test(body)) return "amount";
  if (/^\p{Nd}+(st|nd|rd|th)$/iu.test(body)) return "amount";
  if (LETTER.test(body) || /[|_]/.test(body)) return body.length >= 2 ? "identifier" : "amount";
  return "identifier";
}

function tokenize(text: string, owner = 0): Token[] {
  const parts = text.split(" ").filter(Boolean);
  const out: Token[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    let raw = parts[i] as string;
    const next = parts[i + 1];
    // A detached sign or currency symbol belongs to the number after it.
    if (next && /^([-+−–]?\p{Sc}|[-+−])$/u.test(raw) && /^[-+−]?\p{Sc}?\p{Nd}/u.test(next)) {
      raw += next;
      i += 1;
    }
    const key = valueKey(raw);
    const kind = valueKind(key);
    out.push({ raw, key: kind ? key : loose(raw), kind, owner });
  }
  return out;
}

interface Difference {
  kind: ValueKind;
  owner: number;
  primary: string;
  other: string;
}

function confusable(a: string, b: string): boolean {
  const x = skeleton(a);
  const y = skeleton(b);
  if (!x || !y) return false;
  return x === y || (Math.min(x.length, y.length) >= 3 && similarity(x, y) >= 0.5);
}

function anchors(a: readonly Token[], b: readonly Token[]): Array<[number, number]> {
  const n = a.length;
  const m = b.length;
  if (n * m > 250_000) return [];
  const table = new Uint16Array((n + 1) * (m + 1));
  const at = (i: number, j: number) => table[i * (m + 1) + j] ?? 0;
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * (m + 1) + j] =
        a[i]?.key === b[j]?.key ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const out: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i]?.key === b[j]?.key) {
      out.push([i, j]);
      i += 1;
      j += 1;
    } else if (at(i + 1, j) >= at(i, j + 1)) i += 1;
    else j += 1;
  }
  return out;
}

/**
 * Values the two readings disagree on. `partial` means one reading may cover
 * only part of the other, so unmatched ends are not compared blindly.
 */
function differences(a: readonly Token[], b: readonly Token[], partial: boolean): Difference[] {
  if (!a.some((t) => t.kind) && !b.some((t) => t.kind)) return [];
  const pairs = anchors(a, b);
  const out: Difference[] = [];
  const bounds: Array<[number, number]> = [[-1, -1], ...pairs, [a.length, b.length]];
  for (let k = 1; k < bounds.length; k += 1) {
    const [ai, bi] = bounds[k - 1] as [number, number];
    const [aj, bj] = bounds[k] as [number, number];
    let left = a.slice(ai + 1, aj);
    let right = b.slice(bi + 1, bj);
    if (!left.length || !right.length) continue;
    const head = k === 1;
    const tail = k === bounds.length - 1;
    if (partial && pairs.length && (head || tail)) {
      const span = Math.min(left.length, right.length);
      left = head ? left.slice(left.length - span) : left.slice(0, span);
      right = head ? right.slice(right.length - span) : right.slice(0, span);
    }
    const lv = left.filter((t) => t.kind);
    const rv = right.filter((t) => t.kind);
    const blind = !pairs.length && (partial || Math.max(a.length, b.length) > 3);
    if (lv.length && rv.length) {
      if (
        blind &&
        (lv.length !== rv.length || !lv.every((t, i) => confusable(t.key, rv[i]?.key ?? "")))
      ) {
        const hit = rv
          .map((r) => ({ r, l: lv.find((l) => confusable(l.key, r.key)) }))
          .find((p) => p.l);
        if (hit?.l) out.push(diff(hit.l, hit.r));
        continue;
      }
      const count = Math.min(lv.length, rv.length);
      for (let i = 0; i < count; i += 1) out.push(diff(lv[i] as Token, rv[i] as Token));
      continue;
    }
    // One side read the value as letters, such as "100" and "lOO".
    const [valued, plain, flipped] = lv.length ? [lv, right, false] : [rv, left, true];
    for (const v of valued) {
      const match = plain.find((p) => {
        const s = skeleton(valueKey(p.raw));
        return s.length >= 2 && s === skeleton(v.key);
      });
      if (match) out.push(flipped ? diff(match, v) : diff(v, match));
    }
  }
  return out;
}

function diff(a: Token, b: Token): Difference {
  return {
    kind: (a.kind ?? b.kind) as ValueKind,
    owner: a.owner,
    primary: a.kind ? a.key : valueKey(a.raw),
    other: b.kind ? b.key : valueKey(b.raw),
  };
}

// ---------- preparation ----------

interface Cell extends HostTextCell {
  kind: string;
  norm: string;
  doubt?: number;
}

const roleOf = (role: string | undefined) =>
  (role ?? "")
    .replace(/^ControlType\./, "")
    .toLowerCase()
    .replace(/[\s_-]+/g, "");

const usable = (s?: { status: HostReadStatus }) =>
  !!s && (s.status === "complete" || s.status === "truncated");
const whole = (s?: { status: HostReadStatus }) =>
  !!s && (s.status === "complete" || s.status === "empty");

function isSecret(cell: HostTextCell): boolean {
  return cell.secret === true || SECRET_ROLE.test(cell.role ?? "");
}

function publicCell(c: HostTextCell): HostTextCell {
  return {
    text: c.text,
    source: c.source,
    ...(c.role ? { role: c.role } : {}),
    ...box(c),
    ...(c.clipped ? { clipped: true } : {}),
  };
}

function makeCell(c: HostTextCell, source: HostTextSource, text: string): Cell {
  return { ...publicCell({ ...c, text, source }), kind: roleOf(c.role), norm: loose(text) };
}

/** Splits explicit line breaks of a tall cell into stacked lines. */
function expand(c: HostTextCell, source: HostTextSource): Cell[] {
  const lines = c.text.split(/\r\n|\r|\n|\u2028|\u2029/);
  const filled = lines.filter((line) => line.trim()).length;
  if (filled > 1 && c.h >= filled * 8) {
    const each = c.h / lines.length;
    const out: Cell[] = [];
    lines.forEach((line, i) => {
      const text = squash(line);
      if (!text) return;
      const last = i === lines.length - 1 || !lines.slice(i + 1).some((l) => l.trim());
      out.push(
        makeCell(
          { ...c, top: c.top + i * each, h: each, clipped: c.clipped && last },
          source,
          text,
        ),
      );
    });
    return out;
  }
  const text = squash(c.text);
  return text ? [makeCell(c, source, text)] : [];
}

/** A large box whose short name labels a region instead of transcribing it. */
function isContainer(c: Cell): boolean {
  if (c.source === "ocr") return false;
  if (CONTAINER_ROLES.has(c.kind)) return c.source === "uia" || c.h > 80;
  if (c.kind === "document" || c.kind === "custom" || c.kind === "image") {
    return c.h >= 100 && c.w >= 200 && c.text.length <= 80;
  }
  return false;
}

interface Prepared {
  cells: Record<HostTextSource, Cell[]>;
  masks: ScreenArea[];
  reasons: Set<string>;
  withheld?: string;
}

function prepare(input: HostReadingInput): Prepared {
  const out: Prepared = { cells: { dom: [], uia: [], ocr: [] }, masks: [], reasons: new Set() };
  if (input.focus && (!input.focus.expected || input.focus.expected !== input.focus.actual)) {
    return { ...out, withheld: "focus_changed" };
  }
  for (const mask of input.masks ?? []) {
    if (!validArea(mask)) return { ...out, withheld: "mask_invalid" };
    out.masks.push(box(mask));
  }
  for (const source of SOURCES) {
    for (const c of input[source]?.cells ?? []) {
      if (!c || !isSecret(c)) continue;
      if (!validArea(c)) return { ...out, withheld: "mask_invalid" };
      out.masks.push(box(c));
    }
  }
  // Another reading of a cell that a mask removed would expose the same text.
  const shadowed: Array<{ cell: HostTextCell; source: HostTextSource; norm: string }> = [];
  if (out.masks.length) {
    for (const source of SOURCES) {
      for (const c of input[source]?.cells ?? []) {
        if (!c || typeof c.text !== "string" || !c.text.trim() || !validArea(c)) continue;
        if (out.masks.some((m) => intersection(m, c) > 0)) {
          shadowed.push({ cell: c, source, norm: loose(squash(c.text)) });
        }
      }
    }
  }
  const exposes = (c: HostTextCell, source: HostTextSource) =>
    shadowed.some((s) => {
      if (s.source === source) return false;
      const shared = overlap(s.cell, c);
      if (shared <= 0) return false;
      if (
        RANK[s.source] < RANK[source] &&
        intersection(s.cell, c) >= size(c) * 0.5 &&
        !isContainer(makeCell(s.cell, s.source, squash(s.cell.text)))
      ) {
        return true;
      }
      const norm = loose(squash(c.text));
      return (
        norm === s.norm ||
        (Math.min(norm.length, s.norm.length) >= 4 &&
          (norm.includes(s.norm) || s.norm.includes(norm) || similarity(norm, s.norm) >= 0.6))
      );
    });
  const scope = validArea(input.area) ? input.area : undefined;
  const viewport = validArea(input.dom?.viewport) ? input.dom?.viewport : undefined;
  for (const source of SOURCES) {
    const given = input[source];
    if (!given || !usable(given)) continue;
    const list = given.cells ?? [];
    if (list.length > MAX_CELLS) out.reasons.add("too_many_cells");
    for (const c of list.slice(0, MAX_CELLS)) {
      if (!c || typeof c.text !== "string" || !c.text.trim()) continue;
      if (c.scope === "taskbar" || isSecret(c)) continue;
      if (!validArea(c) || c.w <= 0 || c.h <= 0) {
        out.reasons.add("invalid_geometry");
        continue;
      }
      if (out.masks.some((m) => intersection(m, c) > 0) || exposes(c, source)) continue;
      // Icon fonts map glyphs to private-use code points; alone they are not text.
      if (/^[\s\uE000-\uF8FF]+$/.test(c.text)) continue;
      for (const cell of expand(c, source)) {
        if (scope && !centered(cell, scope)) continue;
        if (source === "dom" && viewport && !centered(cell, viewport)) continue;
        out.cells[source].push(cell);
      }
    }
  }
  return out;
}

function specificity(c: Cell): number {
  if (TARGET_ROLES.has(c.kind) || FIELD_ROLES.has(c.kind)) return 0;
  if (CELL_ROLES.has(c.kind) || c.kind === "heading") return 1;
  if (isContainer(c) || c.kind === "document") return 4;
  return c.kind ? 2 : 3;
}

const byPosition = (a: ScreenArea, b: ScreenArea) => a.top - b.top || a.left - b.left;

function inReadingOrder<T extends ScreenArea>(cells: readonly T[]): T[] {
  const sorted = [...cells].sort(byPosition);
  const out: T[] = [];
  let row: T[] = [];
  const flush = () => {
    out.push(...row.sort((a, b) => a.left - b.left));
    row = [];
  };
  for (const c of sorted) {
    const head = row[0];
    if (
      head &&
      Math.abs(c.top + c.h / 2 - (head.top + head.h / 2)) > Math.max(3, Math.min(c.h, head.h) / 2)
    ) {
      flush();
    }
    row.push(c);
  }
  flush();
  return out;
}

/** Removes repeats and summarizing parents within one source. */
function dedupe(cells: readonly Cell[]): Cell[] {
  const index = new Index<Cell>();
  const kept: Cell[] = [];
  const ranked = [...cells].sort((a, b) => specificity(a) - specificity(b) || size(a) - size(b));
  for (const c of ranked) {
    const twin = index.near(c).find((k) => k.text === c.text && overlap(k, c) >= 0.5);
    if (twin) {
      if (c.clipped) twin.clipped = true;
      continue;
    }
    kept.push(c);
    index.add(c);
  }
  const dropped = new Set<Cell>();
  for (const parent of [...kept].sort((a, b) => size(b) - size(a))) {
    if (dropped.has(parent)) continue;
    const children = index
      .near(parent)
      .filter(
        (k) => k !== parent && !dropped.has(k) && size(k) < size(parent) && centered(k, parent),
      );
    if (!children.length) continue;
    if (isContainer(parent)) {
      dropped.add(parent);
      continue;
    }
    const inside = children.filter((k) => parent.norm.includes(k.norm));
    if (!inside.length) continue;
    const covered = inside.reduce((sum, k) => sum + k.norm.length, 0);
    if (inside.length >= 2 && covered >= parent.norm.length * 0.6) dropped.add(parent);
    else if (parent.source !== "dom" || covered >= parent.norm.length) {
      for (const k of inside) dropped.add(k);
    }
  }
  return inReadingOrder(kept.filter((c) => !dropped.has(c)));
}

// ---------- merging ----------

interface Open {
  conflict: HostReadConflict;
  cell: Cell;
  other: Cell;
  diffs: Difference[];
  /** Both readings cover the same extent, so either can stand in for the other. */
  swappable: boolean;
}

interface Merged {
  cells: Cell[];
  open: Open[];
  reasons: Set<string>;
  masks: ScreenArea[];
  withheld?: string;
}

function uncoveredOf(input: HostReadingInput): ScreenArea[] {
  const list = [
    ...(usable(input.dom) ? (input.dom?.uncovered ?? []) : []),
    ...(usable(input.uia) ? (input.uia?.uncovered ?? []) : []),
  ];
  return list.filter((a) => validArea(a) && size(a) > 0);
}

function isContent(c: Cell): boolean {
  if (isContainer(c) || (c.kind === "document" && c.text.length < 80)) return false;
  if (FIELD_ROLES.has(c.kind)) return c.text.length >= 80;
  return !CONTROL_ROLES.has(c.kind);
}

function nativeCovers(input: HostReadingInput, prepared: Prepared): boolean {
  if (uncoveredOf(input).some((a) => !prepared.masks.some((m) => intersection(m, a) >= size(a)))) {
    return false;
  }
  if (input.dom?.status === "complete" && prepared.cells.dom.length) return true;
  if (input.dom?.status === "truncated") return false;
  if (input.uia?.status !== "complete") return false;
  const cells = prepared.cells.uia;
  const content = cells.filter(isContent);
  // Native visible ranges arrive one line per cell, so judge fields and links together.
  const fields = cells.filter((c) => (c.kind === "edit" || c.kind === "textbox") && !isContent(c));
  const editor = fields.filter((c) =>
    fields.some(
      (k) =>
        k !== c &&
        Math.abs(k.left - c.left) <= Math.max(8, c.h) &&
        Math.abs(k.top - c.top) >= c.h * 0.5 &&
        Math.abs(k.top - c.top) <= Math.max(c.h, k.h) * 2.5,
    ),
  );
  if (editor.length >= 3) content.push(...editor);
  const links = cells.filter((c) => c.kind === "link" || c.kind === "hyperlink");
  if (links.length >= 3 || links.some((c) => c.text.length >= 40)) content.push(...links);
  if (!content.length) return false;
  // A document surface with next to no text inside it was not transcribed.
  for (const c of cells) {
    if (c.kind !== "document" || !isContainer(c)) continue;
    if (!content.some((k) => centered(k, c))) return false;
  }
  const counted = new Set(content);
  const controls = cells.filter((c) => CONTROL_ROLES.has(c.kind) && !counted.has(c)).length;
  const chars = content.reduce((sum, c) => sum + c.text.length, 0);
  // One status label beside a wall of buttons is not a transcript.
  return !(controls >= 8 && controls > content.length * 4 && chars < 200);
}

function contains(outer: string, inner: string): boolean {
  return inner.length > 0 && outer.includes(inner);
}

/** Whether `inner` appears in `outer` on token boundaries. */
function containsTokens(outer: readonly Token[], inner: readonly Token[]): boolean {
  if (!inner.length || inner.length > outer.length) return false;
  outerLoop: for (let i = 0; i + inner.length <= outer.length; i += 1) {
    for (let j = 0; j < inner.length; j += 1) {
      if (outer[i + j]?.key !== inner[j]?.key) continue outerLoop;
    }
    return true;
  }
  return false;
}

/** Whether `seen` holds every token of `trusted` in order, with more around them. */
function surplus(trusted: readonly Token[], seen: readonly Token[]): Token[] | null {
  if (!trusted.length || seen.length <= trusted.length) return null;
  const extra: Token[] = [];
  let i = 0;
  for (const t of seen) {
    if (i < trusted.length && trusted[i]?.key === t.key) i += 1;
    else extra.push(t);
  }
  return i === trusted.length ? extra : null;
}

function merge(input: HostReadingInput): Merged {
  const prepared = prepare(input);
  const { reasons, masks } = prepared;
  if (prepared.withheld)
    return { cells: [], open: [], reasons, masks, withheld: prepared.withheld };

  const viewport = validArea(input.dom?.viewport) ? input.dom?.viewport : undefined;
  const uncovered = uncoveredOf(input);
  const domOwns = input.dom?.status === "complete" && !!viewport && prepared.cells.dom.length > 0;

  const kept: Cell[] = [];
  const index = new Index<Cell>();
  const open: Open[] = [];
  const replaced = new Set<Cell>();
  const keep = (c: Cell) => {
    kept.push(c);
    index.add(c);
  };
  const doubt = (c: Cell, level: number) => {
    c.doubt = Math.max(c.doubt ?? 0, level);
  };
  const raise = (
    cell: Cell,
    other: Cell,
    kind: HostReadConflict["kind"],
    diffs: Difference[],
    swappable: boolean,
  ) => {
    const existing = open.find((o) => o.cell === cell);
    if (existing) {
      existing.diffs.push(...diffs);
      return;
    }
    const area = swappable
      ? union(cell, other)
      : size(cell) <= size(other)
        ? box(cell)
        : box(other);
    open.push({
      conflict: { area, primary: publicCell(cell), other: publicCell(other), kind },
      cell,
      other,
      diffs: [...diffs],
      swappable,
    });
  };

  for (const source of SOURCES) {
    const higher = kept.length;
    const added: Cell[] = [];
    for (const c of dedupe(prepared.cells[source])) {
      if (!higher) {
        added.push(c);
        continue;
      }
      const near = index
        .near(c)
        .filter(
          (k) => !replaced.has(k) && (overlap(k, c) >= 0.4 || centered(c, k) || centered(k, c)),
        );
      const over = inReadingOrder(
        near.filter((k) => {
          if (contains(k.norm, c.norm) && (c.norm.length > 1 || k.norm === c.norm)) {
            return !(isContainer(k) && k.norm !== c.norm);
          }
          if (isContainer(k)) return false;
          // A tall native box with little text is a surface, whatever its role.
          const surface =
            k.h > c.h * 4 && k.h > 100 && k.text.length * 12 < (size(k) / Math.max(c.h, 8)) * 0.5;
          return !(
            surface &&
            k.source === "uia" &&
            similarity(k.norm, c.norm) < 0.5 &&
            !TARGET_ROLES.has(k.kind)
          );
        }),
      );

      if (!over.length) {
        // Tolerate small mapping drift between sources.
        const drift = Math.min(24, Math.max(6, c.h));
        const twin = index
          .near(grow(c, drift))
          .find(
            (k) =>
              k.norm === c.norm &&
              c.norm.length > 1 &&
              Math.abs(k.top + k.h / 2 - (c.top + c.h / 2)) < Math.max(k.h, c.h),
          );
        if (twin) continue;
        if (
          source === "uia" &&
          domOwns &&
          viewport &&
          centered(c, viewport) &&
          !uncovered.some((a) => centered(c, a))
        ) {
          continue;
        }
        added.push(c);
        continue;
      }

      const single = over.length === 1 ? over[0] : undefined;
      if (single && single.text === c.text) continue;
      const trusted = over.flatMap((k, i) => tokenize(k.text, i));
      const seen = tokenize(c.text);
      const joined = over.map((k) => k.norm).join("");
      const extent = over.reduce<ScreenArea>((acc, k) => union(acc, k), box(over[0] as Cell));
      const ratio = c.norm.length / Math.max(1, joined.length);
      const partial = ratio < 0.7 || ratio > 1.4 || !!c.clipped || over.some((k) => k.clipped);

      // A line that runs well past the native cells carries text only it saw.
      if (
        source === "ocr" &&
        !c.clipped &&
        ratio > 1.2 &&
        over.every(
          (k) =>
            !k.clipped &&
            !CONTROL_ROLES.has(k.kind) &&
            k.h < c.h * 3 &&
            !open.some((o) => o.cell === k),
        )
      ) {
        const outside =
          c.w - (Math.min(c.left + c.w, extent.left + extent.w) - Math.max(c.left, extent.left));
        const extra = outside >= Math.max(16, c.w * 0.25) ? surplus(trusted, seen) : null;
        const said = extra?.map((t) => loose(t.raw)).join("") ?? "";
        const drifted =
          said.length >= 2 &&
          index
            .near(grow(c, Math.max(12, c.h)))
            .some((k) => !over.includes(k) && (contains(said, k.norm) || contains(k.norm, said)));
        if (said.length >= 2 && !drifted) {
          for (const k of over) replaced.add(k);
          added.push(c);
          continue;
        }
      }

      const agree =
        containsTokens(trusted, seen) ||
        containsTokens(seen, trusted) ||
        (!seen.some((t) => t.kind) &&
          !trusted.some((t) => t.kind) &&
          (contains(joined, c.norm) || contains(c.norm, joined)));
      if (agree) continue;
      // Same characters split differently, such as "$ 12.50" and "$12.50".
      const flat = (s: string) => s.replace(/\s+/g, "");
      const flatTrusted = flat(over.map((k) => k.text).join(""));
      const flatSeen = flat(c.text);
      if (flatTrusted === flatSeen) continue;

      const diffs = differences(trusted, seen, partial);
      const swappable =
        !!single &&
        !partial &&
        ratio >= 0.5 &&
        ratio <= 2 &&
        intersection(single, c) / Math.max(size(single), size(c)) > 0.2;
      if (diffs.length) {
        for (const d of diffs) {
          const owner = over[d.owner];
          if (owner) raise(owner, c, d.kind, [d], swappable);
        }
        continue;
      }
      if (partial && flatSeen.length > 3 && flatTrusted.includes(flatSeen)) continue;

      const alike = similarity(joined, c.norm);
      if (single && TARGET_ROLES.has(single.kind)) {
        const worded = /[\p{L}\p{N}]{2,}/u.test(c.norm) && /[\p{L}\p{N}]{2,}/u.test(single.norm);
        if (
          worded &&
          alike < 0.6 &&
          !contains(single.norm, c.norm) &&
          !contains(c.norm, single.norm)
        ) {
          raise(
            single,
            c,
            "target",
            [],
            swappable || (centered(c, single) && ratio >= 0.34 && ratio <= 3),
          );
          continue;
        }
      }
      if (alike < 0.6 && !contains(joined, c.norm) && !contains(c.norm, joined)) {
        // Text well outside the matched cells is more likely separate content.
        const covered = over.reduce((sum, k) => sum + intersection(k, c), 0) / size(c);
        if (covered < 0.5 && intersection(extent, c) / size(c) < 0.5) {
          added.push(c);
          continue;
        }
        for (const k of over) if (!FIELD_ROLES.has(k.kind)) doubt(k, 0.3);
      }
    }
    for (const c of added) keep(c);
  }

  // Names of regions that hold other text are not themselves visible text.
  const cells = kept.filter((c) => {
    if (replaced.has(c)) return false;
    if (!isContainer(c)) return true;
    if (c.source === "uia" && CONTAINER_ROLES.has(c.kind) && c.h > 60) return false;
    return !index.near(c).some((k) => k !== c && !isContainer(k) && centered(k, c));
  });

  for (const o of open) doubt(o.cell, 0.6);

  // Coverage.
  const needsOcr = !nativeCovers(input, prepared);
  for (const source of SOURCES) {
    if (input[source]?.status === "truncated") reasons.add(`${source}_truncated`);
  }
  if (needsOcr && !whole(input.ocr)) {
    const status = input.ocr?.status;
    if (uncovered.length) reasons.add("uncovered");
    if (status && status !== "skipped" && status !== "truncated") reasons.add(`ocr_${status}`);
    else if (!status || status === "skipped") reasons.add("ocr_needed");
    for (const source of ["dom", "uia"] as const) {
      const s = input[source]?.status;
      if (s === "timeout" || s === "failed" || s === "unavailable") reasons.add(`${source}_${s}`);
    }
  }
  if (cells.some((c) => c.clipped)) reasons.add("clipped");
  return { cells, open, reasons, masks };
}

// ---------- layout ----------

function tableColumns(
  rows: ScreenBlock[][],
  roleAt: (b: ScreenBlock) => string,
): Map<ScreenBlock, number> {
  const columns = new Map<ScreenBlock, number>();
  const share = (row: ScreenBlock[], roles: Set<string>) =>
    row.filter((b) => roles.has(roleAt(b))).length / Math.max(1, row.length);

  const place = (headers: ScreenBlock[], row: ScreenBlock[]): number[] | null => {
    if (row.length > headers.length) return null;
    const placed = placeScreenCells(headers, row);
    if (placed.unplaced.length || placed.cells.some((list) => list.length > 1)) return null;
    const result = row.map((b) => placed.cells.findIndex((list) => list[0] === b));
    return result.every((col, i) => col >= 0 && (i === 0 || col > (result[i - 1] ?? -1)))
      ? result
      : null;
  };
  const assign = (row: ScreenBlock[], cols: number[]) => {
    row.forEach((b, i) => columns.set(b, cols[i] ?? i));
  };

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i] as ScreenBlock[];
    if (row.length < 2) continue;
    const explicit = share(row, HEADER_ROLES) >= 0.5 || share(row, CELL_ROLES) >= 0.5;
    let headers = row;
    if (!explicit) {
      // Unlabeled grids: several rows of three or more aligned cells.
      if (row.length < 3) continue;
      const run = rows.slice(i, i + 3);
      if (run.length < 3 || run.some((r) => r.length < 3)) continue;
      headers = run.reduce((wide, r) => (r.length > wide.length ? r : wide), row);
      if (!run.every((r) => r === headers || place(headers, r))) continue;
    } else if (share(row, HEADER_ROLES) < 0.5) {
      for (let j = i + 1; j < rows.length; j += 1) {
        const r = rows[j] as ScreenBlock[];
        if (share(r, CELL_ROLES) < 0.5) break;
        if (r.length > headers.length) headers = r;
      }
    }
    let j = i;
    for (; j < rows.length; j += 1) {
      const r = rows[j] as ScreenBlock[];
      if (j > i && share(r, HEADER_ROLES) >= 0.5 && share(row, HEADER_ROLES) >= 0.5) break;
      if (explicit && share(r, CELL_ROLES) === 0 && r.length < 2) break;
      if (!explicit && r.length < 2) break;
      const cols = r === headers ? r.map((_, k) => k) : place(headers, r);
      if (!cols) {
        if (explicit && share(r, CELL_ROLES) >= 0.5) {
          assign(
            r,
            r.map((_, k) => k),
          );
          continue;
        }
        break;
      }
      assign(r, cols);
    }
    i = Math.max(i, j - 1);
  }
  return columns;
}

function layout(cells: readonly Cell[]): HostReadBlock[] {
  const boxes: MergedScreenBox[] = cells.map((c, key) => ({
    name: c.text,
    source: c.source === "ocr" ? "ocr" : "uia",
    ...(c.role
      ? { role: c.kind === "heading" || /^h[1-6]$/.test(c.kind) ? "heading" : c.role }
      : {}),
    ...box(c),
    key,
  }));
  const rows = screenBlockRows(readScreenBlocks(boxes, { merged: true }));
  const cellOf = (b: ScreenBlock) => cells[b.key ?? -1] as Cell;
  const columns = tableColumns(rows, (b) => cellOf(b).kind);
  const out: HostReadBlock[] = [];
  let heading: string | undefined;
  rows.forEach((row, r) => {
    row.forEach((b, i) => {
      const c = cellOf(b);
      const id = `b${out.length}`;
      const column = columns.get(b) ?? i;
      let relation = "line";
      if (b.isHeading) relation = "heading";
      else if (columns.has(b) || row.length > 1) relation = `cell:${r}:${column}`;
      else if (TARGET_ROLES.has(c.kind)) relation = "control";
      else if (heading) relation = `under:${heading}`;
      if (b.isHeading) heading = id;
      const uncertainty = Math.max(c.doubt ?? 0, b.uncertainty ?? 0, c.clipped ? 0.4 : 0);
      out.push({
        id,
        text: b.text,
        source: c.source,
        bounds: box(b.bounds),
        readingOrder: out.length,
        row: r,
        column,
        relation,
        ...(uncertainty > 0 ? { uncertainty } : {}),
        ...(c.clipped ? { clipped: true } : {}),
      });
    });
  });
  return out;
}

// ---------- paging ----------

function pageSize(limit: number | undefined): number {
  if (limit === undefined || Number.isNaN(limit)) return SCREEN_TEXT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(2, Math.floor(limit)));
}

function asScreenBlocks(blocks: readonly HostReadBlock[]): ScreenBlock[] {
  return [...blocks]
    .sort((a, b) => a.readingOrder - b.readingOrder)
    .map((b) => ({
      text: b.text,
      source: "ocr",
      bounds: b.bounds,
      readingOrder: b.readingOrder,
      row: b.row,
    }));
}

function digest(blocks: readonly ScreenBlock[]): string {
  const hash = createHash("sha256");
  for (const b of blocks) hash.update(`${b.row}\u0000${b.text}\u0001`);
  return hash.digest("hex").slice(0, 12);
}

const b36 = (n: number) => n.toString(36);

function encodeToken(sum: string, next: ScreenTextContinuation, limit: number): string {
  return `hr1.${sum}.${b36(next.block)}.${b36(next.offset ?? 0)}.${b36(limit)}`;
}

function finish(
  merged: Merged,
  limit: number | undefined,
  settled?: HostReading["settled"],
): HostReading {
  if (merged.withheld) {
    return {
      blocks: [],
      text: "",
      coverage: "partially_read",
      detail: merged.withheld,
      conflicts: [],
    };
  }
  const blocks = layout(merged.cells);
  const budget = pageSize(limit);
  const screen = asScreenBlocks(blocks);
  const page = readScreenTextPage(screen, budget, null, { blocks: true });
  const reasons = [...(merged.open.length ? ["conflict"] : []), ...merged.reasons];
  if (page.continuation) reasons.push("paged");
  const conflicts = merged.open.map((o) => o.conflict).sort((a, b) => byPosition(a.area, b.area));
  return {
    blocks,
    text: page.text,
    coverage: reasons.length ? "partially_read" : "visible",
    ...(reasons.length ? { detail: reasons.join(",").slice(0, 120) } : {}),
    ...(page.continuation
      ? { continuation: encodeToken(digest(screen), page.continuation, budget) }
      : {}),
    conflicts,
    ...(settled?.length ? { settled } : {}),
  };
}

export function mergeHostReading(input: HostReadingInput): HostReading {
  return finish(merge(input), input.limit);
}

/** Whether native sources leave enough uncovered that OCR is needed. */
export function hostReadingNeedsOcr(input: HostReadingInput): boolean {
  const prepared = prepare(input);
  if (prepared.withheld) return false;
  return !nativeCovers(input, prepared);
}

// ---------- reconciliation ----------

async function boundedReread(
  reread: (area: ScreenArea) => Promise<readonly HostTextCell[] | null>,
  area: ScreenArea,
): Promise<readonly HostTextCell[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(() => reread(box(area))),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), REREAD_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function supports(o: Open, text: string): "primary" | "other" | null {
  if (text === o.cell.text) return "primary";
  if (text === o.other.text) return "other";
  if (o.diffs.length) {
    const keys = new Set(tokenize(text).map((t) => (t.kind ? t.key : valueKey(t.raw))));
    const primary = o.diffs.every((d) => keys.has(d.primary));
    const other = o.diffs.every((d) => keys.has(d.other));
    const anyPrimary = o.diffs.some((d) => keys.has(d.primary));
    const anyOther = o.diffs.some((d) => keys.has(d.other));
    if (primary && !anyOther) return "primary";
    if (other && !anyPrimary) return "other";
    return null;
  }
  const norm = loose(text);
  if (norm === o.cell.norm) return "primary";
  if (norm === o.other.norm) return "other";
  return null;
}

function verdict(
  o: Open,
  again: readonly HostTextCell[],
  masks: readonly ScreenArea[],
  acceptRepeat: boolean,
): "primary" | "other" | null {
  const bySource = new Map<HostTextSource, Cell[]>();
  for (const c of again) {
    if (!c || typeof c.text !== "string" || !validArea(c) || isSecret(c) || c.clipped) continue;
    if (!(c.source in RANK) || masks.some((m) => intersection(m, c) > 0)) continue;
    if (overlap(c, o.conflict.area) < 0.5) continue;
    const list = bySource.get(c.source) ?? [];
    list.push(...expand(c, c.source));
    bySource.set(c.source, list);
  }
  const votes = new Map<HostTextSource, "primary" | "other">();
  for (const [source, list] of bySource) {
    const vote = supports(
      o,
      inReadingOrder(list)
        .map((c) => c.text)
        .join(" "),
    );
    if (vote) votes.set(source, vote);
  }
  const sides = new Set(votes.values());
  if (sides.size !== 1) return null;
  if (sides.has("primary")) return "primary";
  if (!o.swappable) return null;
  // Overturning an intact trusted value takes evidence from another source.
  if (!acceptRepeat && [...votes.keys()].every((s) => s === o.other.source)) {
    return null;
  }
  return "other";
}

/** Reread at most a few conflicting regions once, then settle or flag them. */
export async function reconcileHostReading(
  input: HostReadingInput,
  reread: (area: ScreenArea) => Promise<readonly HostTextCell[] | null>,
  maxRereads = 2,
): Promise<HostReading> {
  const merged = merge(input);
  if (!merged.open.length) return finish(merged, input.limit);
  const budget = Number.isNaN(maxRereads)
    ? 0
    : Math.max(0, Math.min(MAX_REREADS, Math.floor(maxRereads)));
  const order = [...merged.open].sort((a, b) => byPosition(a.conflict.area, b.conflict.area));
  const settled: NonNullable<HostReading["settled"]> = [];
  const remaining = new Set(order);
  for (const o of order.slice(0, budget)) {
    const again = await boundedReread(reread, o.conflict.area);
    if (!Array.isArray(again)) continue;
    const chosen = verdict(o, again, merged.masks, input.acceptRepeatedReread === true);
    if (!chosen) continue;
    if (chosen === "other") {
      o.cell.text = o.other.text;
      o.cell.norm = o.other.norm;
      o.cell.source = o.other.source;
      if (o.other.clipped) {
        o.cell.clipped = true;
        merged.reasons.add("clipped");
      } else delete o.cell.clipped;
    }
    delete o.cell.doubt;
    remaining.delete(o);
    settled.push({ ...o.conflict, chosen });
  }
  merged.open = [...remaining];
  return finish(merged, input.limit, settled);
}

/** A later page of an earlier reading. Null when the token is invalid. */
export function continueHostReading(
  blocks: readonly HostReadBlock[],
  token: string,
  limit?: number,
): (ScreenTextPage & { token?: string }) | null {
  if (typeof token !== "string" || token.length > 64) return null;
  const m = /^hr1\.([0-9a-f]{12})\.([0-9a-z]{1,6})\.([0-9a-z]{1,8})\.([0-9a-z]{1,4})$/.exec(token);
  if (!m) return null;
  const [, sum, b = "", o = "", l = ""] = m;
  const block = Number.parseInt(b, 36);
  const offset = Number.parseInt(o, 36);
  const stored = Number.parseInt(l, 36);
  const screen = asScreenBlocks(blocks);
  const target = screen[block];
  if (!target || (block === 0 && offset === 0) || offset >= target.text.length) return null;
  if (stored < 2 || stored > MAX_LIMIT || digest(screen) !== sum) return null;
  const budget = limit === undefined ? stored : pageSize(limit);
  const page = readScreenTextPage(screen, budget, { block, offset }, { blocks: true });
  return page.continuation ? { ...page, token: encodeToken(sum, page.continuation, budget) } : page;
}

export type { ScreenBlock, ScreenTextContinuation };
