import { describe, expect, test } from "bun:test";
import { providerReadiness } from "./provider-readiness.ts";

describe("provider readiness", () => {
  test("a strict pin with no key stays on that provider", () => {
    const row = providerReadiness({
      providerId: "xai",
      model: "grok-4.7",
      keyPresent: false,
      vision: true,
      strict: true,
    });
    expect(row.ready).toBe(false);
    expect(row.providerId).toBe("xai");
    expect(row.model).toBe("grok-4.7");
    expect(row.reason).toBe("pinned provider key is missing");
    expect(JSON.stringify(row)).not.toMatch(/sk-|api[_-]?key|secret/i);
  });

  test("vision is required for a ready computer-control route", () => {
    expect(
      providerReadiness({
        providerId: "xai",
        model: "grok-4.7",
        keyPresent: true,
        vision: false,
        strict: true,
      }).reason,
    ).toBe("model has no vision");
  });
});
