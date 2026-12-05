import { describe, expect, test } from "bun:test";
import {
  looksLikeSubmitName,
  normalizeValue,
  valuesMatch,
} from "./interaction-harness.ts";

describe("interaction-harness normalizeValue", () => {
  test("dates and times", () => {
    expect(normalizeValue("date", "15/12/2026")).toBe("2026-12-15");
    expect(normalizeValue("date", "2026-12-15")).toBe("2026-12-15");
    expect(normalizeValue("time", "6:30PM")).toBe("18:30");
    expect(normalizeValue("time", "18:30")).toBe("18:30");
  });

  test("checkbox yes/no and numbers with units", () => {
    expect(normalizeValue("checkbox", "yes")).toBe("true");
    expect(normalizeValue("toggle", "no")).toBe("false");
    expect(normalizeValue("number", "19 years")).toBe("19");
    expect(normalizeValue("slider", "4/10")).toBe("4");
  });

  test("fuzzy option match", () => {
    expect(
      normalizeValue("select", "intermediate", ["Beginner", "Intermediate", "Expert"]),
    ).toBe("Intermediate");
  });

  test("valuesMatch for groups", () => {
    expect(valuesMatch("checkbox-group", "Cursor, Git, Docker", "docker, cursor, git")).toBe(true);
    expect(valuesMatch("checkbox", "true", "yes")).toBe(true);
    expect(looksLikeSubmitName("Submit response")).toBe(true);
    expect(looksLikeSubmitName("Next")).toBe(false);
  });
});
