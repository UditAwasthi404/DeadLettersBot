import { describe, expect, test } from "bun:test";
import { formatCrashLine, redactCrashText } from "./crash-report.ts";

describe("crash reports", () => {
  test("redacts emails, tokens, and query secrets", () => {
    const raw =
      "failed for ada@example.com eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signatureok https://host/cb?token=abc123";
    const clean = redactCrashText(raw);
    expect(clean).not.toContain("ada@example.com");
    expect(clean).not.toContain("eyJhbGci");
    expect(clean).not.toContain("abc123");
    expect(clean).toContain("[email]");
    expect(clean).toContain("[secret]");
  });

  test("keeps a short local line", () => {
    const line = formatCrashLine({
      at: "2026-12-15T00:00:00.000Z",
      kind: "boundary",
      message: "render failed",
      stack: "Error: render failed",
    });
    expect(line.endsWith("\n")).toBe(true);
    expect(JSON.parse(line).kind).toBe("boundary");
    expect(line.length).toBeLessThan(2000);
  });
});