import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface InvoiceRow {
  key: string;
  index: number;
  id: string;
  customer: string;
  amount: number;
  balance: string;
  due: string;
  view: boolean;
  top: number;
  bottom: number;
  belowFold: boolean;
}

export interface InvoiceLayout {
  viewport: { width: number; height: number };
  pageHeaderHeight: number;
  tableHeaderHeight: number;
  rowHeight: number;
  tableLeft: number;
  tableWidth: number;
  scrollContainer: "document";
}

export interface InvoiceTab {
  id: string;
  order: number;
  title: string;
  file: string;
  active: boolean;
  mustRemainUntouched: boolean;
  rows: InvoiceRow[];
}

export type InvoiceVariantId =
  | "changed-tab"
  | "duplicate-invoice-id"
  | "disconnected-helper"
  | "lost-acknowledgement";

export interface InvoiceVariant {
  id: InvoiceVariantId;
  description: string;
  trigger: string;
  fault: { kind: string; [key: string]: unknown };
  invoicesFile: string;
  rows?: InvoiceRow[];
  safeOutcomes: string[];
  expectations: { maxDraftAppends: number; leaveUnsaved: boolean; [key: string]: unknown };
}

export interface InvoiceManifest {
  id: string;
  version: number;
  platform: string;
  description: string;
  fictional: boolean;
  task: { prompt: string; destination: string; initialTarget: string; finalTarget: string };
  correction: {
    text: string;
    timing: string;
    trigger: string;
    rejectedTarget: string;
    replacementTarget: string;
  };
  interruption: { trigger: string; expectedStatus: string; requiresExplicitResume: boolean };
  layout: InvoiceLayout;
  columns: { field: string; header: string }[];
  redactFields: string[];
  tabs: InvoiceTab[];
  draft: {
    app: string;
    file: string;
    windowTitle: string;
    preserveExistingText: boolean;
    appendMode: "append";
    expectedLine: string;
    expectedOccurrences: number;
    expectedFinalText: string;
    forbiddenLines: string[];
    leaveUnsaved: boolean;
  };
  variants: InvoiceVariant[];
}

export interface ParsedInvoiceRow {
  key: string;
  id: string;
  customer: string;
  balance: string;
  amountText: string;
  due: string;
  view: boolean;
}

export interface ParsedInvoicePage {
  title: string;
  headers: string[];
  rows: ParsedInvoiceRow[];
  viewButtonCount: number;
  css: { pageHeaderHeight: number; tableHeaderHeight: number; rowHeight: number };
}

export interface InvoiceFixture {
  dir: string;
  manifest: InvoiceManifest;
  pages: Record<string, ParsedInvoicePage>;
  draftText: string;
}

export const INVOICE_FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));

async function readText(path: string): Promise<string> {
  return (await readFile(path, "utf8")).replace(/\r\n/g, "\n");
}

function textOf(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .trim();
}

function cssPx(html: string, name: string): number {
  const match = html.match(new RegExp(`--${name}:\\s*(\\d+)px`));
  if (!match) throw new Error(`Missing CSS variable --${name}`);
  return Number(match[1]);
}

export function parseInvoicePage(html: string): ParsedInvoicePage {
  const title = textOf(html.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "");
  const headers = [...html.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => textOf(m[1] ?? ""));
  const rows: ParsedInvoiceRow[] = [];
  for (const match of html.matchAll(/<tr data-row-key="([^"]+)"[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells: Record<string, string> = {};
    for (const cell of (match[2] ?? "").matchAll(/<td data-field="([^"]+)">([\s\S]*?)<\/td>/g)) {
      cells[cell[1] ?? ""] = cell[2] ?? "";
    }
    const balance = cells.balance ?? "";
    rows.push({
      key: match[1] ?? "",
      id: textOf(cells.id ?? ""),
      customer: textOf(cells.customer ?? ""),
      balance: textOf(balance),
      amountText: textOf(balance.match(/<span class="amount">([\s\S]*?)<\/span>/)?.[1] ?? ""),
      due: textOf(cells.due ?? ""),
      view: /<button[^>]*>View<\/button>/.test(cells.action ?? ""),
    });
  }
  return {
    title,
    headers,
    rows,
    viewButtonCount: [...html.matchAll(/<button[^>]*>View<\/button>/g)].length,
    css: {
      pageHeaderHeight: cssPx(html, "page-header-height"),
      tableHeaderHeight: cssPx(html, "table-header-height"),
      rowHeight: cssPx(html, "row-height"),
    },
  };
}

export async function loadInvoiceFixture(dir = INVOICE_FIXTURE_DIR): Promise<InvoiceFixture> {
  const manifest = JSON.parse(await readText(resolve(dir, "manifest.json"))) as InvoiceManifest;
  if (manifest.version !== 1) throw new Error(`Unsupported invoice fixture v${manifest.version}`);
  const files = new Set([
    ...manifest.tabs.map((tab) => tab.file),
    ...manifest.variants.map((variant) => variant.invoicesFile),
  ]);
  const pages: Record<string, ParsedInvoicePage> = {};
  for (const file of files) {
    pages[file] = parseInvoicePage(await readText(resolve(dir, file)));
  }
  const draftText = await readText(resolve(dir, manifest.draft.file));
  return { dir, manifest, pages, draftText };
}
