import { beforeAll, describe, expect, test } from "bun:test";
import { type InvoiceFixture, loadInvoiceFixture } from "../../../bench/fixtures/invoice/loader.ts";
import { readHostInvoices } from "./host-browser-cdp.ts";
import { type HostMarkBox, readScreenBlocks } from "./host-marks.ts";
import {
  REDACTED,
  type RawTable,
  chooseInvoice,
  findInvoice,
  mergeTableReads,
  readInvoiceTable,
  resolveTableAction,
  rowCell,
  rowExcerpt,
  tableExcerpt,
  tableFromRaw,
  tableFromScreenBlocks,
} from "./invoice-read.ts";

let fixture: InvoiceFixture;
beforeAll(async () => {
  fixture = await loadInvoiceFixture();
});

function rawFrom(file: string): RawTable {
  const page = fixture.pages[file];
  if (!page) throw new Error(`Missing ${file}`);
  return {
    headers: page.headers.map((text) => ({ text })),
    rows: page.rows.map((row) => ({
      cells: [row.id, row.customer, row.balance, row.due, row.view ? "View" : ""].map((text) => ({
        text,
      })),
      actions: row.view ? [{ label: "View" }] : [],
    })),
  };
}

function ocrFrom(file: string, count = Number.POSITIVE_INFINITY): HostMarkBox[] {
  const page = fixture.pages[file];
  if (!page) throw new Error(`Missing ${file}`);
  const { layout } = fixture.manifest;
  const width = layout.tableWidth / page.headers.length;
  const boxes: HostMarkBox[] = [
    { name: "Invoices", source: "ocr", left: layout.tableLeft, top: 40, w: 120, h: 28 },
  ];
  const put = (name: string, column: number, top: number, dx = 0) =>
    boxes.push({
      name,
      source: "ocr",
      left: layout.tableLeft + column * width + 16 + dx,
      top,
      w: Math.max(6, name.length * 8),
      h: 14,
    });
  page.headers.forEach((header, c) => {
    put(header, c, layout.pageHeaderHeight + 16);
  });
  page.rows.slice(0, count).forEach((row, r) => {
    const top = layout.pageHeaderHeight + layout.tableHeaderHeight + r * layout.rowHeight + 20;
    put(row.id, 0, top);
    put(row.customer, 1, top);
    put("$", 2, top);
    put(row.amountText, 2, top, 14);
    put(row.due, 3, top);
    if (row.view) put("View", 4, top);
  });
  return boxes;
}

function raw(
  rows: Array<Array<string | number>>,
  headers = ["Invoice", "Balance", "Due date"],
): RawTable {
  return {
    headers: headers.map((text) => ({ text })),
    rows: rows.map((row) => ({ cells: row.map((text) => ({ text })) })),
  };
}

describe("invoice table reads", () => {
  test("preserves single digits, zero, signs, punctuation and currency", () => {
    const table = tableFromRaw(
      raw([
        ["INV-1", 0, "1 May"],
        ["INV-2", "7", "2 May"],
        ["INV-3", "-$1,200.50", "3 May"],
        ["INV-4", "(€9.99)", "4 May"],
      ]),
    );
    expect(table.rows.map((row) => rowCell(row, "balance")?.value)).toEqual([
      "0",
      "7",
      "-$1,200.50",
      "(€9.99)",
    ]);
    expect(findInvoice(table, "INV-1").match?.balance).toBe("0");
  });

  test("maps cells by header even when columns are reordered", () => {
    const table = tableFromRaw(
      raw([["9 May", "$7", "INV-085"]], ["Due date", "Balance", "Invoice"]),
    );
    expect(findInvoice(table, "inv-085").match).toMatchObject({ balance: "$7", due: "9 May" });
  });

  test("keeps identical values in distinct rows", () => {
    const table = tableFromRaw(rawFrom("invoice-archive.html"));
    expect(table.rows).toHaveLength(14);
    expect(table.rows.every((row) => rowCell(row, "due")?.value === "1 March")).toBe(true);
    const twins = tableFromRaw(
      raw([
        ["INV-9", "$5", "1 May"],
        ["INV-9", "$5", "1 May"],
      ]),
    );
    const lookup = findInvoice(twins, "INV-9");
    expect(lookup.status).toBe("ambiguous");
    expect(lookup.candidates.map((c) => c.rowRef)).toEqual(["row-0", "row-1"]);
  });

  test("lets the user choose between duplicate invoices", () => {
    const lookup = findInvoice(tableFromRaw(rawFrom("invoices-duplicate.html")), "INV-085");
    expect(lookup.message).toBe("Which INV-085 do you mean, April or May?");
    expect(chooseInvoice(lookup, "May")?.balance).toBe("$7");
    expect(chooseInvoice(lookup, "INV-085")).toBeNull();
    expect(lookup.candidates[0]?.context).toBe("$3 due 9 April");
  });

  test("redacts customer names in excerpts", () => {
    const table = tableFromRaw(rawFrom("invoices.html"));
    const row = table.rows[0];
    if (!row) throw new Error("no row");
    const excerpt = rowExcerpt(row, fixture.manifest.redactFields);
    expect(excerpt).toContain(`Customer: ${REDACTED}`);
    expect(excerpt).not.toContain("Cobalt Harbor");
    const page = tableExcerpt(table, { redactFields: fixture.manifest.redactFields, limit: 400 });
    expect(page.text).not.toContain("Cobalt Harbor");
    expect(page.continuation).not.toBeNull();
    const safe = readInvoiceTable({ cdp: table, redactFields: ["customer"] });
    expect(JSON.stringify(safe)).not.toContain("Linden Works");
  });

  test("reads a table from OCR blocks and joins split currency", () => {
    const table = tableFromScreenBlocks(readScreenBlocks(ocrFrom("invoices.html")));
    expect(table.rows).toHaveLength(14);
    expect(table.coverage.state).toBe("visible");
    expect(findInvoice(table, "INV-085").match).toMatchObject({ balance: "$7", due: "9 May" });
    expect(findInvoice(table, "INV-999").status).toBe("not-found");
    const whole = tableFromScreenBlocks(ocrFrom("invoices.html"), {
      startSeen: true,
      endReached: true,
    });
    expect(findInvoice(whole, "INV-999").status).toBe("absent");
  });

  test("falls back to OCR when CDP is off", async () => {
    const read = await readHostInvoices(
      "Invoices - Ledgerly - Google Chrome",
      { ocr: ocrFrom("invoices.html"), invoiceId: "INV-085" },
      { AGENTOS_HOST_BROWSER_CDP: "0" },
    );
    expect(read.ok).toBe(true);
    expect(read.table.source).toBe("ocr");
    expect(read.lookup?.match?.balance).toBe("$7");
    expect(JSON.stringify(read)).not.toContain("Linden Works");
  });

  test("reports uncertainty when CDP and OCR disagree", () => {
    const cdp = tableFromRaw(rawFrom("invoices.html"));
    const agreed = mergeTableReads(cdp, tableFromScreenBlocks(ocrFrom("invoices.html", 5)));
    expect(agreed.coverage.state).toBe("end-reached");
    expect(agreed.rows[0] && rowCell(agreed.rows[0], "balance")?.source).toBe("cdp+ocr");

    const boxes = ocrFrom("invoices.html", 5).map((box) =>
      box.name === "INV-084" ? { ...box, name: "INV-048" } : box,
    );
    const merged = mergeTableReads(cdp, tableFromScreenBlocks(boxes));
    expect(findInvoice(merged, "INV-084").status).toBe("uncertain");
    expect(findInvoice(merged, "INV-048").status).toBe("uncertain");
    expect(findInvoice(merged, "INV-999").status).toBe("not-found");
  });

  test("marks unreadable and blocked reads", () => {
    const none = tableFromScreenBlocks([]);
    expect(none.coverage.state).toBe("unreadable");
    expect(findInvoice(none, "INV-085").status).toBe("not-found");
    const paged = tableFromRaw({ ...rawFrom("invoices.html"), more: "The table has more pages." });
    expect(paged.coverage.state).toBe("partially-read");
  });

  test("does not resolve a View control across duplicate rows", () => {
    const table = tableFromRaw(rawFrom("invoices-duplicate.html"));
    expect(resolveTableAction(table, "View").status).toBe("ambiguous");
    expect(resolveTableAction(table, "View", "INV-085").status).toBe("ambiguous");
    expect(resolveTableAction(table, "View", "row-12").status).toBe("one");
  });
});
