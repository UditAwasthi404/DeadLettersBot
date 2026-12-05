import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { launchApp, listSandbox, resolveInSandbox, writeSandboxFile } from "./desktop-ops.ts";

describe("desktop sandbox", () => {
  test("writes and lists inside the root and refuses escape", () => {
    const root = mkdtempSync(join(tmpdir(), "kitty-desk-"));
    expect(resolveInSandbox(root, "../etc/passwd")).toBeNull();
    expect(writeSandboxFile(root, "notes/a.txt", "hello")).toBeTruthy();
    expect(listSandbox(root, "notes")).toEqual(["a.txt"]);
  });

  test("launches only allowlisted programs", async () => {
    expect((await launchApp("rm -rf /")).ok).toBe(false);
    expect((await launchApp("true")).ok).toBe(true);
  });
});
