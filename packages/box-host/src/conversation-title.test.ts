import { describe, expect, test } from "bun:test";

/** Mirrors gateway autoTitleFromPrompt — keep in sync with gateway.ts. */
function autoTitleFromPrompt(prompt: string): string {
  const trimmed = prompt.trim().replace(/\s+/g, " ");
  if (!trimmed) return "New chat";
  return trimmed.length <= 40 ? trimmed : `${trimmed.slice(0, 37).trimEnd()}…`;
}

describe("conversation auto title", () => {
  test("truncates long prompts around 40 chars", () => {
    expect(autoTitleFromPrompt("short")).toBe("short");
    expect(
      autoTitleFromPrompt(
        "Find me the best NestJS internship listings this week on Internshala",
      ).length,
    ).toBeLessThanOrEqual(40);
    expect(autoTitleFromPrompt("   ")).toBe("New chat");
  });
});
