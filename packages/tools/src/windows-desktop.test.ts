import { describe, expect, test } from "bun:test";
import { desktopObservation, parseWindowsUiDump } from "./windows-desktop.ts";

describe("windows desktop", () => {
  test("parses a UI Automation dump and prefers the tree", () => {
    const nodes = parseWindowsUiDump(
      "Save\tControlType.Button\tsave\n\nClose\tControlType.Button\t",
    );
    expect(nodes).toHaveLength(2);
    expect(nodes[0]?.name).toBe("Save");
    expect(
      desktopObservation(
        { platform: "win32", api: "UI Automation", available: true, reason: "ok" },
        nodes,
      ).modality,
    ).toBe("text");
    expect(
      desktopObservation(
        { platform: "linux", api: "AT-SPI", available: false, reason: "not windows" },
        [],
      ).modality,
    ).toBe("screenshot");
  });
});
