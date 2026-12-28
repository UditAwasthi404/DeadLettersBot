import { describe, expect, test } from "bun:test";
import { dataTransferHasFiles, filesFromDataTransfer } from "./clipboard-files.ts";

describe("clipboard files", () => {
  test("collects unique files from a paste payload", () => {
    const shot = new File(["png"], "shot.png", { type: "image/png", lastModified: 1 });
    const data = {
      files: [shot],
      items: [{ kind: "file", getAsFile: () => shot }],
      types: ["Files"],
    } as unknown as DataTransfer;
    expect(filesFromDataTransfer(data)).toHaveLength(1);
    expect(dataTransferHasFiles(data)).toBe(true);
    expect(filesFromDataTransfer(null)).toEqual([]);
  });
});
