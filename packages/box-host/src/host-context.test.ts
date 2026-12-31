import { describe, expect, test } from "bun:test";
import { compactHostContext } from "./host-context.ts";

describe("compact host context", () => {
  test("keeps controls that match the task and records what was omitted", () => {
    const packed = compactHostContext({
      task: "Click Save in Notepad",
      effects: ["Opened Notepad"],
      controls: [
        { id: 1, name: "Save" },
        { id: 2, name: "Font" },
        { id: 3, name: "Zoom" },
      ],
    });
    expect(packed.fallback).toBe("relevant");
    expect(packed.controls.map((item) => item.name)).toEqual(["Save"]);
    expect(packed.omitted).toBe(2);
    expect(packed.effects).toEqual(["Opened Notepad"]);
  });

  test("falls back to the full listing when nothing matches", () => {
    const packed = compactHostContext({
      task: "Continue",
      effects: [],
      controls: [{ id: 1, name: "Save" }],
    });
    expect(packed.fallback).toBe("full");
    expect(packed.controls).toHaveLength(1);
  });
});
