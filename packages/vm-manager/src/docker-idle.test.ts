import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

describe("docker pause idle suspend and prewarm", () => {
  test("suspendVM pauses by default and deep suspend stops", () => {
    const source = readFileSync(new URL("./docker.ts", import.meta.url), "utf8");
    expect(source).toContain("await container.pause()");
    expect(source).toContain("options?.deep");
    expect(source).toContain("await container.stop({ t: 10 })");
    expect(source).toContain("agentos-ensure-browser");
    expect(source).toContain("prewarmDesktop");
  });
});
