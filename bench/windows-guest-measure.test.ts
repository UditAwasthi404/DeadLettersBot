import { describe, expect, test } from "bun:test";
import { sampleVerified } from "./windows-guest-measure.ts";

describe("guest measurement checks", () => {
  test("accepts a typed token only when the independent read contains it", () => {
    expect(sampleVerified("local-action", "hello guest-1", "guest-1")).toBe(true);
    expect(sampleVerified("local-action", "hello", "guest-1")).toBe(false);
  });

  test("treats an empty read as a failed observation", () => {
    expect(sampleVerified("native-read", "", "")).toBe(false);
    expect(sampleVerified("visible-text", "notes", "")).toBe(true);
    expect(sampleVerified("unknown", "notes", "notes")).toBe(false);
  });
});
