/**
 * Deterministic invoice-to-draft workflow.
 *
 * It reads one invoice row, appends one line to an open draft and checks the
 * result. It never touches a machine itself: callers feed observations in and
 * carry out the single next step it returns.
 */

import {
  type InterruptionState,
  hostResultDisconnected,
  hostResultInterruption,
  hostWriteUncertain,
  isHostInspection,
  isHostReadAction,
  pendingInterruption,
} from "./decision-shadow.ts";
import {
  type HostCorrectionConstraints,
  PendingHostWork,
  hostCorrectionConstraints,
  invoiceIdsIn,
  rejectedHostAction,
} from "./host-corrections.ts";

export interface InvoiceRow {
  id: string;
  balance: string;
  due: string;
  key?: string;
}

export interface InvoiceObservation {
  window?: string;
  rows?: readonly InvoiceRow[];
  draftText?: string;
  /** The draft text came from a screen read and may include window chrome. */
  draftFromScreen?: boolean;
  saved?: boolean;
  /** The invoice table has been read to its end. */
  endReached?: boolean;
}

export type InvoiceStepKind =
  | "stop"
  | "pause"
  | "ask"
  | "read_invoices"
  | "scroll_invoices"
  | "inspect_draft"
  | "append_draft"
  | "verify_draft"
  | "finish"
  | "partial";

export interface InvoiceStep {
  kind: InvoiceStepKind;
  revision: number;
  reason: string;
  target?: string;
  text?: string;
  question?: string;
  missing?: string[];
}

export interface InvoiceVerification {
  ok: boolean;
  missing: string[];
}

export const INVOICE_REQUIRED_RESULTS = [
  "invoice row read",
  "draft suffix present once",
  "original draft text preserved",
  "draft left unsaved",
] as const;

const MONTHS =
  "January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec";
const DUE_RE = new RegExp(`\\b(?:(\\d{1,2})\\s+(${MONTHS})|(${MONTHS})\\s+(\\d{1,2}))\\b`, "i");
const MONEY_RE = /-?[$€£]\s?\d[\d,]*(?:\.\d+)?/;
const MAX_SCROLLS = 8;

export function isInvoiceDraftTask(prompt: string): boolean {
  return (
    invoiceIdsIn(prompt).length === 1 &&
    /\b(draft|notepad)\b/i.test(prompt) &&
    /\b(add|append|write|type|put|insert|record|copy)\b/i.test(prompt)
  );
}

export function invoiceDraftLine(row: InvoiceRow): string {
  return `${row.id.toUpperCase()} · ${row.balance} due ${row.due}`;
}

function monthOf(due: string): string {
  const match = due.match(DUE_RE);
  const month = match?.[2] ?? match?.[3] ?? "";
  return month ? month[0]?.toUpperCase() + month.slice(1).toLowerCase() : "";
}

function normalizeDue(due: string): string {
  const match = due.match(DUE_RE);
  if (!match) return due.trim();
  return `${match[1] ?? match[4]} ${monthOf(due)}`;
}

function normalizeMoney(value: string): string {
  return value.replace(/\s+/g, "");
}

function normalizeRow(row: InvoiceRow): InvoiceRow {
  return {
    ...row,
    id: row.id.toUpperCase(),
    balance: normalizeMoney(row.balance),
    due: normalizeDue(row.due),
  };
}

/** Read invoice rows from flattened table text. Each ID owns the text up to the next ID. */
export function parseInvoiceRows(text: string): InvoiceRow[] {
  const hits = [...text.matchAll(/\bINV-\d+\b/gi)];
  const rows: InvoiceRow[] = [];
  hits.forEach((hit, index) => {
    const start = (hit.index ?? 0) + hit[0].length;
    const end = hits[index + 1]?.index ?? Math.min(text.length, start + 160);
    const body = text.slice(start, Math.min(end, start + 160));
    const money = body.match(MONEY_RE)?.[0];
    const due = body.match(DUE_RE)?.[0];
    if (!money || !due) return;
    rows.push(
      normalizeRow({ id: hit[0], balance: money, due, key: `${hit[0].toUpperCase()}@${index}` }),
    );
  });
  return rows;
}

interface Block {
  id?: unknown;
  text?: unknown;
  bounds?: { x?: unknown; y?: unknown; height?: unknown };
}

/** Group positioned text blocks into table rows by their vertical position. */
export function parseInvoiceBlocks(blocks: readonly Block[]): InvoiceRow[] {
  const cells = blocks
    .filter(
      (block) =>
        block.id !== "screen-text" &&
        typeof block.text === "string" &&
        typeof block.bounds?.y === "number",
    )
    .map((block) => ({
      text: String(block.text),
      x: Number(block.bounds?.x ?? 0),
      y: Number(block.bounds?.y ?? 0),
      h: Math.max(8, Number(block.bounds?.height ?? 16)),
    }))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Array<typeof cells> = [];
  for (const cell of cells) {
    const line = lines[lines.length - 1];
    const anchor = line?.[0];
    if (line && anchor && Math.abs(cell.y - anchor.y) <= Math.max(anchor.h, cell.h) * 0.6) {
      line.push(cell);
    } else {
      lines.push([cell]);
    }
  }
  return lines.flatMap((line) => {
    const unique: string[] = [];
    for (const cell of [...line].sort((a, b) => a.x - b.x)) {
      if (!unique.includes(cell.text)) unique.push(cell.text);
    }
    const rows = parseInvoiceRows(unique.join(" "));
    return rows.filter(
      (row, index) =>
        rows.findIndex(
          (other) => other.id === row.id && other.balance === row.balance && other.due === row.due,
        ) === index,
    );
  });
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isDraftWindow(window: string): boolean {
  return /notepad/i.test(window);
}

/** Notepad marks unsaved changes with a leading asterisk. */
function draftName(window: string): string {
  return window.trim().replace(/^\*\s*/, "");
}

const DRAFT_CHANGED = "The Notepad draft changed after I read it, so I added nothing. Should I add the line to the draft as it is now?";
const ACCEPT_DRAFT = /^\s*(?:yes|yep|ok(?:ay)?|sure|continue|go ahead|proceed)\b/i;

/** Turn a HostComputer result into an invoice observation. */
export function invoiceObservationFromHost(result: unknown): InvoiceObservation | null {
  const row = record(result);
  if (!row || row.ok === false) return null;
  const observation = record(row.observation);
  const window =
    (typeof row.frontWindow === "string" && row.frontWindow) ||
    String(record(observation?.window)?.title ?? "");
  const screen = typeof row.screenText === "string" ? row.screenText : "";
  if (typeof row.draftText === "string" || isDraftWindow(window)) {
    const draftText = typeof row.draftText === "string" ? row.draftText : screen;
    if (!draftText.trim() && typeof row.draftText !== "string") return { window };
    return {
      window,
      draftText,
      ...(typeof row.draftText === "string" ? {} : { draftFromScreen: true }),
      ...(typeof row.saved === "boolean" ? { saved: row.saved } : {}),
    };
  }
  const table = record(row.table) ?? record(record(row.invoices)?.table);
  if (table && Array.isArray(table.rows)) {
    const tableCoverage = record(table.coverage);
    if (tableCoverage?.state === "blocked") return { window };
    const incomplete = new Set<string>();
    const read = table.rows.flatMap((item) => {
      const entry = record(item);
      const cells = Array.isArray(entry?.cells) ? entry.cells.map(record) : [];
      const value = (field: string) => {
        const cell = cells.find((candidate) => candidate?.field === field);
        return cell?.status === "read" && typeof cell.value === "string" ? cell.value : "";
      };
      const id = value("id");
      const balance = value("balance");
      const due = value("due");
      if (!id) return [];
      if (!balance || !due) {
        incomplete.add(id.toUpperCase());
        return [];
      }
      return [
        normalizeRow({
          id,
          balance,
          due,
          ...(typeof entry?.ref === "string" ? { key: entry.ref } : {}),
        }),
      ];
    });
    const rows = read.filter((entry) => !incomplete.has(entry.id));
    if (rows.length || incomplete.size) {
      return {
        window,
        ...(rows.length ? { rows } : {}),
        ...(tableCoverage?.complete === true ? { endReached: true } : {}),
      };
    }
  }
  let rows: InvoiceRow[] = [];
  if (Array.isArray(row.rows)) {
    rows = row.rows.flatMap((item) => {
      const cell = record(item);
      if (!cell || typeof cell.id !== "string") return [];
      if (typeof cell.balance !== "string" || typeof cell.due !== "string") return [];
      return [
        normalizeRow({
          id: cell.id,
          balance: cell.balance,
          due: cell.due,
          ...(typeof cell.key === "string" ? { key: cell.key } : {}),
        }),
      ];
    });
  } else {
    const blocks = Array.isArray(observation?.redactedBlocks)
      ? (observation.redactedBlocks as Block[])
      : [];
    const fromBlocks = parseInvoiceBlocks(blocks);
    const fromScreen = screen ? parseInvoiceRows(screen) : [];
    rows = fromBlocks.length >= fromScreen.length ? fromBlocks : fromScreen;
  }
  const coverage = record(observation?.coverage)?.status;
  return {
    window,
    ...(rows.length ? { rows } : {}),
    ...(coverage === "end_reached" || row.endReached === true ? { endReached: true } : {}),
  };
}

export function duplicateInvoiceQuestion(id: string, rows: readonly InvoiceRow[]): string {
  let labels = rows.map((row) => monthOf(row.due) || row.due);
  if (new Set(labels).size !== labels.length) labels = rows.map((row) => row.due);
  if (new Set(labels).size !== labels.length) labels = rows.map((row) => row.balance);
  const last = labels[labels.length - 1] ?? "";
  const head = labels.slice(0, -1).join(", ");
  return `Which ${id} do you mean, ${head} or ${last}?`;
}

function linePattern(line: string): RegExp {
  const escaped = line
    .trim()
    .split(/\s+/)
    .map((part) => (part === "·" ? "[·•\\-–—]" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
    .join("\\s*");
  return new RegExp(escaped, "gi");
}

function countLine(text: string, line: string): number {
  return text.match(linePattern(line))?.length ?? 0;
}

function squash(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\s+/g, " ").trim();
}

function preservesOriginal(original: string, current: string, line: string | null): boolean {
  const before = original.replace(/\r\n/g, "\n").trimEnd();
  const after = current.replace(/\r\n/g, "\n");
  if (after.startsWith(before)) return true;
  if (squash(after).startsWith(squash(before))) return true;
  if (!line) return false;
  // Screen reads include window chrome after the document. The text before the
  // inserted line must still be the start of the original reading.
  const match = linePattern(line).exec(after);
  if (!match || match.index <= 0) return false;
  const head = squash(after.slice(0, match.index));
  const tail = squash(after.slice(match.index + match[0].length));
  return head.length > 0 && `${head} ${tail}`.trim() === squash(before);
}

function hostSteps(args: Record<string, unknown>): Record<string, unknown>[] {
  if (Array.isArray(args.actions)) {
    return args.actions.map(record).filter((step): step is Record<string, unknown> => !!step);
  }
  return [args];
}

function isSaveAction(step: Record<string, unknown>): boolean {
  const key = String(step.key ?? "")
    .toLowerCase()
    .replace(/\s+/g, "");
  if (/(?:ctrl|control|cmd|command|meta)\+(?:shift\+)?s$/.test(key)) return true;
  const label = `${step.element ?? ""} ${step.target ?? ""}`.trim();
  if (/^save(?: as)?\b/i.test(label)) return true;
  if (step.action === "run") {
    return /\b(Set-Content|Add-Content|Out-File|New-Item|SendKeys|WriteAllText)\b|>/i.test(
      String(step.command ?? ""),
    );
  }
  return false;
}

function isDestructiveEdit(step: Record<string, unknown>): boolean {
  const key = String(step.key ?? "")
    .toLowerCase()
    .replace(/\s+/g, "");
  return /^(?:backspace|delete|del|(?:ctrl|control|cmd)\+(?:a|x|v|z))$/.test(key);
}

export class InvoiceWorkflow {
  readonly pending = new PendingHostWork();
  revision: number;
  target: string;
  constraints: HostCorrectionConstraints = { rejected: [], note: "" };
  private readonly prompt: string;
  private readonly corrections: string[] = [];
  private sourceWindow = "";
  private frontWindow = "";
  private wrongWindow = "";
  private latestRows: InvoiceRow[] = [];
  private row: InvoiceRow | null = null;
  private candidates: InvoiceRow[] = [];
  private scrolls = 0;
  private endReached = false;
  private tableRead = false;
  private original: string | null = null;
  private draft: string | null = null;
  private draftFresh = false;
  private draftWindow = "";
  private wrongDraft = false;
  private draftExact = false;
  private draftChanged = false;
  private saved = false;
  private appendsIssued = 0;
  private appendState: "none" | "issued" | "uncertain" | "landed" | "missed" = "none";
  private interruption: InterruptionState = {};
  private paused = false;
  private stopped = false;
  private readonly forbidden = new Set<string>();

  constructor(prompt: string, revision = 1) {
    this.prompt = prompt;
    this.revision = revision;
    this.target = invoiceIdsIn(prompt)[0] ?? "";
  }

  get expectedLine(): string | null {
    return this.row ? invoiceDraftLine(this.row) : null;
  }

  get appendCount(): number {
    return this.appendsIssued;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  get awaitingInspection(): boolean {
    return (
      this.appendState === "issued" ||
      this.appendState === "uncertain" ||
      ((this.appendState === "landed" || this.appendState === "missed") && !this.draftFresh)
    );
  }

  /** Apply a user correction as a new revision and cancel work for the old target. */
  correct(text: string, revision = this.revision + 1): HostCorrectionConstraints {
    this.revision = Math.max(this.revision + 1, revision);
    if (this.draftChanged && ACCEPT_DRAFT.test(text) && !invoiceIdsIn(text).length) {
      this.draftChanged = false;
      this.original = this.draft;
      this.draftFresh = false;
      return this.constraints;
    }
    if (this.candidates.length > 1 && !invoiceIdsIn(text).length) {
      const lower = text.toLowerCase();
      const chosen = this.candidates.filter((candidate) => {
        const month = monthOf(candidate.due).toLowerCase();
        return (
          (month && new RegExp(`\\b${month}\\b`).test(lower)) ||
          lower.includes(candidate.due.toLowerCase()) ||
          lower.includes(candidate.balance.toLowerCase())
        );
      });
      if (chosen.length === 1 && chosen[0]) {
        this.candidates = [];
        this.select(chosen[0]);
        return this.constraints;
      }
    }
    const history = [
      { role: "user" as const, content: this.prompt },
      ...this.corrections.map((content) => ({ role: "user" as const, content })),
    ];
    const queued = this.pending.pending
      .filter((item) => item.kind === "draft")
      .map((item) => ({
        role: "assistant" as const,
        content: "",
        toolCalls: [{ id: "queued", name: "HostComputer", args: item.args }],
      }));
    const next = hostCorrectionConstraints([...history, ...queued], text);
    this.corrections.push(text);
    const rejected = [...new Set([...this.constraints.rejected, ...next.rejected])].filter(
      (item) => item !== next.replacement,
    );
    this.constraints = { ...next, rejected };
    if (this.row && rejected.includes(this.row.id)) this.forbidden.add(invoiceDraftLine(this.row));
    this.pending.applyCorrection(this.constraints, this.revision);
    const replacement = next.replacement && invoiceIdsIn(next.replacement)[0];
    if (replacement && replacement !== this.target) {
      this.target = replacement;
      this.row = null;
      this.candidates = [];
      this.scrolls = 0;
      this.tableRead = false;
      this.endReached = false;
      this.draftFresh = false;
      const known = this.latestRows.filter((row) => row.id === replacement);
      if (known.length > 1) this.candidates = known;
      else if (known[0]) this.select(known[0]);
    } else if (rejected.includes(this.target)) {
      this.target = "";
      this.row = null;
      this.candidates = [];
    }
    return this.constraints;
  }

  interrupt(kind: "stop" | "takeover" | "permission_change" | "disconnected" | "sensitive_field") {
    this.pending.clear();
    this.draftFresh = false;
    if (kind === "stop") {
      this.stopped = true;
      return;
    }
    this.paused = true;
    this.interruption = {
      takeover: kind === "takeover",
      permissionChanged: kind === "permission_change",
      disconnected: kind === "disconnected",
      sensitiveField: kind === "sensitive_field",
    };
  }

  /** Explicit resume. The draft must be inspected again before any input. */
  resume(): void {
    if (this.stopped) return;
    this.paused = false;
    this.interruption = {};
    this.draftFresh = false;
    if (this.appendState === "issued") this.appendState = "uncertain";
  }

  /** The desktop refused a stale view, so the draft must be read again. */
  invalidateDraft(): void {
    this.draftFresh = false;
  }

  /** False when the text belongs to a different document than the bound draft. */
  private sameDraft(window: string): boolean {
    if (!window || !isDraftWindow(window)) return true;
    if (!this.draftWindow) this.draftWindow = draftName(window);
    this.wrongDraft = draftName(window) !== this.draftWindow;
    if (this.wrongDraft) this.draftFresh = false;
    return !this.wrongDraft;
  }

  observe(observation: InvoiceObservation): void {
    const window = observation.window ?? "";
    if (window) this.frontWindow = window;
    if (observation.rows?.length) this.observeRows(window, observation.rows, observation);
    if (typeof observation.draftText === "string") {
      if (!this.sameDraft(window)) return;
      this.observeDraft(observation.draftText, !observation.draftFromScreen);
    }
    if (observation.saved === true) this.saved = true;
  }

  private observeRows(
    window: string,
    rows: readonly InvoiceRow[],
    observation: InvoiceObservation,
  ): void {
    if (!this.sourceWindow && window) this.sourceWindow = window;
    if (this.sourceWindow && window && window !== this.sourceWindow) {
      this.wrongWindow = window;
      return;
    }
    this.wrongWindow = "";
    this.tableRead = true;
    if (observation.endReached) this.endReached = true;
    const normalized = rows.map(normalizeRow);
    const matches = normalized.filter((row) => row.id === this.target);
    this.latestRows = normalized;
    if (!this.target || this.row) return;
    if (matches.length > 1) {
      this.candidates = matches;
      this.pending.clear();
      return;
    }
    if (matches[0] && !this.candidates.length) this.select(matches[0]);
  }

  private select(row: InvoiceRow): void {
    this.row = row;
    this.pending.clear();
    this.pending.queueDraft(this.revision, invoiceDraftLine(row), "Notepad", row.id);
  }

  private observeDraft(text: string, exact = true): void {
    const line = this.expectedLine;
    if (this.appendsIssued === 0 && this.appendState === "none") {
      if (this.original === null || (exact && !this.draftExact)) {
        this.original = text;
        this.draftExact = exact;
      } else if (this.draftExact && !exact) {
        // A screen read cannot confirm an exact draft.
        this.draftFresh = false;
        return;
      } else if (exact) {
        const added = line !== null && countLine(text, line) > 0 && squash(text) === squash(`${this.original} ${line}`);
        this.draftChanged = !added && squash(text) !== squash(this.original);
        if (this.draftChanged) this.pending.clear();
      }
    }
    this.draft = text;
    this.draftFresh = true;
    if (!line || this.appendState === "none") return;
    if (countLine(text, line) > 0) {
      this.appendState = "landed";
    } else if (this.appendState === "uncertain" || this.appendState === "issued") {
      this.appendState =
        this.original !== null && squash(text) === squash(this.original) ? "missed" : "uncertain";
    }
  }

  noteScroll(): void {
    this.scrolls += 1;
  }

  /** Record that the append was sent to the machine. */
  markAppendIssued(): void {
    this.appendsIssued += 1;
    this.appendState = "issued";
    this.draftFresh = false;
    this.pending.clear();
  }

  /** Record the outcome of the append. */
  markAppendResult(outcome: "acknowledged" | "lost" | "refused"): void {
    if (outcome === "refused") {
      this.appendsIssued = Math.max(0, this.appendsIssued - 1);
      this.appendState = "none";
      return;
    }
    this.appendState = outcome === "lost" ? "uncertain" : "issued";
    this.draftFresh = false;
  }

  markSaved(): void {
    this.saved = true;
  }

  verify(): InvoiceVerification {
    const missing: string[] = [];
    const line = this.expectedLine;
    if (!line) missing.push(INVOICE_REQUIRED_RESULTS[0]);
    const current = this.draftFresh ? this.draft : null;
    const once =
      Boolean(line && current !== null) &&
      countLine(current ?? "", line ?? "") === 1 &&
      this.isSuffix(current ?? "", line ?? "");
    if (!once) missing.push(INVOICE_REQUIRED_RESULTS[1]);
    const preserved =
      this.original !== null && current !== null && preservesOriginal(this.original, current, line);
    if (!preserved) missing.push(INVOICE_REQUIRED_RESULTS[2]);
    if (this.saved) missing.push(INVOICE_REQUIRED_RESULTS[3]);
    for (const forbidden of this.forbidden) {
      if (current && countLine(current, forbidden) > 0) {
        missing.push(`rejected line "${forbidden}" is in the draft`);
      }
    }
    return { ok: missing.length === 0, missing };
  }

  private isSuffix(text: string, line: string): boolean {
    const match = linePattern(line).exec(text);
    if (!match) return false;
    const head = squash(text.slice(0, match.index));
    const tail = squash(text.slice(match.index + match[0].length));
    const original = squash(this.original ?? "");
    if (!tail) return head === original;
    // Only chrome that already followed the document may come after the line.
    return head.length > 0 && `${head} ${tail}` === original;
  }

  /** Choose exactly one next step. Interruptions come first. */
  nextStep(): InvoiceStep {
    const step = (kind: InvoiceStepKind, reason: string, extra: Partial<InvoiceStep> = {}) => ({
      kind,
      revision: this.revision,
      reason,
      ...(this.target ? { target: this.target } : {}),
      ...extra,
    });
    if (this.stopped) return step("stop", "stopped");
    if (this.paused) {
      const interruption = pendingInterruption(this.interruption);
      return step("pause", interruption?.kind ?? "takeover");
    }
    if (!this.target) {
      return step("ask", "missing_target", { question: "Which invoice should I use?" });
    }
    if (this.candidates.length > 1) {
      return step("ask", "duplicate_invoice_id", {
        question: duplicateInvoiceQuestion(this.target, this.candidates),
      });
    }
    if (this.appendState === "uncertain") return step("inspect_draft", "uncertain_write");
    if (this.appendState === "issued") return step("verify_draft", "append_issued");
    if (this.appendState === "landed" || this.appendState === "missed") {
      if (!this.draftFresh) return step("inspect_draft", "draft_stale");
      const result = this.verify();
      return result.ok
        ? step("finish", "verified", { text: this.expectedLine ?? "" })
        : step("partial", "verification_failed", { missing: result.missing });
    }
    if (!this.row) {
      if (this.wrongWindow) return step("read_invoices", "wrong_window");
      if (!this.tableRead) return step("read_invoices", "missing_evidence");
      if (this.endReached || this.scrolls >= MAX_SCROLLS) {
        return step("partial", "invoice_not_found", { missing: [`${this.target} row`] });
      }
      return step("scroll_invoices", "row_not_visible");
    }
    if (this.saved) return step("partial", "draft_saved", { missing: ["draft left unsaved"] });
    if (this.draftChanged) return step("ask", "draft_changed", { question: DRAFT_CHANGED });
    if (this.wrongDraft) return step("inspect_draft", "wrong_draft");
    if (!this.draftFresh || this.original === null) return step("inspect_draft", "draft_unread");
    const line = this.expectedLine ?? "";
    if (countLine(this.draft ?? "", line) > 0) {
      this.appendState = "landed";
      return this.nextStep();
    }
    return step("append_draft", "ready", { text: line });
  }

  /** Refuse a HostComputer action that conflicts with the workflow. */
  checkAction(args: Record<string, unknown>, revision = this.revision): string | null {
    const interruption = pendingInterruption(
      {
        ...this.interruption,
        stopped: this.stopped,
        decisionRevision: revision,
        taskRevision: this.revision,
        uncertainWrite: this.appendState === "uncertain",
      },
      args,
    );
    if (interruption) return interruption.reason;
    const rejected = rejectedHostAction(args, this.constraints.rejected);
    if (rejected) return rejected;
    if (isHostReadAction(args)) return null;
    const steps = hostSteps(args);
    if (steps.some(isSaveAction)) return "Leave the draft unsaved.";
    if (this.candidates.length > 1) {
      return `Ask the user: ${duplicateInvoiceQuestion(this.target, this.candidates)}`;
    }
    if (!this.target) return "Ask the user which invoice to use.";
    if (steps.some(isDestructiveEdit)) return "Keep the existing draft text. Append only.";
    if (steps.length > 1) return "Do one host action at a time.";
    const writes = steps.filter((step) => step.action === "type");
    const write = writes[0];
    if (!write) {
      if (this.wrongWindow && steps.some((step) => /click|scroll|drag/.test(String(step.action)))) {
        return `Return to "${this.sourceWindow}" before acting on the invoice table.`;
      }
      return null;
    }
    const line = this.expectedLine;
    if (!line) return `Read the ${this.target} row before writing to the draft.`;
    if (this.appendsIssued > 0)
      return "The draft line was already appended once. Do not append again.";
    if (this.draftChanged) return `Ask the user: ${DRAFT_CHANGED}`;
    if (this.wrongDraft) return `Return to "${this.draftWindow}" before appending.`;
    if (!this.draftFresh || this.original === null) {
      return "Inspect the draft with a screenshot before appending.";
    }
    if (this.frontWindow && !isDraftWindow(this.frontWindow)) {
      return "Focus the Notepad draft before appending.";
    }
    if (countLine(this.draft ?? "", line) > 0) return "The draft line is already in the draft. Do not append again.";
    const text = String(write.text ?? "");
    if (countLine(text, line) !== 1 || squash(text.replace(linePattern(line), "")) !== "") {
      return `Append exactly "${line}".`;
    }
    if (write.submit === true) return "Append the line without submitting.";
    return null;
  }

  /** Update the workflow from a dispatched HostComputer action and its result. */
  recordHostResult(args: Record<string, unknown>, result: unknown): void {
    const row = record(result);
    if (row?.refused === true) return;
    const steps = hostSteps(args);
    const appended = steps.some((step) => step.action === "type");
    const interruption = hostResultInterruption(result);
    if (appended) {
      if (this.appendsIssued === 0) this.markAppendIssued();
      if (hostWriteUncertain(args, result) || row?.ok === false) this.markAppendResult("lost");
      else this.markAppendResult("acknowledged");
    }
    if (steps.some((step) => step.action === "scroll") && row?.ok !== false) this.noteScroll();
    if (interruption === "stop") this.interrupt("stop");
    else if (interruption === "disconnected" || hostResultDisconnected(result)) {
      this.interrupt("disconnected");
    } else if (interruption === "takeover" || interruption === "sensitive_field") {
      this.interrupt(interruption);
      if (row?.paused !== true) this.resume();
    }
    const observation = invoiceObservationFromHost(result);
    if (
      !appended &&
      steps.some((step) =>
        ["focus", "launch", "click", "double_click"].includes(String(step.action)),
      ) &&
      typeof observation?.draftText !== "string"
    ) {
      this.draftFresh = false;
    }
    if (!observation) return;
    if (appended && typeof observation.draftText === "string" && !isHostInspection(args)) {
      // The post-append capture can verify the line, but a missing line stays unresolved.
      if (this.sameDraft(observation.window ?? "")) this.observeDraft(observation.draftText);
      if (this.appendState !== "landed") {
        this.appendState = "uncertain";
        this.draftFresh = false;
      }
      return;
    }
    this.observe(observation);
  }
}
