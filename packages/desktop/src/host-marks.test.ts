import { describe, expect, test } from "bun:test";
import { HOST_MARK_LIMIT, cleanMarkLabel, findMark, mergeMarks, paintMarks } from "./host-marks.ts";

describe("screen marks", () => {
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
});
