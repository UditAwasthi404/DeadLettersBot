import { describe, expect, test } from "bun:test";
import {
  HOST_MARK_LIMIT,
  type HostMarkBox,
  SCREEN_TEXT_LIMIT,
  cleanMarkLabel,
  findMark,
  mergeMarks,
  paintMarks,
  placeScreenCells,
  readScreenBlocks,
  readScreenText,
  readScreenTextPage,
  screenBlockRows,
  screenFingerprint,
  withoutOverlayText,
} from "./host-marks.ts";

function cell(name: string, left: number, top: number, h = 12): HostMarkBox {
  return { name, source: "ocr", left, top, w: Math.max(4, name.length * 7), h };
}

describe("screen marks", () => {
  test("reads screen text row by row and leaves out the taskbar", () => {
    const text = readScreenText([
      { name: "23 June 1912", source: "ocr", left: 200, top: 101, w: 80, h: 12 },
      { name: "Born", source: "ocr", left: 100, top: 100, w: 40, h: 12 },
      { name: "Alan Turing", source: "ocr", left: 100, top: 50, w: 80, h: 12 },
      { name: "Search", source: "uia", scope: "taskbar", left: 0, top: 700, w: 40, h: 20 },
      { name: "12:00", source: "ocr", left: 1200, top: 704, w: 40, h: 12 },
    ]);
    expect(text).toBe("Alan Turing\nBorn | 23 June 1912");
  });

  test("keeps one-digit cells, punctuation and decimal points", () => {
    const boxes = [
      cell("Qty", 100, 100),
      cell("0", 200, 100),
      cell("7", 300, 100),
      cell(":", 400, 100),
      cell(".", 500, 109, 3),
      cell("   ", 600, 100),
    ];
    expect(readScreenText(boxes)).toBe("Qty | 0 | 7 | : | .");
    expect(readScreenBlocks(boxes).map((block) => block.text)).toEqual(["Qty", "0", "7", ":", "."]);
  });

  test("keeps identical values in distinct rows", () => {
    const boxes = [
      cell("Rent", 100, 100),
      cell("120.00", 300, 100),
      cell("Power", 100, 130),
      cell("120.00", 300, 130),
      cell("120.00", 300, 160),
      cell("120.00", 300, 190),
    ];
    expect(readScreenText(boxes)).toBe("Rent | 120.00\nPower | 120.00\n120.00\n120.00");
    const repeated = readScreenBlocks(boxes).filter((block) => block.text === "120.00");
    expect(repeated.map((block) => block.row)).toEqual([0, 1, 2, 3]);
  });

  test("keeps currency symbols and negative amounts", () => {
    const boxes = [
      cell("Total", 100, 100),
      cell("$", 200, 100),
      cell("-42.50", 250, 100),
      cell("-", 350, 108, 2),
      cell("€9.99", 400, 100),
      cell("(₹1,200.00)", 100, 130),
      cell("−3", 300, 130),
    ];
    expect(readScreenText(boxes)).toBe("Total | $ | -42.50 | - | €9.99\n(₹1,200.00) | −3");
  });

  test("describes screen blocks with source, bounds, order, headings and uncertainty", () => {
    const blocks = readScreenBlocks([
      cell("Invoice", 100, 40, 24),
      cell("Number", 100, 100),
      cell("1042", 250, 100),
      cell("Status", 100, 130),
      { name: "Paid", source: "uia", role: "Text", left: 100, top: 130, w: 42, h: 12 },
    ]);
    expect(blocks[0]).toMatchObject({
      text: "Invoice",
      source: "ocr",
      bounds: { left: 100, top: 40, w: 49, h: 24 },
      readingOrder: 0,
      row: 0,
      column: 0,
      isHeading: true,
    });
    expect(blocks[2]).toMatchObject({
      text: "1042",
      readingOrder: 2,
      row: 1,
      column: 1,
      heading: "Invoice",
    });
    expect(blocks[2]?.uncertainty).toBeUndefined();
    expect(blocks[3]?.uncertainty).toBeGreaterThan(0);
  });

  test("places screen cells under their headers", () => {
    const rows = screenBlockRows(
      readScreenBlocks([
        cell("Invoice", 100, 100),
        cell("Balance", 300, 100),
        cell("Due date", 500, 100),
        cell("INV-085", 100, 140),
        cell("$", 300, 140),
        cell("7", 314, 140),
        cell("9 May", 500, 140),
      ]),
    );
    expect(rows).toHaveLength(2);
    const placed = placeScreenCells(rows[0] ?? [], rows[1] ?? []);
    expect(placed.cells.map((cells) => cells.map((block) => block.text))).toEqual([
      ["INV-085"],
      ["$", "7"],
      ["9 May"],
    ]);
    const merged = readScreenBlocks([
      { name: "INV-085 $7 9 May", source: "ocr", left: 100, top: 180, w: 450, h: 12 },
    ]);
    expect(placeScreenCells(rows[0] ?? [], merged).unplaced).toHaveLength(1);
  });

  test("continues screen text after the cap without cutting a value", () => {
    const boxes = Array.from({ length: 200 }, (_, i) =>
      cell(`Invoice row ${String(i).padStart(3, "0")} amount`, 100, 10 + i * 20),
    );
    const first = readScreenTextPage(boxes);
    expect(first.truncated).toBe(true);
    expect(first.text.length).toBeLessThanOrEqual(SCREEN_TEXT_LIMIT);
    expect(first.text.endsWith("amount")).toBe(true);
    expect(first.continuation).not.toBeNull();

    const seen = [...first.text.split("\n")];
    let next = first.continuation;
    while (next) {
      const page = readScreenTextPage(boxes, SCREEN_TEXT_LIMIT, next);
      expect(page.text.length).toBeLessThanOrEqual(SCREEN_TEXT_LIMIT);
      seen.push(...page.text.split("\n"));
      next = page.continuation;
    }
    expect(seen).toEqual(boxes.map((box) => box.name));

    const text = readScreenText(boxes);
    expect(text.length).toBeLessThanOrEqual(SCREEN_TEXT_LIMIT);
    const lines = text.split("\n");
    const marker = lines.pop() ?? "";
    expect(marker).toContain("continuation");
    expect(lines.at(-1)?.endsWith("amount")).toBe(true);
    const at = Number(marker.match(/continuation (\d+)/)?.[1]);
    expect(at).toBe(lines.length);
    expect(
      readScreenTextPage(boxes, SCREEN_TEXT_LIMIT, at).text.startsWith(boxes[at]?.name ?? "?"),
    ).toBe(true);

    expect(readScreenTextPage([cell("Done", 0, 0)])).toEqual({
      text: "Done",
      truncated: false,
      continuation: null,
    });
  });

  test("splits a block longer than a page and resumes inside it", () => {
    const boxes = [cell("alpha beta gamma delta", 0, 0)];
    const first = readScreenTextPage(boxes, 12);
    expect(first.text).toBe("alpha beta");
    expect(first.continuation).toEqual({ block: 0, offset: 11 });
    expect(readScreenTextPage(boxes, 12, first.continuation)).toEqual({
      text: "gamma delta",
      truncated: false,
      continuation: null,
    });
  });

  test("merged mode orders every source and keeps the caller's key", () => {
    const boxes = [
      { name: "Save", source: "uia" as const, left: 10, top: 100, w: 80, h: 40, key: 0 },
      { name: "Saved", source: "ocr" as const, left: 200, top: 114, w: 40, h: 12, key: 1 },
      { name: "Below", source: "uia" as const, left: 10, top: 150, w: 80, h: 20, key: 2 },
    ];
    expect(readScreenBlocks(boxes).map((block) => block.text)).toEqual(["Saved"]);
    expect(readScreenBlocks(boxes)[0]).not.toHaveProperty("key");
    const blocks = readScreenBlocks(boxes, { merged: true });
    expect(blocks.map((block) => [block.text, block.row, block.column, block.key])).toEqual([
      ["Save", 0, 0, 0],
      ["Saved", 0, 1, 1],
      ["Below", 1, 0, 2],
    ]);
    expect(blocks[0]?.source).toBe("uia");
    expect(readScreenTextPage(boxes, 100, null, { merged: true }).text).toBe(
      "Save | Saved\nBelow",
    );
    expect(readScreenTextPage(blocks, 100, { block: 2 }, { blocks: true }).text).toBe("Below");
  });

  test("UI Automation wins over OCR and icons on the same control", () => {
    const marks = mergeMarks([
      { name: "Start Recording", source: "uia", left: 100, top: 40, w: 80, h: 24 },
      { name: "Start Recording", source: "ocr", left: 104, top: 44, w: 70, h: 16 },
      { name: "icon", source: "icon", left: 98, top: 38, w: 84, h: 28 },
      { name: "Search", source: "ocr", left: 300, top: 10, w: 60, h: 18 },
    ]);
    expect(marks.map((mark) => mark.name)).toEqual(["Start Recording", "Search"]);
    expect(marks[0]).toMatchObject({ id: 1, x: 140, y: 52, source: "uia" });
    expect(findMark(marks, 2)?.name).toBe("Search");
  });

  test("strips codicon glyphs and mnemonics, prioritizes inputs/buttons over list rows, and keeps buttons inside editors", () => {
    expect(cleanMarkLabel("\uE068 index.html")).toBe("index.html");
    expect(cleanMarkLabel("&File")).toBe("File");
    expect(cleanMarkLabel("Drag & Drop")).toBe("Drag & Drop");
    expect(cleanMarkLabel("\uEB17")).toBe("");
    expect(HOST_MARK_LIMIT).toBe(80);

    const marks = mergeMarks([
      { name: "Explorer item", source: "uia", role: "TreeItem", left: 10, top: 80, w: 120, h: 22 },
      { name: "Ask Kiro", source: "uia", role: "Document", left: 700, top: 100, w: 480, h: 500 },
      { name: "\uE068 Trust", source: "uia", role: "Button", left: 760, top: 540, w: 80, h: 28 },
      { name: "\uEB17", source: "uia", role: "Button", left: 40, top: 10, w: 24, h: 24 },
    ]);
    expect(marks.map((m) => m.name)).toEqual(["Trust", "Ask Kiro", "Explorer item"]);
  });

  test("keeps app content ahead of window chrome and the taskbar on a crowded screen", () => {
    const taskbar = Array.from({ length: 30 }, (_, i) => ({
      name: `App ${i} pinned`,
      source: "uia" as const,
      role: "Button",
      scope: "taskbar" as const,
      left: i * 40,
      top: 690,
      w: 30,
      h: 24,
    }));
    const content = Array.from({ length: 70 }, (_, i) => ({
      name: `Link ${i}`,
      source: "uia" as const,
      role: "Hyperlink",
      left: (i % 10) * 120,
      top: 100 + Math.floor(i / 10) * 40,
      w: 100,
      h: 20,
    }));
    const marks = mergeMarks([
      { name: "Minimize", source: "uia", role: "Button", left: 1200, top: 0, w: 30, h: 20 },
      ...taskbar,
      ...content,
      { name: "Search Wikipedia", source: "uia", role: "Edit", left: 400, top: 50, w: 300, h: 24 },
      { name: "Welcome", source: "ocr", left: 10, top: 500, w: 100, h: 20 },
    ]);
    const names = marks.map((mark) => mark.name);
    expect(marks).toHaveLength(HOST_MARK_LIMIT);
    expect(names).toContain("Search Wikipedia");
    expect(names).toContain("Welcome");
    expect(names).toContain("Link 69");
    expect(names).toContain("Minimize");
    expect(names.indexOf("Welcome")).toBeLessThan(names.indexOf("Minimize"));
    expect(names.indexOf("Minimize")).toBeLessThan(names.indexOf("App 0 pinned"));
  });

  test("keeps a visible tab title when page links fill the mark budget", () => {
    const content = Array.from({ length: 90 }, (_, i) => ({
      name: `Link ${i}`,
      source: "uia" as const,
      role: "Hyperlink",
      left: (i % 10) * 120,
      top: 120 + Math.floor(i / 10) * 36,
      w: 100,
      h: 20,
    }));
    const marks = mergeMarks([
      ...content,
      {
        name: "API keys I Google Al Studio",
        source: "ocr",
        left: 420,
        top: 8,
        w: 180,
        h: 18,
      },
    ]);
    expect(marks).toHaveLength(HOST_MARK_LIMIT);
    expect(marks.map((mark) => mark.name)).toContain("API keys I Google Al Studio");
  });

  test("drops a control whose center is outside the screenshot", () => {
    const marks = mergeMarks(
      [
        { name: "Home", source: "uia", left: 20, top: 20, w: 40, h: 20 },
        { name: "Posts", source: "uia", left: 200, top: 1560, w: 80, h: 24 },
        { name: "Search", source: "ocr", left: 300, top: 10, w: 60, h: 18 },
      ],
      HOST_MARK_LIMIT,
      { width: 1280, height: 720 },
    );
    expect(marks.map((mark) => mark.name)).toEqual(["Home", "Search"]);
    expect(marks.every((mark) => mark.y < 720)).toBe(true);
  });

  test("painting a mark changes the badge pixels", () => {
    const width = 40;
    const height = 30;
    const bgra = Buffer.alloc(width * height * 4, 0);
    paintMarks(bgra, width, height, [
      { id: 7, name: "icon", source: "icon", left: 8, top: 16, w: 12, h: 10, x: 14, y: 21 },
    ]);
    const badge = (2 * width + 8) * 4;
    expect(bgra[badge + 1]).toBeGreaterThan(100);
  });

  test("the fingerprint notices new content and ignores the overlay", () => {
    const width = 256;
    const height = 144;
    const page = new Uint8Array(width * height * 4).fill(255);
    const next = page.slice();
    for (let y = 40; y < 48; y += 1) next.fill(0, (y * width + 20) * 4, (y * width + 60) * 4);
    expect(screenFingerprint(page, width, height)).toBe(
      screenFingerprint(page.slice(), width, height),
    );
    expect(screenFingerprint(next, width, height)).not.toBe(screenFingerprint(page, width, height));
    const overlay = [{ left: 0, top: 30, w: 80, h: 30 }];
    expect(screenFingerprint(next, width, height, overlay)).toBe(
      screenFingerprint(page, width, height, overlay),
    );
    const neighbor = Buffer.from(next);
    neighbor[(41 * width + 81) * 4] = 0;
    const original = Buffer.from(neighbor);
    expect(screenFingerprint(neighbor, width, height, overlay)).not.toBe(
      screenFingerprint(page, width, height, overlay),
    );
    expect(neighbor.equals(original)).toBe(true);
    const boxes = [
      { name: "Stop", source: "ocr" as const, left: 20, top: 40, w: 20, h: 8 },
      { name: "Docs", source: "uia" as const, left: 20, top: 40, w: 20, h: 8 },
    ];
    expect(withoutOverlayText(boxes, overlay).map((box) => box.name)).toEqual(["Docs"]);
  });
});
