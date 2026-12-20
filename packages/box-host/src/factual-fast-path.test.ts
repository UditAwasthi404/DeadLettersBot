import { describe, expect, test } from "bun:test";
import {
  isFactualLookup,
  lookupConfigError,
  lookupMissed,
  sameToolSignature,
} from "./factual-fast-path.ts";

describe("factual lookup", () => {
  test("treats a score question as search-first", () => {
    expect(isFactualLookup("what is the score of ind vs sl today")).toBe(true);
    expect(isFactualLookup("what's the weather in Delhi")).toBe(true);
  });

  test("leaves computer tasks and file creation on the normal path", () => {
    expect(isFactualLookup("open wikipedia and find the score")).toBe(false);
    expect(isFactualLookup("make me a pdf of the score")).toBe(false);
    expect(isFactualLookup("x".repeat(281))).toBe(false);
  });

  test("notices an empty or failed search", () => {
    expect(lookupMissed("SearchWeb", { results: [] }, false)).toBe(true);
    expect(lookupMissed("SearchWeb", { error: "BRAVE_API_KEY not set" }, false)).toBe(true);
    expect(
      lookupMissed(
        "SearchWeb",
        { results: [{ title: "Score", url: "https://example.com" }] },
        false,
      ),
    ).toBe(false);
    expect(lookupMissed("FetchURL", { text: "India 142/3" }, false)).toBe(false);
    expect(lookupMissed("Computer", { error: "nope" }, true)).toBe(false);
    expect(lookupConfigError({ error: "BRAVE_API_KEY not set" })).toBe(true);
    expect(lookupConfigError({ results: [] })).toBe(false);
  });

  test("flags only the same action repeated back to back", () => {
    const first = sameToolSignature("Computer", { action: "click", ref: "e1" }, "");
    expect(first.repeated).toBe(false);
    const again = sameToolSignature("Computer", { action: "click", ref: "e1" }, first.signature);
    expect(again.repeated).toBe(true);
    const changed = sameToolSignature("Computer", { action: "click", ref: "e2" }, first.signature);
    expect(changed.repeated).toBe(false);

    const wait1 = sameToolSignature("HostComputer", { action: "wait", ms: 5000 }, "");
    const wait2 = sameToolSignature("HostComputer", { action: "wait", ms: 5000 }, wait1.signature);
    expect(wait2.repeated).toBe(false);

    const hostClick1 = sameToolSignature(
      "HostComputer",
      { action: "click", mark: 12, element: "Start Recording" },
      "",
    );
    const hostClick2 = sameToolSignature(
      "HostComputer",
      { action: "click", mark: 12, element: "Start Recording" },
      hostClick1.signature,
    );
    expect(hostClick2.repeated).toBe(true);
  });
});
