import { describe, expect, test } from "bun:test";
import {
  filterFilesByName,
  previewKind,
  safeDownloadName,
  textFromBase64,
  uniqueDownloadName,
} from "./artifact-files.ts";

const file = {
  name: "notes.md",
  path: "/home/agent/notes.md",
  sizeBytes: 12,
  mimeType: "text/markdown",
  attachmentId: "22222222-2222-2222-2222-222222222222",
};

describe("artifact files", () => {
  test("picks a preview from the mime type and extension", () => {
    expect(previewKind("application/pdf", "score.pdf")).toBe("pdf");
    expect(previewKind("image/png", "shot.png")).toBe("image");
    expect(previewKind("text/markdown", "notes.md")).toBe("text");
    expect(previewKind("text/html", "page.html")).toBe("html");
    expect(previewKind("application/zip", "bundle.zip")).toBe("binary");
  });

  test("keeps download names inside one folder", () => {
    expect(safeDownloadName("../secret/score.pdf")).toBe("score.pdf");
    expect(safeDownloadName("..")).toBe("download");
    expect(safeDownloadName("my report (1).pdf")).toBe("my report (1).pdf");
    expect(uniqueDownloadName("score.pdf", (candidate) => candidate === "score.pdf")).toBe(
      "score (2).pdf",
    );
  });

  test("filters the chat file list and decodes text", () => {
    expect(filterFilesByName([file], "NOTE")).toEqual([file]);
    expect(filterFilesByName([file], "pdf")).toEqual([]);
    expect(textFromBase64(btoa("India 142/3"))).toBe("India 142/3");
  });
});
