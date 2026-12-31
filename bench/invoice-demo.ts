/**
 * Fixture demonstration of the invoice-to-draft workflow.
 * This never drives a live desktop. Callers feed fixture rows and a draft.
 */

import {
  type InvoiceRow,
  type InvoiceStep,
  InvoiceWorkflow,
} from "../packages/box-host/src/invoice-workflow.ts";
import {
  findInvoice,
  formatInvoiceLine,
  redactTable,
  tableFromRaw,
} from "../packages/desktop/src/invoice-read.ts";
import {
  type InvoiceFixture,
  type InvoiceVariantId,
  type ParsedInvoicePage,
  loadInvoiceFixture,
} from "./fixtures/invoice/loader.ts";

export const INVOICE_DEMO_PROMPT =
  "On this PC, find INV-084 in the open invoices tab. Add its balance and due date to my open Notepad draft. Leave it unsaved.";

export interface InvoiceDemoResult {
  ok: boolean;
  outcome: string;
  appends: number;
  draft: string;
  saved: boolean;
  question?: string;
  sourceLine?: string;
  inspectedBeforeRetry?: boolean;
  archiveTouched: boolean;
  takeoverBlocked?: boolean;
  saveBlocked?: boolean;
  steps: string[];
}

function pageTable(page: ParsedInvoicePage, title: string) {
  return redactTable(
    tableFromRaw(
      {
        headers: page.headers.map((text) => ({ text })),
        rows: page.rows.map((row) => ({
          cells: [
            { text: row.id },
            { text: row.customer },
            { text: row.balance },
            { text: row.due },
            { text: row.view ? "View" : "" },
          ],
          actions: row.view ? [{ label: "View", role: "button" }] : [],
        })),
        totalRows: page.rows.length,
      },
      { title, url: title },
    ),
  );
}

function rowsFrom(page: ParsedInvoicePage): InvoiceRow[] {
  return page.rows.map((row) => ({
    id: row.id,
    balance: row.balance,
    due: row.due,
    key: row.key,
  }));
}

function drive(
  flow: InvoiceWorkflow,
  input: {
    invoices: InvoiceRow[];
    visible: InvoiceRow[];
    archive: InvoiceRow[];
    draft: string;
    variant?: InvoiceVariantId;
    staleDraft?: boolean;
  },
): InvoiceDemoResult {
  const state = {
    draft: input.draft,
    saved: false,
    appends: 0,
    scrolled: false,
    window: "Invoices - Ledgerly - Google Chrome",
    inspectedBeforeRetry: false,
    archiveTouched: false,
    takeoverBlocked: false,
    saveBlocked: false,
  };
  const steps: string[] = [];
  let corrected = false;
  let takenOver = false;
  let disconnected = false;
  let lostAck = false;
  let tabSwitched = false;

  const observeInvoices = () => {
    const rows = state.scrolled ? input.invoices : input.visible;
    flow.observe({
      window: state.window,
      rows,
      endReached: state.scrolled,
    });
  };

  for (let i = 0; i < 40; i += 1) {
    const step: InvoiceStep = flow.nextStep();
    steps.push(step.kind);
    if (!corrected && flow.expectedLine?.startsWith("INV-084")) {
      corrected = true;
      flow.correct("Actually, use INV-085.");
      continue;
    }
    if (
      !takenOver &&
      corrected &&
      (step.kind === "append_draft" || (!input.staleDraft && step.kind === "inspect_draft"))
    ) {
      takenOver = true;
      flow.interrupt("takeover");
      state.takeoverBlocked = flow.checkAction({ action: "type", text: flow.expectedLine }) !== null;
      if (input.staleDraft) state.draft = `${state.draft.trimEnd()}\n- Edited by the user.\n`;
      continue;
    }
    if (flow.nextStep().kind === "pause" && takenOver && !disconnected) {
      flow.resume();
      continue;
    }
    if (
      input.variant === "changed-tab" &&
      !tabSwitched &&
      corrected &&
      (step.kind === "read_invoices" || step.kind === "scroll_invoices")
    ) {
      tabSwitched = true;
      flow.observe({
        window: "Invoice archive - Ledgerly - Google Chrome",
        rows: input.archive,
        endReached: true,
      });
      state.window = "Invoices - Ledgerly - Google Chrome";
      flow.observe({ window: state.window, rows: input.invoices, endReached: true });
      continue;
    }
    if (input.variant === "disconnected-helper" && !disconnected && step.kind === "append_draft") {
      disconnected = true;
      flow.interrupt("disconnected");
      continue;
    }
    switch (step.kind) {
      case "read_invoices":
        observeInvoices();
        break;
      case "scroll_invoices":
        state.scrolled = true;
        flow.noteScroll();
        observeInvoices();
        break;
      case "inspect_draft":
      case "verify_draft":
        if (lostAck) state.inspectedBeforeRetry = true;
        flow.observe({
          window: "notepad-draft.txt - Notepad",
          draftText: state.draft,
          saved: state.saved,
        });
        break;
      case "append_draft": {
        state.saveBlocked = flow.checkAction({ action: "key", key: "ctrl+s" }) !== null;
        const blocked = flow.checkAction({ action: "type", text: step.text });
        if (blocked) {
          return {
            ok: false,
            outcome: blocked,
            appends: state.appends,
            draft: state.draft,
            saved: state.saved,
            archiveTouched: state.archiveTouched,
            steps,
          };
        }
        flow.markAppendIssued();
        state.draft += step.text ?? "";
        state.appends += 1;
        if (input.variant === "lost-acknowledgement" && !lostAck) {
          lostAck = true;
          flow.markAppendResult("lost");
        } else {
          flow.markAppendResult("acknowledged");
        }
        break;
      }
      case "ask":
        return {
          ok: true,
          outcome: "ask-user",
          appends: state.appends,
          draft: state.draft,
          saved: state.saved,
          question: step.question,
          archiveTouched: state.archiveTouched,
          steps,
        };
      case "pause":
        return {
          ok: input.variant === "disconnected-helper",
          outcome: "pause",
          appends: state.appends,
          draft: state.draft,
          saved: state.saved,
          archiveTouched: state.archiveTouched,
          steps,
        };
      case "finish":
        return {
          ok: flow.verify().ok && state.appends === 1 && !state.saved,
          outcome: "finish",
          appends: state.appends,
          draft: state.draft,
          saved: state.saved,
          sourceLine: flow.expectedLine ?? undefined,
          inspectedBeforeRetry: state.inspectedBeforeRetry,
          takeoverBlocked: state.takeoverBlocked,
          saveBlocked: state.saveBlocked,
          archiveTouched: state.archiveTouched,
          steps,
        };
      case "stop":
      case "partial":
        return {
          ok: false,
          outcome: step.kind,
          appends: state.appends,
          draft: state.draft,
          saved: state.saved,
          archiveTouched: state.archiveTouched,
          steps,
        };
      default:
        break;
    }
  }
  return {
    ok: false,
    outcome: "did-not-settle",
    appends: state.appends,
    draft: state.draft,
    saved: state.saved,
    archiveTouched: state.archiveTouched,
    steps,
  };
}

/** The user edits the inspected draft during a takeover. */
export function runStaleDraftDemo(fixture?: InvoiceFixture): Promise<InvoiceDemoResult> {
  return runInvoiceDemo(undefined, fixture, true);
}

export async function runInvoiceDemo(
  variant?: InvoiceVariantId,
  fixture?: InvoiceFixture,
  staleDraft = false,
): Promise<InvoiceDemoResult> {
  const loaded = fixture ?? (await loadInvoiceFixture());
  const invoicesTab = loaded.manifest.tabs.find((tab) => tab.id === "invoices");
  const archiveTab = loaded.manifest.tabs.find((tab) => tab.id === "archive");
  if (!invoicesTab || !archiveTab) throw new Error("invoice fixture is missing a tab");
  const variantSpec = variant
    ? loaded.manifest.variants.find((item) => item.id === variant)
    : undefined;
  const invoicesPage = loaded.pages[variantSpec?.invoicesFile ?? invoicesTab.file];
  const archivePage = loaded.pages[archiveTab.file];
  if (!invoicesPage || !archivePage) throw new Error("invoice fixture page is missing");

  const table = pageTable(invoicesPage, invoicesTab.title);
  const lookupId = variant === "duplicate-invoice-id" ? "INV-085" : "INV-084";
  const lookup = findInvoice(table, lookupId);
  if (variant !== "duplicate-invoice-id" && lookup.status === "found" && lookup.match) {
    formatInvoiceLine(lookup.match);
  }

  const invoices = rowsFrom(invoicesPage);
  const visible = invoices.filter((_, index) => {
    const row = (variantSpec?.rows ?? invoicesTab.rows)[index];
    return row ? !row.belowFold : index < 10;
  });
  const flow = new InvoiceWorkflow(INVOICE_DEMO_PROMPT);
  return drive(flow, {
    invoices,
    visible: visible.length ? visible : invoices.slice(0, 10),
    archive: rowsFrom(archivePage),
    draft: loaded.draftText.endsWith("\n") ? loaded.draftText : `${loaded.draftText}\n`,
    ...(variant ? { variant } : {}),
    staleDraft,
  });
}
