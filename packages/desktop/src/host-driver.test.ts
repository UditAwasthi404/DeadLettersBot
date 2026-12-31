import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { isHostDisconnectError } from "./host-computer.ts";
import {
  createHelperReplyRouter,
  createHostDriver,
  hostDisconnectError,
  hostHelperLaunch,
  toDocumentCells,
  toHostElements,
  toHostPointWindow,
  toScrollPanes,
  windowsPowershellPath,
} from "./host-driver.ts";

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

describe("host helper coverage and reconnect", () => {
  test("UIA updates strip password values before the screen or target cache sees them", () => {
    const field = { role: "Edit", x: 10, y: 10, w: 200, h: 20, value: "sensitive" };
    const items = toHostElements([
      { ...field, name: "PIN", isPassword: true },
      { ...field, name: "Enter password" },
      { ...field, name: "Search", value: "example" },
    ]);
    expect(items.map((item) => item.value)).toEqual([undefined, undefined, "example"]);
    expect(items.slice(0, 2).every((item) => item.isPassword)).toBe(true);
  });

  test("scroll panes and document cells keep one-digit values and drop passwords", () => {
    const panes = toScrollPanes([
      {
        id: "42.7",
        name: "Ledger",
        role: "DataGrid",
        x: -1800,
        y: 100,
        w: 900,
        h: 600,
        vPercent: 25,
        vView: 10,
        hPercent: -1,
      },
      { id: "", x: 0, y: 0, w: 100, h: 100 },
      { id: "flat", x: 0, y: 0, w: 0, h: 100 },
    ]);
    expect(panes).toHaveLength(1);
    expect(panes[0]).toMatchObject({
      id: "42.7",
      x: -1800,
      verticalPercent: 25,
      verticalViewSize: 10,
      horizontalPercent: null,
    });
    const cells = toDocumentCells([
      { text: "7", role: "DataItem", x: 10, y: 20, w: 20, h: 16, rowId: "r1" },
      { text: "hunter2", role: "Edit", x: 10, y: 40, w: 80, h: 16, isPassword: true },
      { text: "7", role: "DataItem", x: 10, y: 60, w: 20, h: 16 },
    ]);
    expect(cells.map((cell) => cell.text)).toEqual(["7", "7"]);
    expect(cells[0]?.rowId).toBe("r1");
    expect(
      toHostPointWindow({ pid: 3, title: "Notes", x: -1900, y: 0, w: 800, h: 600 })?.bounds,
    ).toEqual({ x: -1900, y: 0, w: 800, h: 600 });
  });

  test("the helper exposes pane scrolling, destination elements, and input release", () => {
    const source = readFileSync(new URL("./host-driver.ts", import.meta.url), "utf8");
    for (const op of ["panes", "scrollpane", "readpane", "elementsat", "releaseinput"]) {
      expect(source).toContain(`"${op}" {`);
    }
    expect(source).toContain("pattern.SetScrollPercent(ScrollPattern.NoScroll, next);");
    expect(source).toContain("if (e.Cached.IsPassword) continue;");
    expect(source).toContain("public static void ReleaseInput(bool force)");
    expect(source).toContain('elif op == "releaseinput":');
  });

  test("disconnect errors are marked and an idle driver releases nothing", async () => {
    expect(isHostDisconnectError(hostDisconnectError("gone"))).toBe(true);
    expect(isHostDisconnectError(new Error("other"))).toBe(false);
    const driver = createHostDriver("unused-host-helper");
    driver.holdOnDisconnect?.(true);
    expect(driver.connected?.()).toBe(false);
    await driver.releaseInput?.();
    driver.stop();
    expect(driver.connected?.()).toBe(false);
  });
});

describe("helper request correlation", () => {
  test("a late reply cannot satisfy the next request", async () => {
    const router = createHelperReplyRouter();
    const a = router.enqueue(1);
    router.timeout(1);
    await expect(a).rejects.toThrow(/timed out/);
    const b = router.enqueue(2);
    expect(router.deliver({ requestId: 1, ok: true, title: "late-a" }, 1, 1)).toBe("drop");
    expect(router.deliver({ event: "user", kind: "key" }, 1, 1)).toBe("user");
    expect(router.deliver({ requestId: 2, ok: true, title: "b" }, 1, 1)).toBe("reply");
    await expect(b).resolves.toMatchObject({ title: "b" });
    expect(router.deliver({ requestId: 2, ok: true, title: "dup" }, 1, 1)).toBe("drop");
  });

  test("ready and user events from a retired generation are ignored", () => {
    const router = createHelperReplyRouter();
    expect(router.deliver({ ready: true, ok: true }, 1, 2)).toBe("drop");
    expect(router.deliver({ event: "user", kind: "mouse" }, 1, 2)).toBe("drop");
    expect(router.deliver({ ready: true, ok: true }, 2, 2)).toBe("ready");
  });

  test("Windows and POSIX helpers echo requestId on success and error", () => {
    const source = readFileSync(new URL("./host-driver.ts", import.meta.url), "utf8");
    expect(source).toContain("requestId");
    expect(source).toContain("$msg.requestId");
    expect(source).toContain('msg.get("requestId")');
    expect(source).not.toContain("$net.Wait(-1)");
    expect(source).toContain("uiaStatus");
    expect(source).toContain("ocrStatus");
    expect(source).toContain("maskStatus");
    expect(source).toContain("ListMasks");
  });

  test("a retired helper generation cannot satisfy the next generation", async () => {
    const first = createHelperReplyRouter();
    const pending = first.enqueue(1);
    first.failAll(new Error("host helper timed out"));
    await expect(pending).rejects.toThrow(/timed out/);
    const second = createHelperReplyRouter();
    const next = second.enqueue(1);
    expect(first.deliver({ requestId: 1, ok: true, title: "late" }, 1, 2)).toBe("drop");
    expect(second.deliver({ requestId: 1, ok: true, title: "fresh" }, 2, 2)).toBe("reply");
    await expect(next).resolves.toMatchObject({ title: "fresh" });
  });

  test("OCR waits use remaining budget and dispose streams on timeout", () => {
    const source = readFileSync(new URL("./host-driver.ts", import.meta.url), "utf8");
    expect(source).toContain("ocrDeadline");
    expect(source).toContain("$bitmap.Dispose()");
    expect(source).toContain("$stream.Dispose()");
    expect(source).toMatch(/finally\s*\{[\s\S]*Dispose\(\)/);
    expect(source).toContain("disconnectListener");
    expect(source).toContain("timeoutMs");
  });
});
