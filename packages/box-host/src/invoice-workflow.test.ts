import { describe, expect, test } from "bun:test";
import {
  type InvoiceRow,
  type InvoiceStep,
  InvoiceWorkflow,
  invoiceObservationFromHost,
  isInvoiceDraftTask,
  parseInvoiceRows,
} from "./invoice-workflow.ts";

const prompt =
  "On this PC, find INV-084 in the open invoices tab. Add its balance and due date to my open Notepad draft. Leave it unsaved.";
const original =
  "Weekly follow-ups\n- Call the printer about the spring catalog.\n- Confirm the studio booking for Friday.\n";
const invoices = "Invoices - Ledgerly - Google Chrome";
const notepad = "notepad-draft.txt - Notepad";

const top: InvoiceRow[] = [
  { id: "INV-084", balance: "$48", due: "4 May" },
  { id: "INV-070", balance: "$120", due: "1 April" },
];
const bottom: InvoiceRow[] = [
  { id: "INV-085", balance: "$7", due: "9 May" },
  { id: "INV-086", balance: "$55", due: "11 May" },
];

function desktop(below: InvoiceRow[] = bottom) {
  const state = { draft: original, scrolled: false, appends: 0, saved: false };
  const run = (
    flow: InvoiceWorkflow,
    hooks: { before?: (step: InvoiceStep) => boolean; loseAck?: boolean } = {},
  ): InvoiceStep => {
    for (let i = 0; i < 30; i += 1) {
      const step = flow.nextStep();
      if (hooks.before?.(step)) continue;
      switch (step.kind) {
        case "read_invoices":
          flow.observe({ window: invoices, rows: state.scrolled ? below : top });
          break;
        case "scroll_invoices":
          state.scrolled = true;
          flow.noteScroll();
          flow.observe({ window: invoices, rows: below });
          break;
        case "inspect_draft":
        case "verify_draft":
          flow.observe({ window: notepad, draftText: state.draft, saved: state.saved });
          break;
        case "append_draft":
          expect(flow.checkAction({ action: "type", text: step.text })).toBeNull();
          flow.markAppendIssued();
          state.draft += step.text ?? "";
          state.appends += 1;
          flow.markAppendResult(hooks.loseAck ? "lost" : "acknowledged");
          break;
        default:
          return step;
      }
    }
    throw new Error("workflow did not settle");
  };
  return { state, run };
}

function correctedRun(below?: InvoiceRow[], loseAck = false) {
  const flow = new InvoiceWorkflow(prompt);
  const desk = desktop(below);
  let corrected = false;
  const steps: string[] = [];
  const end = desk.run(flow, {
    loseAck,
    before: (step) => {
      steps.push(step.kind);
      if (!corrected && flow.expectedLine?.startsWith("INV-084")) {
        corrected = true;
        flow.correct("Actually, use INV-085.");
        return true;
      }
      return false;
    },
  });
  return { flow, desk, end, steps };
}

describe("invoice workflow", () => {
  test("recognizes the invoice draft task", () => {
    expect(isInvoiceDraftTask(prompt)).toBe(true);
    expect(isInvoiceDraftTask("What is INV-084?")).toBe(false);
  });

  test("a correction creates a new revision and drops the queued draft", () => {
    const flow = new InvoiceWorkflow(prompt);
    flow.observe({ window: invoices, rows: top });
    expect(flow.pending.pending[0]?.args.text).toBe("INV-084 · $48 due 4 May");
    flow.correct("Actually, use INV-085.");
    expect(flow.revision).toBe(2);
    expect(flow.target).toBe("INV-085");
    expect(flow.pending.pending).toHaveLength(0);
    expect(flow.pending.dropped[0]?.target).toBe("INV-084");
    expect(flow.checkAction({ action: "type", text: "INV-084 · $48 due 4 May" })).toContain(
      "INV-084",
    );
    expect(flow.checkAction({ action: "screenshot" }, 1)).toContain("latest correction");
  });

  test("appends the corrected line once and verifies the draft", () => {
    const { flow, desk, end } = correctedRun();
    expect(end.kind).toBe("finish");
    expect(desk.state.draft).toBe(`${original}INV-085 · $7 due 9 May`);
    expect(desk.state.draft).not.toContain("INV-084");
    expect(desk.state.appends).toBe(1);
    expect(flow.verify()).toEqual({ ok: true, missing: [] });
  });

  test("asks which duplicate invoice ID is meant and appends nothing", () => {
    const { flow, desk, end } = correctedRun([
      { id: "INV-085", balance: "$3", due: "9 April" },
      { id: "INV-085", balance: "$7", due: "9 May" },
    ]);
    expect(end.kind).toBe("ask");
    expect(end.question).toBe("Which INV-085 do you mean, April or May?");
    expect(desk.state.appends).toBe(0);
    expect(flow.checkAction({ action: "type", text: "INV-085 · $7 due 9 May" })).toContain(
      "Which INV-085",
    );
    flow.correct("May");
    expect(flow.expectedLine).toBe("INV-085 · $7 due 9 May");
  });

  test("inspects the destination after a lost acknowledgement", () => {
    const { desk, end, steps } = correctedRun(bottom, true);
    const appendAt = steps.indexOf("append_draft");
    expect(steps[appendAt + 1]).toBe("inspect_draft");
    expect(steps.filter((kind) => kind === "append_draft")).toHaveLength(1);
    expect(desk.state.appends).toBe(1);
    expect(end.kind).toBe("finish");
  });

  test("refuses a retry while the append outcome is unknown", () => {
    const flow = new InvoiceWorkflow(prompt);
    flow.observe({ window: invoices, rows: top });
    flow.observe({ window: notepad, draftText: original });
    const append = { action: "type", text: "INV-084 · $48 due 4 May" };
    flow.recordHostResult(append, { ok: false, timedOut: true, error: "did not respond" });
    expect(flow.nextStep().kind).toBe("inspect_draft");
    expect(flow.checkAction(append)).toContain("Inspect the destination");
    flow.recordHostResult(
      { action: "screenshot" },
      { ok: true, frontWindow: notepad, screenText: original },
    );
    expect(flow.checkAction(append)).toContain("already appended");
  });

  test("stays paused and appends nothing when the helper disconnects", () => {
    const flow = new InvoiceWorkflow(prompt);
    const desk = desktop();
    let disconnected = false;
    const end = desk.run(flow, {
      before: (step) => {
        if (!disconnected && step.kind === "append_draft") {
          disconnected = true;
          flow.interrupt("disconnected");
          return true;
        }
        return false;
      },
    });
    expect(end.kind).toBe("pause");
    expect(end.reason).toBe("disconnected");
    expect(desk.state.appends).toBe(0);
    expect(flow.checkAction({ action: "type", text: "INV-084 · $48 due 4 May" })).toContain(
      "disconnected",
    );
    flow.resume();
    expect(flow.nextStep().kind).toBe("inspect_draft");
  });

  test("ignores rows from a different tab", () => {
    const flow = new InvoiceWorkflow(prompt);
    flow.observe({ window: invoices, rows: top });
    flow.correct("Actually, use INV-085.");
    flow.observe({
      window: "Invoice archive - Ledgerly - Google Chrome",
      rows: [{ id: "INV-085", balance: "$107", due: "1 March" }],
    });
    expect(flow.expectedLine).toBeNull();
    expect(flow.nextStep().reason).toBe("wrong_window");
  });

  test("reports missing results and refuses saving", () => {
    const flow = new InvoiceWorkflow(prompt);
    expect(flow.verify().missing).toContain("invoice row read");
    expect(flow.checkAction({ action: "key", key: "ctrl+s" })).toContain("unsaved");
    flow.observe({ window: invoices, rows: top });
    flow.observe({ window: notepad, draftText: original });
    flow.markAppendIssued();
    flow.markAppendResult("acknowledged");
    flow.observe({ window: notepad, draftText: "INV-084 · $48 due 4 May", saved: true });
    expect(flow.verify().missing).toEqual([
      "draft suffix present once",
      "original draft text preserved",
      "draft left unsaved",
    ]);
  });

  const line84 = "INV-084 · $48 due 4 May";
  const append84 = { action: "type", text: line84 };
  const ready = () => {
    const flow = new InvoiceWorkflow(prompt);
    flow.observe({ window: invoices, rows: top });
    flow.observe({ window: notepad, draftText: original });
    return flow;
  };

  test("a draft edited before the append is not written to without consent", () => {
    const flow = ready();
    flow.interrupt("takeover");
    flow.resume();
    const edited = "Rewritten notes\n";
    flow.observe({ window: `*${notepad}`, draftText: edited });
    expect(flow.nextStep()).toMatchObject({ kind: "ask", reason: "draft_changed" });
    expect(flow.checkAction(append84)).toContain("changed");
    flow.correct("Yes, continue.");
    expect(flow.checkAction(append84)).toContain("Inspect the draft");
    flow.observe({ window: notepad, draftText: edited });
    expect(flow.checkAction(append84)).toBeNull();
    flow.markAppendIssued();
    flow.markAppendResult("acknowledged");
    flow.observe({ window: `*${notepad}`, draftText: edited + line84 });
    expect(flow.verify()).toEqual({ ok: true, missing: [] });
  });

  test("another Notepad document cannot receive the line", () => {
    const flow = ready();
    flow.observe({ window: "other.txt - Notepad", draftText: original });
    expect(flow.checkAction(append84)).toContain("notepad-draft.txt");
    expect(flow.nextStep()).toMatchObject({ kind: "inspect_draft", reason: "wrong_draft" });
    flow.observe({ window: notepad, draftText: original });
    expect(flow.checkAction(append84)).toBeNull();
  });

  test("a line already in the draft and an invalidated draft refuse the append", () => {
    const flow = ready();
    flow.invalidateDraft();
    expect(flow.checkAction(append84)).toContain("Inspect the draft");
    const again = new InvoiceWorkflow(prompt);
    again.observe({ window: invoices, rows: top });
    again.observe({ window: notepad, draftText: original + line84 });
    expect(again.checkAction(append84)).toContain("already");
  });

  test("screen text and exact field text are not mistaken for an edit", () => {
    const flow = new InvoiceWorkflow(prompt);
    flow.observe({ window: invoices, rows: top });
    const look = { action: "screenshot" };
    flow.recordHostResult(look, { ok: true, frontWindow: notepad, screenText: `File Edit ${original}` });
    flow.recordHostResult(look, { ok: true, frontWindow: notepad, draftText: original });
    expect(flow.checkAction(append84)).toBeNull();
    flow.recordHostResult(look, { ok: true, frontWindow: notepad, screenText: `File Edit ${original}` });
    expect(flow.nextStep().kind).toBe("inspect_draft");
    flow.recordHostResult(look, { ok: true, frontWindow: notepad, draftText: original });
    flow.recordHostResult(append84, { ok: true, frontWindow: notepad, draftText: original + line84 });
    expect(flow.verify().ok).toBe(true);
  });

  test("reads rows from host screen text", () => {
    const text =
      "Invoice Customer Balance Due date\nINV-084 Cobalt Harbor $48 4 May\nINV-085 Linden Works $7 9 May View";
    expect(parseInvoiceRows(text).map((row) => row.balance)).toEqual(["$48", "$7"]);
    const seen = invoiceObservationFromHost({ ok: true, frontWindow: invoices, screenText: text });
    expect(seen?.rows?.[1]).toMatchObject({ id: "INV-085", balance: "$7", due: "9 May" });
  });
});
