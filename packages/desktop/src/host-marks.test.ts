import { describe, expect, test } from "bun:test";
import {
  HOST_MARK_LIMIT,
  cleanMarkLabel,
  findMark,
  mergeMarks,
  paintMarks,
  readScreenText,
  screenFingerprint,
  withoutOverlayText,
} from "./host-marks.ts";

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
    const boxes = [
      { name: "Stop", source: "ocr" as const, left: 20, top: 40, w: 20, h: 8 },
      { name: "Docs", source: "uia" as const, left: 20, top: 40, w: 20, h: 8 },
    ];
    expect(withoutOverlayText(boxes, overlay).map((box) => box.name)).toEqual(["Docs"]);
  });
});
