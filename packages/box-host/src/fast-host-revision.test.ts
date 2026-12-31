import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("fast host revision propagation", () => {
  test("the runner updates revision and permission before releasing a queued step", () => {
    const source = readFileSync(join(import.meta.dir, "runner.ts"), "utf8");
    expect(source).toContain("fastHost.noteRevision(taskRevision)");
    expect(source).toContain("fastHost.notePermission(hostAvailable)");
    expect(source.indexOf("fastHost.noteRevision(taskRevision)")).toBeLessThan(
      source.indexOf("fastHost.shortcut()"),
    );
  });
});
