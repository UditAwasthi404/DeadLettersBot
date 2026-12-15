import { describe, expect, test } from "bun:test";
import {
  attachmentRejectReason,
  classifyPaste,
  composeOutgoingPrompt,
  composerBoxHeight,
  pastedTextLabel,
} from "./composer-paste.ts";

describe("classifyPaste", () => {
  test("turns a 5k character prompt into a text chip", () => {
    const text = "a".repeat(5_000);
    expect(classifyPaste({ shiftKey: false, plainText: text, fileCount: 0 })).toBe("text-chip");
    expect(pastedTextLabel(text)).toBe("Pasted text · 1 line");
  });

  test("turns 41 lines into a text chip and lets shift keep them inline", () => {
    const text = Array.from({ length: 41 }, () => "line").join("\n");
    expect(classifyPaste({ shiftKey: false, plainText: text, fileCount: 0 })).toBe("text-chip");
    expect(pastedTextLabel(text)).toBe("Pasted text · 41 lines");
    expect(classifyPaste({ shiftKey: true, plainText: text, fileCount: 0 })).toBe("inline");
  });

  test("treats clipboard files and a lone URL as chips", () => {
    expect(classifyPaste({ shiftKey: false, plainText: "", fileCount: 3 })).toBe("files");
    expect(
      classifyPaste({ shiftKey: false, plainText: "https://example.com/score", fileCount: 0 }),
    ).toBe("link");
    expect(classifyPaste({ shiftKey: false, plainText: "hello", fileCount: 0 })).toBe("inline");
  });
});

describe("attachment limits", () => {
  test("explains size limits in plain language", () => {
    expect(attachmentRejectReason("shot.png", 11 * 1024 * 1024, 0)).toMatch(/over 10 MB/);
    expect(attachmentRejectReason("notes.txt", 100, 25 * 1024 * 1024)).toMatch(/over 25 MB/);
    expect(attachmentRejectReason("ok.txt", 100, 0)).toBeNull();
  });
});

describe("composer sizing and send text", () => {
  test("caps the box at 40% of the viewport", () => {
    expect(composerBoxHeight(4_000, 1_000)).toBe(400);
    expect(composerBoxHeight(80, 1_000)).toBe(80);
  });

  test("sends pasted text that never sat in the input", () => {
    const pasted = "a".repeat(5_000);
    expect(composeOutgoingPrompt("", [{ kind: "text", text: pasted }])).toBe(pasted);
    expect(composeOutgoingPrompt("hi", [{ kind: "link", text: "https://example.com" }])).toBe(
      "hi\n\nhttps://example.com",
    );
  });
});
