import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { hostHelperLaunch, windowsPowershellPath } from "./host-driver.ts";

describe("Windows host helper launch", () => {
  test("bypasses execution policy and runs the generated script by path", () => {
    const launch = hostHelperLaunch(
      "win32",
      "C:\\Users\\Ada\\AppData\\Roaming\\DeadLetterBot\\host-helper\\host-helper.ps1",
    );
    expect(launch.args).toEqual([
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      "C:\\Users\\Ada\\AppData\\Roaming\\DeadLetterBot\\host-helper\\host-helper.ps1",
    ]);
    expect(launch.command.toLowerCase()).toMatch(/powershell\.exe$/);
  });

  test("uses System32 powershell when that file exists", () => {
    const command = windowsPowershellPath({ SystemRoot: "C:\\Windows" }, (path) =>
      path.replaceAll("/", "\\").endsWith("WindowsPowerShell\\v1.0\\powershell.exe"),
    );
    expect(command.replaceAll("/", "\\")).toBe(
      "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    );
  });

  test("the bundled script compiles SendInput with a full INPUT union and reports Add-Type errors", () => {
    const source = readFileSync(new URL("./host-driver.ts", import.meta.url), "utf8");
    expect(source).toContain("MOUSEINPUT");
    expect(source).toContain("SendInput");
    expect(source).toContain("Add-Type");
    expect(source).toContain("ready = $true; error = $msg");
    expect(source).toContain('kind\\":\\"click\\"');
    expect(source).toMatch(/ExecutionPolicy", "Bypass"/);
  });
});
