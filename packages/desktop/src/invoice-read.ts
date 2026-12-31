/**
 * Table and invoice reading for the host desktop.
 *
 * Cells stay under their own headers, identical values stay in distinct rows,
 * and a missing invoice is only reported as absent after a complete read.
 */

import {
  type HostMarkBox,
  type ScreenArea,
  type ScreenBlock,
  placeScreenCells,
  readScreenBlocks,
  screenBlockRows,
} from "./host-marks";

export type ReadCoverage = "visible" | "partially-read" | "end-reached" | "blocked" | "unreadable";
export type CellSource = "cdp" | "ocr" | "cdp+ocr";
export type CellStatus = "read" | "empty" | "inaccessible" | "uncertain" | "redacted";

export const REDACTED = "[redacted]";
export const DEFAULT_REDACT_FIELDS: readonly string[] = ["customer"];

export interface TableColumn {
  index: number;
  header: string;
  field: string;
  bounds?: ScreenArea;
}

export interface TableCell {
  column: number;
  header: string;
  field: string;
  /** Null when the value is inaccessible or the sources disagree. */
  value: string | null;
  source: CellSource;
  status: CellStatus;
  /** Both readings when CDP and OCR disagree. */
  readings?: { cdp: string; ocr: string };
  bounds?: ScreenArea;
}

export interface TableAction {
  label: string;
  role: string;
  rowRef: string;
  bounds?: ScreenArea;
}

export interface TableRow {
  /** Identifies this row within one read without using customer names. */
  ref: string;
  index: number;
  cells: TableCell[];
  actions: TableAction[];
  /** Whether the row was inside the viewport; null when unknown. */
  inView: boolean | null;
  bounds?: ScreenArea;
}

export interface TableCoverage {
  state: ReadCoverage;
  /** True only when the whole table was read through to its end. */
  complete: boolean;
  rowsRead: number;
  rowsTotal: number | null;
  reason: string;
  continuation: { fromRow: number } | null;
}

export interface TableRead {
  source: CellSource | null;
  space: "viewport" | "screen" | null;
  tab: { title: string; url: string } | null;
  columns: TableColumn[];
  rows: TableRow[];
  coverage: TableCoverage;
  redactedFields: string[];
}

/** Raw table content as gathered from a page. */
export interface RawTable {
  headers: Array<{ text: string; bounds?: ScreenArea | null }>;
  rows: Array<{
    cells: Array<{
      text: string | number | null;
      inaccessible?: boolean;
      bounds?: ScreenArea | null;
    }>;
    actions?: Array<{ label: string; role?: string; bounds?: ScreenArea | null }>;
    inView?: boolean | null;
    bounds?: ScreenArea | null;
  }>;
  totalRows?: number | null;
  fromRow?: number;
  truncated?: boolean;
  more?: string | null;
  scope?: "page" | "visible";
}

const FIELD_ALIASES: Record<string, readonly string[]> = {
  id: [
    "invoice",
    "invoice id",
    "invoice number",
    "invoice no",
    "invoice #",
    "invoice num",
    "invoice ref",
    "id",
    "number",
    "no",
    "#",
  ],
  customer: ["customer", "customer name", "client", "client name", "bill to", "billed to"],
  balance: [
    "balance",
    "balance due",
    "amount",
    "amount due",
    "total",
    "outstanding",
    "invoice total",
  ],
  due: ["due date", "due", "due on", "date due", "payment due", "due by"],
  action: ["action", "actions"],
};

const CONSEQUENTIAL = new Set(["id", "balance", "due"]);

function headerKey(header: string): string {
  return header
    .toLowerCase()
    .replace(/[.:_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function fieldForHeader(header: string): string {
  const key = headerKey(header);
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    if (aliases.includes(key)) return field;
  }
  return key.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "column";
}

function knownField(header: string): string | null {
  const field = fieldForHeader(header);
  return field in FIELD_ALIASES ? field : null;
}

/** Keep 0, signs, punctuation and currency; only whitespace is tidied. */
export function cellText(value: unknown): string {
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u200b\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function columnsFrom(headers: RawTable["headers"]): TableColumn[] {
  const seen = new Map<string, number>();
  return headers.map((header, index) => {
    const text = cellText(header.text);
    const base = fieldForHeader(text);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return {
      index,
      header: text,
      field: count === 1 ? base : `${base}-${count}`,
      ...(header.bounds ? { bounds: header.bounds } : {}),
    };
  });
}

function makeCell(
  column: TableColumn,
  value: string | null,
  source: CellSource,
  status: CellStatus,
  bounds?: ScreenArea | null,
): TableCell {
  return {
    column: column.index,
    header: column.header,
    field: column.field,
    value,
    source,
    status,
    ...(bounds ? { bounds } : {}),
  };
}

export function rowCell(row: TableRow, field: string): TableCell | undefined {
  return row.cells.find((cell) => cell.field === field);
}

function coverage(
  state: ReadCoverage,
  rowsRead: number,
  reason: string,
  rowsTotal: number | null = null,
  continuation: { fromRow: number } | null = null,
): TableCoverage {
  return { state, complete: state === "end-reached", rowsRead, rowsTotal, reason, continuation };
}

export function emptyTableRead(
  state: "blocked" | "unreadable",
  reason: string,
  tab: TableRead["tab"] = null,
): TableRead {
  return {
    source: null,
    space: null,
    tab,
    columns: [],
    rows: [],
    coverage: coverage(state, 0, reason),
    redactedFields: [],
  };
}

function hasGaps(rows: readonly TableRow[]): boolean {
  return rows.some((row) =>
    row.cells.some(
      (cell) =>
        (cell.field === "id" && (cell.status !== "read" || !cell.value)) ||
        (CONSEQUENTIAL.has(cell.field) &&
          (cell.status === "inaccessible" || cell.status === "uncertain")),
    ),
  );
}

/** Build a table read from page content. The result is not redacted yet. */
export function tableFromRaw(raw: RawTable, tab: TableRead["tab"] = null): TableRead {
  const columns = columnsFrom(raw.headers);
  if (!columns.length)
    return emptyTableRead("unreadable", "The table has no readable headers.", tab);
  const fromRow = Math.max(0, raw.fromRow ?? 0);
  const rows: TableRow[] = raw.rows.map((row, offset) => {
    const index = fromRow + offset;
    const ref = `row-${index}`;
    const cells = columns.map((column) => {
      const cell = row.cells[column.index];
      if (!cell) return makeCell(column, null, "cdp", "inaccessible");
      const text = cellText(cell.text);
      if (cell.inaccessible && !text)
        return makeCell(column, null, "cdp", "inaccessible", cell.bounds);
      return makeCell(column, text, "cdp", text ? "read" : "empty", cell.bounds);
    });
    return {
      ref,
      index,
      cells,
      actions: (row.actions ?? [])
        .map((action) => ({
          label: cellText(action.label),
          role: action.role || "button",
          rowRef: ref,
          ...(action.bounds ? { bounds: action.bounds } : {}),
        }))
        .filter((action) => action.label),
      inView: row.inView ?? null,
      ...(row.bounds ? { bounds: row.bounds } : {}),
    };
  });
  const total = raw.totalRows ?? null;
  let state: TableCoverage;
  if (raw.scope === "visible") {
    state = coverage("visible", rows.length, "Only the rows on screen were read.", total);
  } else if (raw.truncated) {
    state = coverage("partially-read", rows.length, "The read stopped at its row limit.", total, {
      fromRow: fromRow + rows.length,
    });
  } else if (raw.more) {
    state = coverage("partially-read", rows.length, raw.more, total);
  } else if (fromRow > 0) {
    state = coverage("partially-read", rows.length, "Earlier rows are outside this read.", total);
  } else if (total !== null && total > rows.length) {
    state = coverage("partially-read", rows.length, "Some rows were not loaded.", total);
  } else if (hasGaps(rows)) {
    state = coverage("partially-read", rows.length, "Some cells could not be read.", total);
  } else {
    state = coverage(
      "end-reached",
      rows.length,
      "Every row in the table was read.",
      total ?? rows.length,
    );
  }
  return {
    source: "cdp",
    space: "viewport",
    tab,
    columns,
    rows,
    coverage: state,
    redactedFields: [],
  };
}

export type OcrInput = readonly ScreenBlock[] | readonly HostMarkBox[];

function isScreenBlock(item: ScreenBlock | HostMarkBox): item is ScreenBlock {
  return "bounds" in item && "text" in item;
}

export function toScreenBlocks(input: OcrInput): ScreenBlock[] {
  const first = input[0];
  if (!first) return [];
  return isScreenBlock(first)
    ? [...(input as readonly ScreenBlock[])]
    : readScreenBlocks(input as readonly HostMarkBox[]);
}

function joinPieces(pieces: readonly string[]): string {
  let out = "";
  for (const piece of pieces) {
    if (!piece) continue;
    if (!out) {
      out = piece;
      continue;
    }
    const glue =
      (/(?:\p{Sc}|[+\-−(])$/u.test(out) && /^[\d\p{Sc}.\-−(]/u.test(piece)) ||
      /^[.,)%:;]$/.test(piece) ||
      (/\d[.,]$/.test(out) && /^\d/.test(piece));
    out += glue ? piece : ` ${piece}`;
  }
  return out;
}

function unionBounds(blocks: readonly ScreenBlock[]): ScreenArea | undefined {
  if (!blocks.length) return undefined;
  const left = Math.min(...blocks.map((b) => b.bounds.left));
  const top = Math.min(...blocks.map((b) => b.bounds.top));
  const right = Math.max(...blocks.map((b) => b.bounds.left + b.bounds.w));
  const bottom = Math.max(...blocks.map((b) => b.bounds.top + b.bounds.h));
  return { left, top, w: right - left, h: bottom - top };
}

/** Merge neighbouring OCR words that together name a header, such as "Due" "date". */
function headerBlocks(row: readonly ScreenBlock[], expected: readonly string[]): ScreenBlock[] {
  const names = new Set(expected.map(headerKey));
  const isHeader = (text: string) => names.has(headerKey(text)) || knownField(text) !== null;
  const out: ScreenBlock[] = [];
  for (let i = 0; i < row.length; i += 1) {
    const block = row[i];
    if (!block) continue;
    const next = row[i + 1];
    if (next && isHeader(`${block.text} ${next.text}`)) {
      const bounds = unionBounds([block, next]) ?? block.bounds;
      out.push({ ...block, text: `${block.text} ${next.text}`, bounds });
      i += 1;
      continue;
    }
    out.push(block);
  }
  return out;
}

export interface OcrTableOptions {
  /** Header names to look for; known invoice headers are recognised anyway. */
  headers?: readonly string[];
  /** Header positions from an earlier capture, for when the header row has scrolled away. */
  headerLayout?: readonly ScreenBlock[];
  /** Only read inside this screen area. */
  region?: ScreenArea;
  /** The caller confirmed this capture shows the first row of the table. */
  startSeen?: boolean;
  /** The caller confirmed this capture shows the end of the table. */
  endReached?: boolean;
}

function inRegion(block: ScreenBlock, region: ScreenArea | undefined): boolean {
  if (!region) return true;
  const x = block.bounds.left + block.bounds.w / 2;
  const y = block.bounds.top + block.bounds.h / 2;
  return (
    x >= region.left && x < region.left + region.w && y >= region.top && y < region.top + region.h
  );
}

/** Read a table from OCR screen blocks. The result is not redacted yet. */
export function tableFromScreenBlocks(input: OcrInput, options: OcrTableOptions = {}): TableRead {
  const blocks = toScreenBlocks(input).filter(
    (block) => cellText(block.text) && inRegion(block, options.region),
  );
  const visual = screenBlockRows(blocks);
  const expected = options.headers ?? [];
  const names = new Set(expected.map(headerKey));
  let headerAt = -1;
  let headers: ScreenBlock[] = [];
  let best = 0;
  visual.forEach((row, index) => {
    const merged = headerBlocks(row, expected);
    const hits = merged.filter(
      (block) => names.has(headerKey(block.text)) || knownField(block.text) !== null,
    );
    const fields = new Set(hits.map((block) => fieldForHeader(block.text)));
    if (hits.length >= 2 && fields.has("id") && hits.length > best) {
      best = hits.length;
      headerAt = index;
      const start = merged.indexOf(hits[0] as ScreenBlock);
      const end = merged.lastIndexOf(hits[hits.length - 1] as ScreenBlock);
      headers = merged.slice(start, end + 1);
    }
  });
  if (headerAt < 0 && options.headerLayout?.length) {
    headers = [...options.headerLayout].sort((a, b) => a.bounds.left - b.bounds.left);
  }
  if (!headers.length) {
    return emptyTableRead("unreadable", "No table headers were found in the screen text.");
  }
  const columns = columnsFrom(headers.map((block) => ({ text: block.text, bounds: block.bounds })));
  const rows: TableRow[] = [];
  let dropped = 0;
  let lastTop = headerAt >= 0 ? (headers[0]?.bounds.top ?? 0) : Number.NaN;
  let pitch = 0;
  for (const line of visual.slice(headerAt + 1)) {
    const placed = placeScreenCells(headers, line);
    const filled = placed.cells.filter((cell) => cell.length > 0).length;
    const top = Math.min(...line.map((block) => block.bounds.top));
    const straddled = placed.unplaced.some((block) => {
      const first = headers[0]?.bounds;
      const last = headers[headers.length - 1]?.bounds;
      return (
        first !== undefined &&
        last !== undefined &&
        block.bounds.left < last.left + last.w &&
        block.bounds.left + block.bounds.w > first.left
      );
    });
    if (pitch > 0 && top - lastTop > pitch * 2.5) break;
    if (filled < 2 && !straddled) {
      if (rows.length) break;
      continue;
    }
    if (straddled) dropped += 1;
    if (Number.isFinite(lastTop) && top > lastTop) pitch = pitch || top - lastTop;
    lastTop = top;
    const index = rows.length;
    const ref = `row-${index}`;
    const cells = columns.map((column) => {
      const pieces = placed.cells[column.index] ?? [];
      const text = joinPieces(pieces.map((piece) => cellText(piece.text)));
      const bounds = unionBounds(pieces);
      if (!text)
        return makeCell(
          column,
          null,
          "ocr",
          straddled || column.field !== "action" ? "inaccessible" : "empty",
        );
      const doubtful = pieces.some((piece) => (piece.uncertainty ?? 0) >= 0.5);
      if (doubtful && CONSEQUENTIAL.has(column.field)) {
        return {
          ...makeCell(column, null, "ocr", "uncertain", bounds),
          readings: { cdp: "", ocr: text },
        };
      }
      return makeCell(column, text, "ocr", "read", bounds);
    });
    const action = cells.find((cell) => cell.field === "action");
    const bounds = unionBounds(placed.cells.flat());
    rows.push({
      ref,
      index,
      cells,
      actions: action?.value
        ? [
            {
              label: action.value,
              role: "button",
              rowRef: ref,
              ...(action.bounds ? { bounds: action.bounds } : {}),
            },
          ]
        : [],
      inView: true,
      ...(bounds ? { bounds } : {}),
    });
  }
  if (!rows.length)
    return emptyTableRead("unreadable", "No table rows were found in the screen text.");
  let state: TableCoverage;
  if (dropped || hasGaps(rows)) {
    state = coverage(
      "partially-read",
      rows.length,
      "Some screen text could not be placed in a cell.",
    );
  } else if (options.startSeen && options.endReached) {
    state = coverage(
      "end-reached",
      rows.length,
      "The whole table was read from the screen.",
      rows.length,
    );
  } else {
    state = coverage("visible", rows.length, "Only the rows visible on screen were read.");
  }
  return {
    source: "ocr",
    space: "screen",
    tab: null,
    columns,
    rows,
    coverage: state,
    redactedFields: [],
  };
}

function comparable(value: string): string {
  return cellText(value)
    .toLowerCase()
    .replace(/(\p{Sc}|[+\-−(])\s+/gu, "$1")
    .replace(/\s+([.,)%])/g, "$1");
}

function sameValue(a: string, b: string): boolean {
  return comparable(a) === comparable(b);
}

function ocrValue(cell: TableCell | undefined): string | null {
  if (!cell) return null;
  if (cell.status === "read") return cell.value;
  if (cell.status === "uncertain" && cell.readings?.ocr) return cell.readings.ocr;
  return null;
}

function pairScore(cdp: TableRow, ocr: TableRow): number {
  let score = 0;
  for (const cell of cdp.cells) {
    if (cell.status !== "read" || !cell.value || cell.field === "action") continue;
    const other = ocrValue(rowCell(ocr, cell.field));
    if (!other || !sameValue(cell.value, other)) continue;
    score += cell.field === "id" ? 3 : 1;
  }
  return score;
}

/** Monotonic pairing of OCR rows with page rows. */
function alignRows(cdp: readonly TableRow[], ocr: readonly TableRow[]): Map<number, TableRow> {
  const n = cdp.length;
  const m = ocr.length;
  const best: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  const at = (i: number, j: number) => best[i]?.[j] ?? 0;
  const scores = cdp.map((row) => ocr.map((other) => pairScore(row, other)));
  const score = (i: number, j: number) => scores[i]?.[j] ?? 0;
  for (let i = n - 1; i >= 0; i -= 1) {
    const line = best[i];
    if (!line) continue;
    for (let j = m - 1; j >= 0; j -= 1) {
      const s = score(i, j);
      const paired = s > 0 ? s + at(i + 1, j + 1) : Number.NEGATIVE_INFINITY;
      line[j] = Math.max(paired, at(i + 1, j), at(i, j + 1));
    }
  }
  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const s = score(i, j);
    if (s > 0 && at(i, j) === s + at(i + 1, j + 1)) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (at(i + 1, j) >= at(i, j + 1)) i += 1;
    else j += 1;
  }
  // Fill equal-length gaps between anchors so a row whose cells all disagree is still compared.
  const filled: Array<[number, number]> = [];
  const anchors: Array<[number, number]> = [[-1, -1], ...pairs, [n, m]];
  for (let k = 1; k < anchors.length; k += 1) {
    const [pi, pj] = anchors[k - 1] as [number, number];
    const [ni, nj] = anchors[k] as [number, number];
    const gap = ni - pi - 1;
    if (
      pairs.length &&
      gap > 0 &&
      gap === nj - pj - 1 &&
      (k > 1 || gap === 1) &&
      (k < anchors.length - 1 || gap === 1)
    ) {
      for (let g = 1; g <= gap; g += 1) filled.push([pi + g, pj + g]);
    }
    if (k < anchors.length - 1) filled.push([ni, nj]);
  }
  const result = new Map<number, TableRow>();
  for (const [ci, oj] of filled) {
    const row = cdp[ci];
    const other = ocr[oj];
    if (row && other) result.set(row.index, other);
  }
  return result;
}

/** Combine a page read with an OCR read of the same screen. */
export function mergeTableReads(cdp: TableRead, ocr: TableRead | null): TableRead {
  if (cdp.coverage.state === "blocked") return cdp;
  if (!ocr || !ocr.rows.length) return cdp;
  if (!cdp.columns.length) {
    return { ...ocr, tab: cdp.tab };
  }
  const visible = cdp.rows.filter((row) => row.inView !== false);
  const pairs = alignRows(visible, ocr.rows);
  const rows = cdp.rows.map((row) => {
    const other = pairs.get(row.index);
    if (!other) return row;
    const cells = row.cells.map((cell) => {
      const seenCell = rowCell(other, cell.field);
      const seen = ocrValue(seenCell);
      if (!seen) return cell;
      const doubtful = seenCell?.status === "uncertain";
      if (
        cell.status === "inaccessible" ||
        (cell.status === "empty" && CONSEQUENTIAL.has(cell.field))
      ) {
        return doubtful
          ? {
              ...cell,
              value: null,
              source: "ocr" as const,
              status: "uncertain" as const,
              readings: { cdp: "", ocr: seen },
            }
          : { ...cell, value: seen, source: "ocr" as const, status: "read" as const };
      }
      if (cell.status !== "read" || cell.value === null) return cell;
      if (sameValue(cell.value, seen)) return { ...cell, source: "cdp+ocr" as const };
      if (!CONSEQUENTIAL.has(cell.field)) return cell;
      return {
        ...cell,
        value: null,
        source: "cdp+ocr" as const,
        status: "uncertain" as const,
        readings: { cdp: cell.value, ocr: seen },
      };
    });
    return { ...row, cells };
  });
  let state = cdp.coverage;
  const unpaired = ocr.rows.length - pairs.size;
  if (state.complete && unpaired > 0) {
    state = coverage(
      "partially-read",
      rows.length,
      "Some rows on screen did not match the page content.",
      state.rowsTotal,
    );
  } else if (state.complete && hasGaps(rows)) {
    state = coverage("partially-read", rows.length, "Some cells are uncertain.", state.rowsTotal);
  } else if (
    state.state === "partially-read" &&
    !state.continuation &&
    hasGaps(cdp.rows) &&
    !hasGaps(rows) &&
    cdp.coverage.reason === "Some cells could not be read."
  ) {
    state = coverage(
      "end-reached",
      rows.length,
      "Every row in the table was read.",
      state.rowsTotal ?? rows.length,
    );
  }
  return { ...cdp, source: pairs.size ? "cdp+ocr" : cdp.source, rows, coverage: state };
}

function redactSet(fields: readonly string[] | undefined): Set<string> {
  return new Set((fields ?? DEFAULT_REDACT_FIELDS).map((field) => fieldForHeader(field)));
}

/** Replace redacted fields everywhere in a table read. */
export function redactTable(table: TableRead, redactFields?: readonly string[]): TableRead {
  const fields = redactSet(redactFields);
  const secrets = new Set<string>();
  for (const row of table.rows) {
    for (const cell of row.cells) {
      if (!fields.has(cell.field)) continue;
      for (const value of [cell.value, cell.readings?.cdp, cell.readings?.ocr]) {
        if (value && value !== REDACTED && value.length >= 3) secrets.add(value);
      }
    }
  }
  const ordered = [...secrets].sort((a, b) => b.length - a.length);
  const scrub = (value: string) =>
    ordered.reduce((text, secret) => text.split(secret).join(REDACTED), value);
  const rows = table.rows.map((row) => ({
    ...row,
    cells: row.cells.map((cell) => {
      if (fields.has(cell.field)) {
        const { readings: _readings, ...rest } = cell;
        return { ...rest, value: REDACTED, status: "redacted" as const };
      }
      if (!ordered.length) return cell;
      return {
        ...cell,
        value: cell.value === null ? null : scrub(cell.value),
        ...(cell.readings
          ? { readings: { cdp: scrub(cell.readings.cdp), ocr: scrub(cell.readings.ocr) } }
          : {}),
      };
    }),
    actions: row.actions.map((action) => ({ ...action, label: scrub(action.label) })),
  }));
  const redactedFields = [...new Set([...table.redactedFields, ...fields])];
  return { ...table, rows, redactedFields };
}

function cellLabel(cell: TableCell): string {
  if (cell.status === "uncertain") return "[uncertain]";
  if (cell.status === "inaccessible") return "[unreadable]";
  return cell.value ?? "";
}

/** One row as text for logs or the model. Customer names are redacted by default. */
export function rowExcerpt(row: TableRow, redactFields?: readonly string[]): string {
  const fields = redactSet(redactFields);
  return row.cells
    .map((cell) => `${cell.header}: ${fields.has(cell.field) ? REDACTED : cellLabel(cell)}`)
    .join(" | ");
}

/** A capped, redacted excerpt of a table read. */
export function tableExcerpt(
  table: TableRead,
  options: { redactFields?: readonly string[]; fromRow?: number; limit?: number } = {},
): { text: string; continuation: { fromRow: number } | null } {
  const safe = redactTable(table, options.redactFields);
  const limit = options.limit ?? 3_600;
  const start = options.fromRow ?? 0;
  const lines = [`Coverage: ${safe.coverage.state}. ${safe.coverage.reason}`];
  let length = lines[0]?.length ?? 0;
  for (const row of safe.rows) {
    if (row.index < start) continue;
    const line = rowExcerpt(row, options.redactFields);
    if (lines.length > 1 && length + line.length + 1 > limit) {
      return { text: lines.join("\n"), continuation: { fromRow: row.index } };
    }
    lines.push(line);
    length += line.length + 1;
  }
  return { text: lines.join("\n"), continuation: safe.coverage.continuation };
}

export interface InvoiceCandidate {
  rowRef: string;
  index: number;
  id: string | null;
  balance: string | null;
  due: string | null;
  /** Short label that tells candidates apart, such as "April". */
  label: string;
  /** Balance and due date together. */
  context: string;
  excerpt: string;
  uncertain: string[];
  bounds?: ScreenArea;
}

export type InvoiceLookupStatus = "found" | "ambiguous" | "uncertain" | "not-found" | "absent";

export interface InvoiceLookup {
  status: InvoiceLookupStatus;
  invoiceId: string;
  /** Set only when exactly one row matches and its values are settled. */
  match: InvoiceCandidate | null;
  candidates: InvoiceCandidate[];
  message: string;
  coverage: TableCoverage;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function monthOf(due: string | null): string | null {
  if (!due) return null;
  const iso = due.match(/^\d{4}-(\d{2})-\d{2}/);
  if (iso) return MONTHS[Number(iso[1]) - 1] ?? null;
  for (const word of due.toLowerCase().match(/[a-z]+/g) ?? []) {
    if (word.length < 3) continue;
    const month = MONTHS.find((name) => name.toLowerCase().startsWith(word));
    if (month) return month;
  }
  return null;
}

function valueOf(row: TableRow, field: string): string | null {
  const cell = rowCell(row, field);
  return cell?.status === "read" && cell.value ? cell.value : null;
}

function candidateFor(row: TableRow, redactFields?: readonly string[]): InvoiceCandidate {
  const id = valueOf(row, "id");
  const balance = valueOf(row, "balance");
  const due = valueOf(row, "due");
  const uncertain = row.cells
    .filter(
      (cell) =>
        CONSEQUENTIAL.has(cell.field) &&
        (cell.status === "uncertain" || cell.status === "inaccessible"),
    )
    .map((cell) => cell.field);
  const context = [balance ?? "balance unknown", due ? `due ${due}` : "due date unknown"].join(" ");
  return {
    rowRef: row.ref,
    index: row.index,
    id,
    balance,
    due,
    label: due ?? balance ?? `row ${row.index + 1}`,
    context,
    excerpt: rowExcerpt(row, redactFields),
    uncertain,
    ...(row.bounds ? { bounds: row.bounds } : {}),
  };
}

function distinct(values: Array<string | null>): values is string[] {
  return (
    values.every((value) => !!value) &&
    new Set(values.map((v) => v?.toLowerCase())).size === values.length
  );
}

function labelCandidates(candidates: InvoiceCandidate[]): InvoiceCandidate[] {
  const options: Array<Array<string | null>> = [
    candidates.map((c) => monthOf(c.due)),
    candidates.map((c) => c.due),
    candidates.map((c) => c.balance),
    candidates.map((c) => (c.balance && c.due ? c.context : null)),
  ];
  const labels = options.find(distinct) ?? candidates.map((c) => `row ${c.index + 1}`);
  return candidates.map((candidate, i) => ({ ...candidate, label: labels[i] ?? candidate.label }));
}

function orList(labels: readonly string[]): string {
  if (labels.length <= 1) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} or ${labels[labels.length - 1]}`;
}

function idKey(id: string): string {
  return cellText(id)
    .toUpperCase()
    .replace(/[‐‑‒–—−]/g, "-");
}

function idMatches(cell: TableCell | undefined, key: string): "yes" | "maybe" | "no" {
  if (!cell) return "no";
  if (cell.status === "read")
    return cell.value !== null && idKey(cell.value) === key ? "yes" : "no";
  if (cell.status === "uncertain" && cell.readings) {
    return idKey(cell.readings.cdp) === key || idKey(cell.readings.ocr) === key ? "maybe" : "no";
  }
  return "no";
}

function rowsPhrase(count: number): string {
  return count === 1 ? "the 1 row I could read" : `the ${count} rows I could read`;
}

/** Find an invoice by ID. Duplicate IDs return every candidate. */
export function findInvoice(
  table: TableRead,
  invoiceId: string,
  options: { redactFields?: readonly string[] } = {},
): InvoiceLookup {
  const safe = redactTable(table, options.redactFields);
  const id = cellText(invoiceId);
  const key = idKey(id);
  const base = {
    invoiceId: id,
    match: null,
    candidates: [] as InvoiceCandidate[],
    coverage: safe.coverage,
  };
  if (safe.coverage.state === "blocked" || safe.coverage.state === "unreadable") {
    return {
      ...base,
      status: "not-found",
      message: `I could not read the invoices. ${safe.coverage.reason}`,
    };
  }
  const hits = safe.rows.filter((row) => idMatches(rowCell(row, "id"), key) !== "no");
  const candidates = hits.map((row) => candidateFor(row, options.redactFields));
  if (candidates.length > 1) {
    const labelled = labelCandidates(candidates);
    return {
      ...base,
      status: "ambiguous",
      candidates: labelled,
      message: `Which ${id} do you mean, ${orList(labelled.map((c) => c.label))}?`,
    };
  }
  const only = candidates[0];
  if (only) {
    if (only.uncertain.length) {
      const names = only.uncertain.map(
        (field) => safe.columns.find((c) => c.field === field)?.header ?? field,
      );
      return {
        ...base,
        status: "uncertain",
        candidates,
        message: `I am not sure of the ${names.join(" and ").toLowerCase()} for ${id}.`,
      };
    }
    return {
      ...base,
      status: "found",
      match: only,
      candidates,
      message: `Found ${id}: ${only.context}.`,
    };
  }
  const unreadIds = safe.rows.some((row) => {
    const cell = rowCell(row, "id");
    return !cell || cell.status !== "read" || !cell.value;
  });
  if (safe.coverage.complete && safe.coverage.state === "end-reached" && !unreadIds) {
    return { ...base, status: "absent", message: `There is no invoice ${id}.` };
  }
  return {
    ...base,
    status: "not-found",
    message: `No matching invoice in ${rowsPhrase(safe.coverage.rowsRead)}.`,
  };
}

/** Pick one candidate the user chose by its label, due date, balance or row. */
export function chooseInvoice(lookup: InvoiceLookup, choice: string): InvoiceCandidate | null {
  const wanted = cellText(choice).toLowerCase();
  if (!wanted) return null;
  const hits = lookup.candidates.filter((candidate) =>
    [
      candidate.rowRef,
      candidate.label,
      candidate.due,
      candidate.balance,
      candidate.context,
      monthOf(candidate.due),
    ].some((value) => value?.toLowerCase() === wanted),
  );
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

/** The draft line for an invoice, or null when any part is unknown. */
export function formatInvoiceLine(candidate: InvoiceCandidate): string | null {
  const { id, balance, due } = candidate;
  if (!id || !balance || !due) return null;
  return `${id} · ${balance} due ${due}`;
}

export type TableActionLookup =
  | { status: "one"; action: TableAction }
  | { status: "none" | "ambiguous"; actions: TableAction[]; message: string };

/**
 * Resolve a row action such as "View". Without a row, repeated labels stay ambiguous.
 * `row` may be a row ref or an invoice ID.
 */
export function resolveTableAction(
  table: TableRead,
  label: string,
  row?: string,
): TableActionLookup {
  const wanted = cellText(label).toLowerCase();
  let rows = table.rows;
  if (row !== undefined) {
    const byRef = table.rows.filter((candidate) => candidate.ref === row);
    rows = byRef.length
      ? byRef
      : table.rows.filter((candidate) => idMatches(rowCell(candidate, "id"), idKey(row)) !== "no");
    if (rows.length > 1) {
      return {
        status: "ambiguous",
        actions: rows.flatMap((candidate) =>
          candidate.actions.filter((a) => a.label.toLowerCase() === wanted),
        ),
        message: `More than one row matches ${row}.`,
      };
    }
  }
  const actions = rows.flatMap((candidate) =>
    candidate.actions.filter((action) => action.label.toLowerCase() === wanted),
  );
  const [action] = actions;
  if (actions.length === 1 && action) {
    if (row === undefined && !table.coverage.complete) {
      return {
        status: "ambiguous",
        actions,
        message: `Other "${label}" controls may be in rows that were not read.`,
      };
    }
    return { status: "one", action };
  }
  if (!actions.length)
    return { status: "none", actions, message: `No "${label}" control was found.` };
  return {
    status: "ambiguous",
    actions,
    message: `There are ${actions.length} "${label}" controls; choose a row.`,
  };
}

/** Combine page and OCR reads and redact the result. */
export function readInvoiceTable(input: {
  cdp?: TableRead | null;
  ocr?: OcrInput | null;
  ocrOptions?: OcrTableOptions;
  redactFields?: readonly string[];
}): TableRead {
  const cdp = input.cdp ?? emptyTableRead("unreadable", "No page content was available.");
  if (cdp.coverage.state === "blocked") return redactTable(cdp, input.redactFields);
  const ocr = input.ocr?.length
    ? tableFromScreenBlocks(input.ocr, {
        headers: cdp.columns.map((column) => column.header),
        ...input.ocrOptions,
      })
    : null;
  const merged = mergeTableReads(cdp, ocr);
  const result = !merged.columns.length && ocr && !input.cdp ? ocr : merged;
  return redactTable(result, input.redactFields);
}
