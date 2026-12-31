import { describe, expect, test } from "bun:test";
import { parseObservation } from "../../shared/src/types/decision-api.ts";
import type { ScreenArea } from "./host-marks.ts";
import {
  type HostReadBlock,
  type HostReading,
  type HostReadingInput,
  type HostTextCell,
  type HostTextSource,
  continueHostReading,
  hostReadingNeedsOcr,
  mergeHostReading,
  reconcileHostReading,
} from "./host-reading.ts";

function cell(
  source: HostTextSource,
  text: string,
  left: number,
  top: number,
  extra: Partial<HostTextCell> = {},
): HostTextCell {
  return { text, source, left, top, w: Math.max(8, text.length * 8), h: 16, ...extra };
}
const dom = (t: string, x: number, y: number, e?: Partial<HostTextCell>) => cell("dom", t, x, y, e);
const uia = (t: string, x: number, y: number, e?: Partial<HostTextCell>) => cell("uia", t, x, y, e);
const ocr = (t: string, x: number, y: number, e?: Partial<HostTextCell>) => cell("ocr", t, x, y, e);
const done = (cells: HostTextCell[]) => ({ cells, status: "complete" as const });
const texts = (r: HostReading) => r.blocks.map((b) => b.text);
const viewport: ScreenArea = { left: 0, top: 100, w: 1200, h: 700 };

function observationOf(r: HostReading) {
  return parseObservation({
    version: 2,
    observationId: "o1",
    runId: "r1",
    surface: "host",
    machine: { kind: "machine", id: "m1" },
    display: { id: "1", scaleFactor: 1 },
    window: null,
    document: null,
    captureId: "c1",
    capturedAt: 1,
    geometry: {
      bounds: { x: 0, y: 0, width: 1200, height: 800 },
      captureWidth: 1200,
      captureHeight: 800,
      scaleX: 1,
      scaleY: 1,
    },
    focusedControl: null,
    redactedBlocks: r.blocks.map((b) => ({
      id: b.id,
      text: b.text,
      source: b.source,
      bounds: { x: b.bounds.left, y: b.bounds.top, width: b.bounds.w, height: b.bounds.h },
      readingOrder: b.readingOrder,
      relation: b.relation,
      ...(b.uncertainty !== undefined ? { uncertainty: b.uncertainty } : {}),
    })),
    coverage: {
      status: r.coverage,
      ...(r.detail ? { detail: r.detail } : {}),
      ...(r.continuation ? { continuation: r.continuation } : {}),
    },
    sensitivity: { level: "none", reasons: [], maskVersion: "1" },
  });
}

function allPages(r: HostReading, limit?: number): string[] {
  const pages = [r.text];
  let token = r.continuation;
  while (token) {
    const page = continueHostReading(r.blocks, token, limit);
    if (!page) throw new Error("continuation rejected");
    pages.push(page.text);
    token = page.token;
    if (pages.length > 500) throw new Error("continuation did not end");
  }
  return pages;
}

describe("mergeHostReading", () => {
  test("orders blocks by row and column and keeps the real source", () => {
    const r = mergeHostReading({
      uia: done([uia("Total", 10, 200, { role: "Text" }), uia("Name", 10, 150, { role: "Text" })]),
      ocr: done([ocr("$12.00", 200, 202), ocr("Ada", 200, 151)]),
    });
    expect(texts(r)).toEqual(["Name", "Ada", "Total", "$12.00"]);
    expect(r.blocks.map((b) => [b.row, b.column, b.readingOrder])).toEqual([
      [0, 0, 0],
      [0, 1, 1],
      [1, 0, 2],
      [1, 1, 3],
    ]);
    expect(r.blocks.map((b) => b.source)).toEqual(["uia", "ocr", "uia", "ocr"]);
    expect(r.text).toBe("Name | Ada\nTotal | $12.00");
    expect(r.coverage).toBe("visible");
    expect(new Set(r.blocks.map((b) => b.id)).size).toBe(4);
  });

  test("a tall control and a short OCR line on the same row stay together", () => {
    const r = mergeHostReading({
      uia: done([uia("Apply", 10, 100, { role: "Button", w: 100, h: 40 })]),
      ocr: done([ocr("Ready", 200, 114, { h: 12 }), ocr("Next line", 10, 150, { h: 12 })]),
    });
    expect(r.text).toBe("Apply | Ready\nNext line");
  });

  test("DOM wins inside the viewport and UIA keeps the browser chrome", () => {
    const r = mergeHostReading({
      dom: { ...done([dom("Quarterly report", 20, 120)]), viewport },
      uia: done([
        uia("Address bar", 100, 40, { role: "Edit" }),
        uia("Quarterly report", 18, 118, { role: "Text", h: 20 }),
      ]),
      ocr: done([ocr("Quarter1y report", 21, 122, { h: 12 })]),
    });
    expect(texts(r)).toEqual(["Address bar", "Quarterly report"]);
    expect(r.blocks.map((b) => b.source)).toEqual(["uia", "dom"]);
  });

  test("OCR fills canvases and gaps", () => {
    const canvas = { left: 400, top: 200, w: 400, h: 300 };
    const r = mergeHostReading({
      dom: { ...done([dom("Sales", 20, 120)]), viewport, uncovered: [canvas] },
      ocr: done([ocr("Q3 revenue", 450, 250), ocr("Footnote", 20, 600)]),
    });
    expect(texts(r)).toEqual(["Sales", "Q3 revenue", "Footnote"]);
    expect(r.coverage).toBe("visible");
  });

  test("an OCR line that runs past a native label keeps its extra text", () => {
    const r = mergeHostReading({
      uia: done([uia("Total", 10, 100, { role: "Text" })]),
      ocr: done([ocr("Total $40.00 due", 10, 101, { h: 14 })]),
    });
    expect(texts(r)).toEqual(["Total $40.00 due"]);
    expect(r.blocks[0]?.source).toBe("ocr");
    const icon = mergeHostReading({
      uia: done([uia("Search", 10, 100, { role: "Button", w: 120, h: 30 })]),
      ocr: done([ocr("Q Search", 20, 108, { h: 14 })]),
    });
    expect(texts(icon)).toEqual(["Search"]);
  });

  test("a named container does not swallow the OCR text inside it", () => {
    const r = mergeHostReading({
      uia: done([uia("Text editor", 0, 50, { role: "Document", w: 1000, h: 600 })]),
      ocr: done([ocr("Dear team,", 20, 80), ocr("Invoice 0042 is due.", 20, 110)]),
    });
    expect(texts(r)).toContain("Dear team,");
    expect(texts(r)).toContain("Invoice 0042 is due.");
    expect(r.conflicts).toEqual([]);
  });

  test("drops every cell touching a mask", () => {
    const r = mergeHostReading({
      uia: done([
        uia("hunter2", 100, 100, { role: "Edit" }),
        uia("User", 10, 200, { role: "Text" }),
      ]),
      ocr: done([ocr("xx hunter2 yy", 60, 102, { w: 200 }), ocr("edge", 150, 118)]),
      masks: [{ left: 100, top: 100, w: 100, h: 20 }],
    });
    expect(texts(r)).toEqual(["User"]);
    expect(JSON.stringify(r)).not.toContain("hunter2");
  });

  test("another reading of a masked cell is dropped too", () => {
    const r = mergeHostReading({
      dom: {
        ...done([dom("Recovery", 10, 120), dom("s3cr3t", 300, 200, { w: 120, h: 18 })]),
        viewport,
      },
      ocr: done([ocr("s3cr3t", 302, 202, { h: 12 })]),
      masks: [{ left: 418, top: 216, w: 100, h: 40 }],
    });
    expect(texts(r)).toEqual(["Recovery"]);
  });

  test("an invalid mask withholds all text", () => {
    const r = mergeHostReading({
      ocr: done([ocr("secret", 10, 10)]),
      masks: [{ left: Number.NaN, top: 0, w: 10, h: 10 }],
    });
    expect(r.blocks).toEqual([]);
    expect(r.text).toBe("");
    expect(r.coverage).toBe("partially_read");
  });

  test("dedupes overlapping same text but keeps repeated labels elsewhere", () => {
    const r = mergeHostReading({
      uia: done([
        uia("Edit", 10, 10, { role: "Button" }),
        uia("Edit", 11, 10, { role: "Text" }),
        uia("Edit", 10, 50, { role: "Button" }),
        uia("Edit", 100, 50, { role: "Button" }),
      ]),
      ocr: done([ocr("Edit", 12, 11, { h: 14 }), ocr("Edit", 12, 51, { h: 14 })]),
    });
    expect(r.text).toBe("Edit\nEdit | Edit");
  });

  test("differently segmented readings of the same text agree", () => {
    const r = mergeHostReading({
      dom: {
        ...done([
          dom("Total", 10, 120),
          dom("$40.00", 60, 120),
          dom("The quick brown fox jumps over the lazy dog", 10, 200, { w: 180, h: 40 }),
        ]),
        viewport,
      },
      ocr: done([
        ocr("Total $40.00", 10, 121, { w: 98, h: 14 }),
        ocr("The quick brown fox", 10, 202, { h: 14 }),
        ocr("jumps over the lazy dog", 10, 222, { h: 14 }),
      ]),
    });
    expect(texts(r)).toEqual(["Total", "$40.00", "The quick brown fox jumps over the lazy dog"]);
    expect(r.conflicts).toEqual([]);
    expect(r.coverage).toBe("visible");
  });

  test("a row container yields to the cells inside it", () => {
    const r = mergeHostReading({
      uia: done([
        uia("INV-1 Acme 20.00", 0, 100, { role: "DataItem", w: 600, h: 24 }),
        uia("INV-1", 10, 104, { role: "Text" }),
        uia("Acme", 200, 104, { role: "Text" }),
        uia("20.00", 400, 104, { role: "Text" }),
      ]),
    });
    expect(r.text).toBe("INV-1 | Acme | 20.00");
  });

  test("preserves content exactly", () => {
    const values = [
      "-$1,234.50",
      "(₹1,200.00)",
      "−3.05%",
      "007",
      "0",
      "-",
      "R&D",
      "AT&T; #1!",
      "क्‍ष हिन्दी",
      "می‌خواهم",
      "東京 🗼",
      "O0Il1|",
      "x".repeat(300),
    ];
    const r = mergeHostReading({ ocr: done(values.map((v, i) => ocr(v, 10, 10 + i * 30))) });
    expect(texts(r)).toEqual(values);
  });

  test("splits a multi-line native value into rows", () => {
    const r = mergeHostReading({
      uia: done([uia("one\r\ntwo\nthree", 10, 10, { role: "Edit", w: 400, h: 90 })]),
    });
    expect(texts(r)).toEqual(["one", "two", "three"]);
    expect(r.blocks.map((b) => b.row)).toEqual([0, 1, 2]);
  });

  test("an empty table cell does not shift later columns", () => {
    const row = (y: number, cells: Array<[string, number]>, role = "cell") =>
      cells.map(([t, x]) => dom(t, x, y, { role }));
    const r = mergeHostReading({
      dom: {
        ...done([
          ...row(
            120,
            [
              ["Item", 20],
              ["Note", 220],
              ["Qty", 420],
            ],
            "columnheader",
          ),
          ...row(150, [
            ["Pen", 20],
            ["blue", 220],
            ["4", 420],
          ]),
          ...row(180, [
            ["Ink", 20],
            ["9", 420],
          ]),
        ]),
        viewport,
      },
    });
    const nine = r.blocks.find((b) => b.text === "9");
    expect(nine).toMatchObject({ row: 2, column: 2, relation: "cell:2:2" });
  });

  test("relations and ids satisfy the decision API", () => {
    const r = mergeHostReading({
      dom: {
        ...done([
          dom("Heading with spaces", 10, 110, { role: "heading", h: 30 }),
          dom("Body", 10, 160),
          dom("A", 10, 200),
          dom("B", 100, 200),
          dom("Go", 10, 240, { role: "button" }),
        ]),
        viewport,
      },
    });
    expect(r.blocks[0]?.relation).toBe("heading");
    for (const b of r.blocks) expect(b.relation).toMatch(/^[a-z0-9:._-]{1,40}$/);
    expect(observationOf(r).ok).toBe(true);
  });
});

describe("conflicts", () => {
  const amount = (): HostReadingInput => ({
    uia: done([uia("$1,250.00", 100, 100, { role: "Text" })]),
    ocr: done([ocr("$1,280.00", 101, 101, { h: 14 })]),
  });

  test("classifies amount, identifier and target conflicts", () => {
    const r = mergeHostReading({
      uia: done([
        uia("$1,250.00", 10, 10, { role: "Text" }),
        uia("INV-0042", 10, 50, { role: "Text" }),
        uia("Approve", 10, 90, { role: "Button" }),
        uia("-15", 10, 130, { role: "Text" }),
      ]),
      ocr: done([
        ocr("$1,280.00", 10, 10),
        ocr("INV-0O42", 10, 50),
        ocr("Reject", 10, 90),
        ocr("15", 10, 130),
      ]),
    });
    expect(r.conflicts.map((c) => c.kind)).toEqual(["amount", "identifier", "target", "amount"]);
    expect(r.conflicts[0]?.primary.text).toBe("$1,250.00");
    expect(r.conflicts[0]?.other.text).toBe("$1,280.00");
    expect(texts(r)).toEqual(["$1,250.00", "INV-0042", "Approve", "-15"]);
    for (const b of r.blocks) expect(b.uncertainty).toBeGreaterThan(0);
    expect(r.coverage).toBe("partially_read");
    expect(r.detail).toContain("conflict");
  });

  test("finds a single changed digit inside a merged OCR line", () => {
    const r = mergeHostReading({
      dom: { ...done([dom("Balance", 10, 120), dom("310.25", 80, 120)]), viewport },
      ocr: done([ocr("Balance 310.26", 10, 121, { w: 118, h: 14 })]),
    });
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]?.kind).toBe("amount");
    expect(r.conflicts[0]?.primary.text).toBe("310.25");
  });

  test("finds a changed digit in one line of a wrapped paragraph", () => {
    const r = mergeHostReading({
      dom: {
        ...done([
          dom("Please pay the outstanding balance of 410.00 today", 10, 120, { w: 220, h: 40 }),
        ]),
        viewport,
      },
      ocr: done([
        ocr("Please pay the outstanding", 10, 122, { h: 14 }),
        ocr("balance of 470.00 today", 10, 142, { h: 14 }),
      ]),
    });
    expect(r.conflicts.map((c) => c.kind)).toEqual(["amount"]);
    expect(r.blocks).toHaveLength(1);
  });

  test("ordinary prose noise keeps the trusted text without a conflict", () => {
    const r = mergeHostReading({
      uia: done([uia("Welcome back", 10, 10, { role: "Text" })]),
      ocr: done([ocr("Welcorne back", 10, 10)]),
    });
    expect(texts(r)).toEqual(["Welcome back"]);
    expect(r.conflicts).toEqual([]);
  });

  test("a confirming reread settles the conflict and reads only that region", async () => {
    const areas: ScreenArea[] = [];
    const r = await reconcileHostReading(amount(), async (area) => {
      areas.push(area);
      return [ocr("$1,250.00", area.left, area.top)];
    });
    expect(areas).toHaveLength(1);
    expect(areas[0]?.w).toBeLessThan(120);
    expect(areas[0]?.h).toBeLessThan(40);
    expect(r.conflicts).toEqual([]);
    expect(texts(r)).toEqual(["$1,250.00"]);
    expect(r.blocks[0]?.uncertainty).toBeUndefined();
    expect(r.coverage).toBe("visible");
  });

  test("a reread that confirms the other side independently adopts it", async () => {
    const r = await reconcileHostReading(amount(), async () => [
      uia("$1,280.00", 100, 100, { role: "Text" }),
    ]);
    expect(r.conflicts).toEqual([]);
    expect(texts(r)).toEqual(["$1,280.00"]);
    expect(r.blocks[0]?.source).toBe("ocr");
    expect(r.settled?.[0]?.chosen).toBe("other");
    expect(r.coverage).toBe("visible");
  });

  test("the dissenting source repeating itself does not overturn intact text", async () => {
    const web: HostReadingInput = {
      dom: { ...done([dom("$1,250.00", 100, 100)]), viewport },
      ocr: done([ocr("$1,280.00", 101, 101, { h: 14 })]),
    };
    for (const input of [amount(), web]) {
      const r = await reconcileHostReading(input, async () => [ocr("$1,280.00", 101, 101)]);
      expect(texts(r)).toEqual(["$1,250.00"]);
      expect(r.blocks[0]?.uncertainty).toBeGreaterThan(0);
      expect(r.conflicts).toHaveLength(1);
      expect(r.coverage).toBe("partially_read");
    }
    const trusted = await reconcileHostReading(
      { ...amount(), acceptRepeatedReread: true },
      async () => [ocr("$1,280.00", 101, 101)],
    );
    expect(texts(trusted)).toEqual(["$1,280.00"]);
    expect(trusted.conflicts).toEqual([]);
  });

  test("an inconclusive, failed or empty reread keeps the trusted value with doubt", async () => {
    const attempts: Array<() => Promise<HostTextCell[] | null>> = [
      async () => null,
      async () => [],
      async () => [ocr("$9.99", 100, 100)],
      async () => [ocr("$1,250.00", 100, 100), uia("$1,280.00", 100, 100)],
      async () => [ocr("$1,280.00", 900, 700)],
      async () => {
        throw new Error("ocr down");
      },
    ];
    for (const attempt of attempts) {
      const r = await reconcileHostReading(amount(), attempt);
      expect(texts(r)).toEqual(["$1,250.00"]);
      expect(r.blocks[0]?.uncertainty).toBeGreaterThan(0);
      expect(r.conflicts).toHaveLength(1);
      expect(r.coverage).toBe("partially_read");
    }
  });

  test("rereads are bounded", async () => {
    const input: HostReadingInput = {
      uia: done([0, 1, 2, 3, 4].map((i) => uia(`$${i}0.00`, 10, 10 + i * 40, { role: "Text" }))),
      ocr: done([0, 1, 2, 3, 4].map((i) => ocr(`$${i}1.00`, 10, 10 + i * 40))),
    };
    let calls = 0;
    const reread = async () => {
      calls += 1;
      return null;
    };
    expect((await reconcileHostReading(input, reread)).conflicts).toHaveLength(5);
    expect(calls).toBe(2);
    calls = 0;
    await reconcileHostReading(input, reread, 0);
    expect(calls).toBe(0);
    await reconcileHostReading(input, reread, 1000);
    expect(calls).toBeLessThanOrEqual(5);
  });

  test("a reread cannot bring back masked text", async () => {
    const input = { ...amount(), masks: [{ left: 175, top: 100, w: 50, h: 16 }] };
    const r = await reconcileHostReading(input, async () => [
      ocr("$1,280.00", 100, 100, { w: 100 }),
    ]);
    expect(texts(r)).toEqual(["$1,250.00"]);
  });
});

describe("coverage", () => {
  const body = [0, 1, 2, 3].map((i) =>
    uia(`Line ${i} of the meeting notes`, 10, 10 + i * 24, { role: "Text" }),
  );

  test("complete native content is visible without OCR", () => {
    expect(mergeHostReading({ uia: done(body) }).coverage).toBe("visible");
    expect(
      mergeHostReading({ uia: done(body), ocr: { cells: [], status: "unavailable" } }).coverage,
    ).toBe("visible");
    expect(
      mergeHostReading({ uia: done(body), dom: { cells: [], status: "skipped" } }).coverage,
    ).toBe("visible");
  });

  test("incomplete sources, clipping and missing OCR are partial", () => {
    const cases: HostReadingInput[] = [
      {},
      { uia: { cells: body, status: "truncated" } },
      { uia: done(body), ocr: { cells: [], status: "truncated" } },
      { uia: done([...body, uia("cut off", 10, 300, { role: "Text", clipped: true })]) },
      { uia: done([uia("OK", 10, 10, { role: "Button" })]) },
      {
        uia: done([uia("OK", 10, 10, { role: "Button" })]),
        ocr: { cells: [], status: "timeout" },
      },
      { ocr: { cells: [], status: "failed" } },
      {
        dom: {
          ...done([dom("Chart", 10, 120)]),
          viewport,
          uncovered: [{ left: 0, top: 200, w: 300, h: 300 }],
        },
      },
    ];
    for (const input of cases) {
      const r = mergeHostReading(input);
      expect(r.coverage).toBe("partially_read");
      expect(r.detail).toBeTruthy();
    }
  });

  test("cells from a failed source are ignored", () => {
    const r = mergeHostReading({
      uia: { cells: [uia("stale", 10, 10)], status: "failed" },
      ocr: done([ocr("fresh", 10, 10)]),
    });
    expect(texts(r)).toEqual(["fresh"]);
  });

  test("a genuinely empty complete read is visible", () => {
    const r = mergeHostReading({
      uia: { cells: [], status: "empty" },
      ocr: { cells: [], status: "empty" },
    });
    expect(r).toMatchObject({ blocks: [], text: "", coverage: "visible" });
  });

  test("a clipped cell is marked", () => {
    const r = mergeHostReading({ ocr: done([ocr("partial li", 10, 10, { clipped: true })]) });
    expect(r.blocks[0]?.clipped).toBe(true);
    expect(r.detail).toContain("clipped");
  });
});

describe("hostReadingNeedsOcr", () => {
  test("buttons alone need OCR", () => {
    const buttons = ["File", "Edit", "View", "Help", "Save", "Open"].map((t, i) =>
      uia(t, i * 60, 10, { role: "Button" }),
    );
    expect(hostReadingNeedsOcr({ uia: done(buttons) })).toBe(true);
    expect(
      hostReadingNeedsOcr({
        uia: done([...buttons, uia("Text editor", 0, 40, { role: "Document", w: 900, h: 600 })]),
      }),
    ).toBe(true);
    expect(hostReadingNeedsOcr({})).toBe(true);
  });

  test("credible native content does not", () => {
    const lines = [0, 1, 2, 3, 4].map((i) =>
      uia(`Paragraph ${i} of the report body`, 10, 10 + i * 24, { role: "Text" }),
    );
    expect(hostReadingNeedsOcr({ uia: done(lines) })).toBe(false);
    expect(hostReadingNeedsOcr({ uia: { cells: lines, status: "truncated" } })).toBe(true);
    expect(hostReadingNeedsOcr({ dom: { ...done([dom("Hello", 10, 120)]), viewport } })).toBe(
      false,
    );
  });

  test("lines of an editor and a list of links are content; one search box is not", () => {
    const editor = ["Shopping", "milk", "eggs", "bread"].map((t, i) =>
      uia(t, 10, 60 + i * 20, { role: "Edit" }),
    );
    expect(hostReadingNeedsOcr({ uia: done(editor) })).toBe(false);
    const links = ["Release notes", "Install guide", "Changelog"].map((t, i) =>
      uia(t, 10, 60 + i * 30, { role: "Hyperlink" }),
    );
    expect(hostReadingNeedsOcr({ uia: done(links) })).toBe(false);
    expect(
      hostReadingNeedsOcr({
        uia: done([uia("invoices", 10, 10, { role: "Edit", w: 300, h: 28 })]),
      }),
    ).toBe(true);
  });

  test("uncovered DOM regions need OCR", () => {
    expect(
      hostReadingNeedsOcr({
        dom: {
          ...done([dom("Hello", 10, 120)]),
          viewport,
          uncovered: [{ left: 0, top: 200, w: 400, h: 300 }],
        },
      }),
    ).toBe(true);
  });
});

describe("paging", () => {
  const long = Array.from({ length: 150 }, (_, i) =>
    ocr(`Row ${String(i).padStart(3, "0")} carries some filler text here`, 10, i * 20),
  );

  test("text is the first page and continuation reads the rest", () => {
    const r = mergeHostReading({ ocr: done(long) });
    expect(r.text.length).toBeLessThanOrEqual(3600);
    expect(r.text.length).toBeGreaterThan(3000);
    expect(r.continuation).toMatch(/^[a-z0-9:._-]{1,64}$/);
    expect(r.coverage).toBe("partially_read");
    expect(observationOf(r).ok).toBe(true);
    expect(allPages(r).join("\n").split("\n")).toEqual(long.map((c) => c.text));
  });

  test("a custom limit carries into later pages", () => {
    const r = mergeHostReading({ ocr: done(long.slice(0, 20)), limit: 200 });
    const pages = allPages(r);
    expect(pages.length).toBeGreaterThan(2);
    for (const p of pages) expect(p.length).toBeLessThanOrEqual(200);
    expect(pages.join("\n").split("\n")).toHaveLength(20);
  });

  test("a block longer than a page resumes inside itself", () => {
    const text = Array.from({ length: 100 }, (_, i) => `w${i}`).join(" ");
    const r = mergeHostReading({ ocr: done([ocr(text, 0, 0)]), limit: 50 });
    expect(allPages(r).join(" ")).toBe(text);
  });

  test("paging never splits a surrogate pair", () => {
    const text = "🗼".repeat(20);
    const r = mergeHostReading({ ocr: done([ocr(text, 0, 0)]), limit: 7 });
    const pages = allPages(r);
    for (const p of pages) expect(p).toMatch(/^(🗼)+$/u);
    expect(pages.join("")).toBe(text);
  });

  test("rejects malformed and foreign tokens", () => {
    const r = mergeHostReading({ ocr: done(long) });
    const other: HostReadBlock[] = mergeHostReading({ ocr: done(long.slice(1)) }).blocks;
    expect(continueHostReading(other, r.continuation ?? "")).toBeNull();
    for (const bad of ["", "nope", "12", `${r.continuation}!`, "hr1.zzzz.zz.zz.zz"]) {
      expect(continueHostReading(r.blocks, bad)).toBeNull();
    }
  });
});
