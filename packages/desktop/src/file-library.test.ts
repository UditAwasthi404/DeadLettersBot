import { describe, expect, test } from "bun:test";
import {
  type FileLibraryItem,
  classifyFileKind,
  filterLibraryItems,
  groupLibraryItems,
  mergeLibraryItems,
  relativeFileDate,
  windowLibraryRange,
} from "./file-library.ts";

function item(
  partial: Partial<FileLibraryItem> & Pick<FileLibraryItem, "id" | "name">,
): FileLibraryItem {
  return {
    path: `/${partial.name}`,
    mimeType: "text/plain",
    sizeBytes: 12,
    createdAt: "2026-12-28T10:00:00.000Z",
    updatedAt: "2026-12-28T10:00:00.000Z",
    source: "upload",
    ...partial,
  };
}

describe("file library helpers", () => {
  test("classifies images, docs, code, and archives", () => {
    expect(classifyFileKind("image/png", "shot.png")).toBe("image");
    expect(classifyFileKind("text/markdown", "notes.md")).toBe("doc");
    expect(classifyFileKind("text/plain", "app.ts")).toBe("code");
    expect(classifyFileKind("application/zip", "bundle.zip")).toBe("archive");
  });

  test("filters by query and type pills", () => {
    const files = [
      item({ id: "1", name: "shot.png", mimeType: "image/png" }),
      item({ id: "2", name: "notes.md", mimeType: "text/markdown" }),
      item({ id: "3", name: "app.ts", mimeType: "text/plain" }),
      item({ id: "4", name: "bundle.zip", mimeType: "application/zip" }),
    ];
    expect(filterLibraryItems(files, "shot", "all").map((file) => file.id)).toEqual(["1"]);
    expect(filterLibraryItems(files, "", "images")).toHaveLength(1);
    expect(filterLibraryItems(files, "", "docs")).toHaveLength(1);
    expect(filterLibraryItems(files, "", "code")).toHaveLength(1);
    expect(filterLibraryItems(files, "", "archives")).toHaveLength(1);
  });

  test("groups by folder or source and formats relative dates", () => {
    const grouped = groupLibraryItems([
      item({ id: "1", name: "a.txt", folder: "Inbox" }),
      item({ id: "2", name: "b.txt", source: "agent" }),
    ]);
    expect(grouped.map((group) => group.label)).toEqual(["Inbox", "Agent files"]);
    expect(
      relativeFileDate("2026-12-28T11:59:30.000Z", Date.parse("2026-12-28T12:00:00.000Z")),
    ).toBe("Just now");
  });

  test("merges unique files and windows a large library", () => {
    const merged = mergeLibraryItems(
      [item({ id: "1", name: "a.txt", attachmentId: "1" })],
      [item({ id: "1", name: "a.txt", attachmentId: "1" }), item({ id: "2", name: "b.txt" })],
    );
    expect(merged).toHaveLength(2);
    const range = windowLibraryRange(220, 640, 320, 64, 4);
    expect(range.end - range.start).toBeLessThan(40);
    expect(range.paddingTop).toBeGreaterThan(0);
  });
});
