import { describe, expect, test } from "bun:test";
import { homedir } from "node:os";
import { clipShellOutput, normalizeWindowsCommand, resolveShellCwd, runHostShell } from "./host-shell";

const windows = process.platform === "win32";

describe("host shell", () => {
  test("unwraps interactive PowerShell wrappers", () => {
    expect(normalizeWindowsCommand('powershell -NoExit -Command "python -m pip install -U yt-dlp"')).toBe(
      "python -m pip install -U yt-dlp",
    );
    expect(normalizeWindowsCommand("pwsh -NoProfile -NoExit -c 'Get-Date'")).toBe("Get-Date");
    expect(normalizeWindowsCommand("Get-ChildItem")).toBe("Get-ChildItem");
  });

  test("resolves working directories", () => {
    expect(resolveShellCwd(undefined)).toBe(homedir());
    expect(resolveShellCwd("~")).toBe(homedir());
    expect(resolveShellCwd("no-such-folder-dlb-123")).toBeNull();
  });

  test("clips long output keeping both ends", () => {
    const out = clipShellOutput(`start${"x".repeat(1000)}end`, 100);
    expect(out.startsWith("start")).toBe(true);
    expect(out.endsWith("end")).toBe(true);
    expect(clipShellOutput("10%\r50%\r100%\n", 100)).toBe("100%");
  });

  test("reports output and exit codes", async () => {
    const ok = await runHostShell(windows ? "Write-Output 'héllo'" : "echo 'héllo'", { timeoutMs: 20_000 });
    expect(ok.exitCode).toBe(0);
    expect(ok.output.trim()).toBe("héllo");
    const failed = await runHostShell(windows ? "cmd /c exit 3" : "sh -c 'exit 3'", { timeoutMs: 20_000 });
    expect(failed.exitCode).toBe(3);
    const missing = await runHostShell("dlb-no-such-tool --version", { timeoutMs: 20_000 });
    expect(missing.exitCode).not.toBe(0);
    expect(missing.output).toContain("dlb-no-such-tool");
  }, 60_000);

  test("keeps quotes and multi-line scripts intact", async () => {
    const command = windows
      ? `$v = @'\nprint("quoted 'x'")\n'@\n$v\nGet-Item .`
      : `v='print("quoted")'\necho "$v"`;
    const out = await runHostShell(command, { timeoutMs: 20_000 });
    expect(out.exitCode).toBe(0);
    expect(out.output).toContain('print("quoted');
  }, 30_000);

  test("stops the tree on timeout and on cancel", async () => {
    const sleeper = windows ? "Start-Sleep 30" : "sleep 30";
    const started = Date.now();
    const late = await runHostShell(sleeper, { timeoutMs: 1_500 });
    expect(late.timedOut).toBe(true);
    const at = Date.now();
    const stopped = await runHostShell(sleeper, { timeoutMs: 20_000, cancelled: () => Date.now() - at > 800 });
    expect(stopped.cancelled).toBe(true);
    expect(Date.now() - started).toBeLessThan(15_000);
  }, 30_000);
});
