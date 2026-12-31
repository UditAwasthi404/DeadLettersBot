import { afterEach, describe, expect, test } from "bun:test";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { isPasswordLikeElement } from "./host-capture.ts";
import { isHostDisconnectError } from "./host-computer.ts";
import {
  HOST_FRAME,
  type HostDriver,
  type HostDriverOptions,
  createHostDriver,
  toHostElements,
} from "./host-driver.ts";

type Msg = Record<string, any>;
type Handler = (msg: Msg, child: FakeChild) => Msg | null | undefined;

class FakeChild extends EventEmitter {
  killed = false;
  sent: Msg[] = [];
  stdout = Object.assign(new EventEmitter(), { setEncoding() {} });
  stderr = Object.assign(new EventEmitter(), { setEncoding() {} });
  stdin = Object.assign(new EventEmitter(), {
    write: (line: string) => {
      const msg = JSON.parse(line) as Msg;
      this.sent.push(msg);
      if (msg.op === "release") return true;
      const reply = this.handler(msg, this);
      if (reply) queueMicrotask(() => this.reply(msg, reply));
      return true;
    },
  });
  constructor(
    public handler: Handler,
    public autoExit = true,
  ) {
    super();
  }
  line(msg: Msg) {
    this.stdout.emit("data", `${JSON.stringify(msg)}\n`);
  }
  reply(msg: Msg, body: Msg) {
    this.line({ ok: true, requestId: msg.requestId, ...body });
  }
  kill() {
    this.killed = true;
    if (this.autoExit) queueMicrotask(() => this.emit("exit", 1));
    return true;
  }
  ops(op: string) {
    return this.sent.filter((msg) => msg.op === op);
  }
}

const drivers: HostDriver[] = [];
afterEach(() => {
  for (const driver of drivers.splice(0)) driver.stop();
});

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

function harness(
  handler: Handler = () => ({}),
  options: Partial<HostDriverOptions> & { ready?: Msg | null; autoExit?: boolean } = {},
) {
  const children: FakeChild[] = [];
  const state = { handler, released: 0 };
  const { ready, autoExit, ...rest } = options;
  const driver = createHostDriver("unused-host-helper", 99, {
    platform: "win32",
    timeoutMs: 80,
    startupTimeoutMs: 80,
    killDelayMs: 1,
    emergencyRelease: () => {
      state.released += 1;
    },
    spawn: () => {
      const child = new FakeChild((msg, c) => state.handler(msg, c), autoExit ?? true);
      children.push(child);
      if (ready !== null) queueMicrotask(() => child.line(ready ?? { ok: true, ready: true }));
      return child as unknown as ChildProcessWithoutNullStreams;
    },
    ...rest,
  });
  drivers.push(driver);
  return { driver, children, state };
}

const identity = (patch: Msg = {}) => ({
  title: "Notes",
  key: "131176|4242|133500000000",
  pid: 4242,
  app: "notepad",
  document: "tab:42.7",
  documentState: "ok",
  ...patch,
});

const element = (patch: Msg = {}) => ({
  name: "Save",
  role: "Button",
  scope: "window",
  x: 10,
  y: 20,
  w: 80,
  h: 24,
  enabled: true,
  ...patch,
});

const perceived = (patch: Msg = {}) => ({
  elements: [element()],
  masks: [],
  lines: [],
  title: "Notes",
  uiaStatus: "complete",
  ocrStatus: "empty",
  maskStatus: "complete",
  truncated: false,
  identity: identity(),
  uiaMs: 12,
  ocrMs: 30,
  ...patch,
});

const frameEcho: Handler = (msg) => {
  if (msg.op === "grab") return { title: "Notes", frameId: msg.frameId };
  if (msg.op === "perceive") return perceived({ frameId: msg.frameId });
  if (msg.op === "identity") return { identity: identity() };
  if (msg.op === "windowsat") return { hits: [{ window: null }] };
  if (msg.op === "ocr" || msg.op === "ocrregion")
    return {
      frameId: msg.frameId,
      ocrStatus: "complete",
      lines: [{ text: "Hello", x: 110, y: 60, w: 40, h: 12 }],
    };
  return {};
};

const RECT = { x: 0, y: 0, w: 800, h: 600 };

describe("helper deadlines", () => {
  test("bounded reads carry an internal deadline shorter than the caller timeout", async () => {
    const { driver, children } = harness(frameEcho, { timeoutMs: 5_000 });
    await driver.grab(RECT, "f.bgra");
    await driver.perceive(HOST_FRAME);
    await driver.ocr(HOST_FRAME);
    await driver.elements();
    await driver.frontIdentity?.();
    await driver.findElements?.("Save");
    await driver.visibleText?.();
    await driver.ocrRegion?.({ x: 0, y: 0, w: 100, h: 100 });
    await driver.windowsAt?.([{ x: 1, y: 2 }]);
    const reads = (children[0]?.sent ?? []).filter((msg) => msg.op !== "grab");
    expect(reads).toHaveLength(8);
    for (const msg of reads) {
      expect(msg.timeoutMs).toBeGreaterThan(0);
      expect(msg.deadlineMs).toBeGreaterThan(0);
      expect(msg.deadlineMs).toBeLessThan(msg.timeoutMs);
    }
  });

  test("setReadBudget shortens following reads until cleared", async () => {
    const { driver, children } = harness(() => perceived(), { timeoutMs: 8_000 });
    driver.setReadBudget?.(1_000);
    await driver.perceive();
    await driver.elements();
    driver.setReadBudget?.(null);
    await driver.perceive();
    const [a, b, c] = children[0]?.sent ?? [];
    expect(a?.timeoutMs).toBeLessThanOrEqual(1_000);
    expect(a?.deadlineMs).toBeLessThan(a?.timeoutMs);
    expect(b?.timeoutMs).toBeLessThanOrEqual(1_000);
    expect(c?.timeoutMs).toBe(8_000);
  });

  test("a budget never shortens input operations", async () => {
    const { driver, children } = harness(() => ({}), { timeoutMs: 8_000 });
    driver.setReadBudget?.(500);
    await driver.key(["unused-key"]);
    expect(children[0]?.sent[0]?.deadlineMs).toBeUndefined();
  });

  test("an internal timeout status keeps the helper alive", async () => {
    const { driver, children } = harness((msg) =>
      msg.op === "perceive"
        ? perceived({ elements: [], uiaStatus: "timeout", ocrStatus: "timeout", maskStatus: "timeout" })
        : { ok: true, status: "timeout", uiaStatus: "timeout", ocrStatus: "timeout" },
    );
    const seen = await driver.perceive("a.jpg");
    expect(seen.uiaStatus).toBe("timeout");
    expect(seen.ocrStatus).toBe("timeout");
    expect(seen.maskStatus).toBe("timeout");
    await expect(driver.elements()).rejects.toThrow(/timed out/);
    await expect(driver.ocr("a.jpg")).rejects.toThrow(/timed out/);
    expect(await driver.visibleText?.()).toEqual({ cells: [], status: "timeout" });
    expect(await driver.findElements?.("Save")).toEqual({ elements: [], complete: false });
    expect(children).toHaveLength(1);
    expect(children[0]?.killed).toBe(false);
  });
});

describe("helper retirement", () => {
  test("a wedged read retires the child, invalidates the frame and restarts without holding", async () => {
    const { driver, children, state } = harness(frameEcho);
    const drops: string[] = [];
    driver.holdOnDisconnect?.(true);
    driver.onDisconnect?.((reason) => drops.push(reason));
    await driver.grab(RECT, "f.bgra");
    state.handler = () => null;
    const both = await Promise.allSettled([driver.frontWindow(), driver.windows()]);
    for (const result of both) {
      expect(result.status).toBe("rejected");
      expect(String((result as PromiseRejectedResult).reason)).toMatch(/timed out/);
    }
    await tick(20);
    expect(children[0]?.killed).toBe(true);
    expect(children[0]?.ops("release")).toHaveLength(1);
    expect(state.released).toBe(1);
    expect(drops).toEqual([]);
    expect(children).toHaveLength(2);
    state.handler = () => ({ title: "Fresh" });
    expect(await driver.frontWindow()).toBe("Fresh");
    await expect(driver.ocr(HOST_FRAME)).rejects.toThrow(/frame/);
    expect(children[1]?.ops("ocr")).toHaveLength(0);
  });

  test("a wedged perceive reports timeout", async () => {
    const { driver } = harness(() => null);
    const seen = await driver.perceive("a.jpg");
    expect(seen).toMatchObject({
      elements: [],
      lines: [],
      uiaStatus: "timeout",
      ocrStatus: "timeout",
      maskStatus: "timeout",
    });
  });

  test("a timeout with input in flight keeps the disconnect hold", async () => {
    const { driver, children } = harness(() => null);
    const drops: string[] = [];
    driver.holdOnDisconnect?.(true);
    driver.onDisconnect?.((reason) => drops.push(reason));
    const both = await Promise.allSettled([driver.frontWindow(), driver.key(["unused-key"])]);
    for (const result of both) {
      expect(String((result as PromiseRejectedResult).reason)).toMatch(/timed out/);
    }
    expect(drops).toHaveLength(1);
    const error = await driver.frontWindow().catch((e) => e);
    expect(isHostDisconnectError(error)).toBe(true);
    expect(children).toHaveLength(1);
  });

  test("a late exit of an old child does not fail the new child's requests", async () => {
    const { driver, children } = harness(() => null, { timeoutMs: 2_000, autoExit: false });
    await driver.probe();
    driver.stop();
    const pending = driver.frontWindow();
    await tick();
    expect(children).toHaveLength(2);
    children[0]?.emit("exit", 1);
    children[0]?.emit("error", new Error("late"));
    const msg = children[1]?.sent[0] as Msg;
    children[0]?.reply(msg, { title: "stale" });
    children[1]?.reply(msg, { title: "fresh" });
    expect(await pending).toBe("fresh");
  });

  test("a startup timeout kills the child", async () => {
    const { driver, children } = harness(() => ({}), { ready: null, startupTimeoutMs: 20 });
    await expect(driver.probe()).rejects.toThrow(/did not start/);
    expect(children[0]?.killed).toBe(true);
    expect(driver.connected?.()).toBe(false);
  });

  test("a failed ready leaves no live child", async () => {
    const { driver, children } = harness(() => ({}), {
      ready: { ok: false, ready: true, error: "compile failed" },
      autoExit: false,
    });
    await expect(driver.probe()).rejects.toThrow(/compile failed/);
    expect(children[0]?.killed).toBe(true);
    expect(driver.connected?.()).toBe(false);
  });
});

describe("frame binding", () => {
  test("frame reads carry the id of the grab that produced it", async () => {
    const { driver, children } = harness(frameEcho);
    await driver.grab(RECT, "a.bgra");
    await driver.ocr(HOST_FRAME);
    await driver.grab(RECT, "b.bgra");
    await driver.perceive(HOST_FRAME);
    const [g1, o1, g2, p2] = children[0]?.sent ?? [];
    expect(g1?.frameId).toBeTruthy();
    expect(o1?.frameId).toBe(g1?.frameId);
    expect(g2?.frameId).not.toBe(g1?.frameId);
    expect(p2?.frameId).toBe(g2?.frameId);
  });

  test("a mismatched or missing frame is rejected", async () => {
    const { driver, state } = harness(frameEcho);
    await expect(driver.ocr(HOST_FRAME)).rejects.toThrow(/frame/);
    await driver.grab(RECT, "a.bgra");
    state.handler = () => perceived({ frameId: "other" });
    await expect(driver.perceive(HOST_FRAME)).rejects.toThrow(/frame/);
    await expect(driver.ocr(HOST_FRAME)).rejects.toThrow(/frame/);
  });

  test("a read overtaken by a newer grab is rejected", async () => {
    const { driver, children, state } = harness(frameEcho, { timeoutMs: 2_000 });
    await driver.grab(RECT, "a.bgra");
    state.handler = () => null;
    const read = driver.ocr(HOST_FRAME);
    await tick();
    const next = driver.grab(RECT, "b.bgra");
    await tick();
    const [o, g] = (children[0]?.sent ?? []).slice(1) as [Msg, Msg];
    children[0]?.reply(o, { frameId: o.frameId, lines: [] });
    children[0]?.reply(g, { frameId: g.frameId, title: "" });
    await expect(read).rejects.toThrow(/frame/);
    await next;
  });
});

describe("enumeration and masks", () => {
  test("elements throws on failure and records truncation", async () => {
    const { driver, state } = harness(() => ({
      elements: [element()],
      uiaStatus: "truncated",
      truncated: true,
    }));
    expect(driver.elementsTruncated?.()).toBe(false);
    expect(await driver.elements()).toHaveLength(1);
    expect(driver.elementsTruncated?.()).toBe(true);
    state.handler = () => ({ elements: [], uiaStatus: "empty", truncated: false });
    expect(await driver.elements()).toEqual([]);
    expect(driver.elementsTruncated?.()).toBe(false);
    state.handler = () => ({ elements: [], uiaStatus: "failed" });
    await expect(driver.elements()).rejects.toThrow(/failed/);
  });

  test("a missing mask status is a failure", async () => {
    const { driver } = harness(() => perceived({ maskStatus: undefined, masks: undefined }));
    expect((await driver.perceive()).maskStatus).toBe("failed");
  });

  test("name-based masks beyond the listing stay recognizable", async () => {
    const { driver } = harness(() =>
      perceived({
        masks: [element({ name: "Enter passcode", role: "Edit", isPassword: false })],
      }),
    );
    const seen = await driver.perceive();
    expect(seen.maskElements?.[0]?.name).toBe("Enter passcode");
    expect(isPasswordLikeElement(seen.maskElements?.[0] ?? {})).toBe(true);
  });

  test("a mask without bounds makes masking uncertain", async () => {
    const { driver } = harness(() =>
      perceived({ masks: [element({ name: "Password", role: "Edit", w: 0, h: 0, isPassword: true })] }),
    );
    expect((await driver.perceive()).maskStatus).toBe("failed");
  });
});

describe("window identity", () => {
  test("optional methods exist only on Windows", () => {
    const names = [
      "frontIdentity",
      "elementsTruncated",
      "findElements",
      "launchedApp",
      "windowsAt",
      "visibleText",
      "ocrRegion",
      "setReadBudget",
    ] as const;
    const win = harness().driver;
    const posix = harness(() => ({}), { platform: "linux" }).driver;
    for (const name of names) {
      expect(typeof win[name]).toBe("function");
      expect(posix[name]).toBeUndefined();
    }
  });

  test("tokens are opaque, stable and salted per driver", async () => {
    const handler: Handler = () => ({ identity: identity() });
    const a = harness(handler).driver;
    const b = harness(handler).driver;
    const one = await a.frontIdentity?.();
    const two = await a.frontIdentity?.();
    const other = await b.frontIdentity?.();
    expect(one).toMatchObject({ title: "Notes", pid: 4242, app: "notepad" });
    expect(one?.token).toBeTruthy();
    expect(one?.token.length).toBeLessThanOrEqual(200);
    expect(one?.token).not.toContain("131176");
    expect(one?.token).toBe(two?.token as string);
    expect(one?.token).not.toBe(other?.token as string);
    expect(one?.document).toBeTruthy();
    expect(one?.document).not.toContain("42.7");
  });

  test("same-title windows and new generations get different tokens", async () => {
    const { driver, state } = harness(() => ({ identity: identity() }));
    const one = await driver.frontIdentity?.();
    state.handler = () => ({ identity: identity({ key: "999|4242|133500000000" }) });
    expect((await driver.frontIdentity?.())?.token).not.toBe(one?.token as string);
    state.handler = () => ({ identity: identity() });
    driver.stop();
    expect((await driver.frontIdentity?.())?.token).not.toBe(one?.token as string);
  });

  test("no window gives an empty token", async () => {
    const { driver } = harness(() => ({ identity: { title: "", key: "", pid: 0, app: "" } }));
    expect(await driver.frontIdentity?.()).toEqual({ title: "", token: "" });
  });

  test("document changes with tabs and survives a transient failure", async () => {
    const { driver, state } = harness(() => ({ identity: identity() }));
    const one = await driver.frontIdentity?.();
    state.handler = () => ({ identity: identity({ document: "", documentState: "failed" }) });
    expect((await driver.frontIdentity?.())?.document).toBe(one?.document as string);
    state.handler = () => ({ identity: identity({ document: "tab:42.8" }) });
    const two = await driver.frontIdentity?.();
    expect(two?.token).toBe(one?.token as string);
    expect(two?.document).not.toBe(one?.document as string);
    state.handler = () => ({
      identity: identity({ key: "5|6|7", document: "", documentState: "none" }),
    });
    expect(await driver.frontIdentity?.()).not.toHaveProperty("document");
  });

  test("perceive returns identity and timings", async () => {
    const { driver } = harness((msg) =>
      msg.op === "perceive" ? perceived() : { identity: identity() },
    );
    const seen = await driver.perceive("a.jpg");
    expect(seen.timings).toEqual({ uiaMs: 12, ocrMs: 30 });
    expect(seen.identity).toEqual((await driver.frontIdentity?.()) as any);
  });

  test("windowAt and windowsAt share tokens with the foreground", async () => {
    const hit = { pid: 4242, title: "Notes", app: "notepad", key: identity().key, sameOwner: true };
    const { driver, children } = harness((msg) => {
      if (msg.op === "windowat") return { window: hit };
      if (msg.op === "windowsat") return { hits: [{ window: hit }, { window: null }] };
      return { identity: identity() };
    });
    const front = await driver.frontIdentity?.();
    const at = await driver.windowAt(5, 5);
    expect(at?.token).toBe(front?.token as string);
    expect(at?.sameOwner).toBe(true);
    expect(at).not.toHaveProperty("key");
    const many = await driver.windowsAt?.([
      { x: 5, y: 5 },
      { x: -9000, y: 0 },
    ]);
    expect(many).toEqual([at as any, null]);
    expect(children[0]?.ops("windowsat")).toHaveLength(1);
  });
});

describe("scoped reads", () => {
  test("findElements keeps exact normalized matches", async () => {
    const { driver, children, state } = harness(() => ({
      status: "complete",
      elements: [element({ name: "Save-As…" }), element({ name: "Save As PDF" })],
    }));
    const found = await driver.findElements?.("save as");
    expect(found?.complete).toBe(true);
    expect(found?.elements.map((e) => e.name)).toEqual(["Save-As…"]);
    expect(children[0]?.sent[0]?.name).toBe("save as");
    state.handler = () => ({ ok: false, error: "boom" });
    expect(await driver.findElements?.("save as")).toEqual({ elements: [], complete: false });
  });

  test("findElements keeps decorated taskbar and tab names the executor accepts", async () => {
    const { driver } = harness(() => ({
      status: "complete",
      elements: [
        element({ name: "Notes - 2 running windows", scope: "taskbar" }),
        element({ name: "Notes - Memory usage - 120 MB", role: "TabItem" }),
        element({ name: "Notes - 2 running windows" }),
      ],
    }));
    expect((await driver.findElements?.("notes"))?.elements).toHaveLength(2);
  });

  test("launchedApp describes the latest launch", async () => {
    const { driver, state } = harness((msg) =>
      msg.op === "launch"
        ? { detail: "opened", launched: { app: "obs64", pid: 77, key: identity().key } }
        : { identity: identity() },
    );
    expect(driver.launchedApp?.()).toBeNull();
    expect(await driver.launchApp("dlb-fake-app")).toBe("opened");
    const front = await driver.frontIdentity?.();
    expect(driver.launchedApp?.()).toEqual({ app: "obs64", pid: 77, token: front?.token as string });
    state.handler = () => ({ ok: false, error: "nope" });
    await expect(driver.launchApp("x")).rejects.toThrow();
    expect(driver.launchedApp?.()).toBeNull();
  });

  test("control states are carried only when known", () => {
    const [a, b, c] = toHostElements([
      element({ focused: true, selected: false, expanded: true }),
      element({ focused: null, selected: null, expanded: null }),
      element({ selected: true, expanded: false }),
    ]);
    expect(a).toMatchObject({ focused: true, selected: false, expanded: true });
    for (const key of ["focused", "selected", "expanded"]) expect(b).not.toHaveProperty(key);
    expect(c).toMatchObject({ selected: true, expanded: false });
  });

  test("ambiguous and blocked actions are not issued", async () => {
    const { driver, state } = harness(() => ({ detail: "ambiguous" }));
    expect(await driver.uiaAct({ name: "dlb-fake-control", pattern: "invoke" })).toMatchObject({
      ok: false,
      disposition: "ambiguous",
      issued: false,
    });
    state.handler = () => ({ detail: "blocked" });
    expect(await driver.uiaAct({ name: "dlb-fake-control", pattern: "invoke" })).toMatchObject({
      ok: false,
      disposition: "blocked",
      issued: false,
    });
    state.handler = () => ({ detail: "fallback" });
    expect(await driver.uiaAct({ name: "dlb-fake-control", pattern: "invoke" })).toMatchObject({
      used: "fallback",
      disposition: "unsupported",
      issued: false,
    });
  });

  test("ocrRegion reads inside the frame and rejects bad rectangles", async () => {
    const { driver, children } = harness(frameEcho);
    expect((await driver.ocrRegion?.(RECT))?.status).toBe("failed");
    await driver.grab(RECT, "a.bgra");
    const read = await driver.ocrRegion?.({ x: 100.5, y: 50, w: 900, h: 100 });
    expect(read).toEqual({
      status: "complete",
      lines: [{ text: "Hello", x: 110, y: 60, w: 40, h: 12 }],
    });
    expect(children[0]?.ops("ocrregion")[0]).toMatchObject({ x: 100, y: 50, w: 700, h: 100 });
    expect((await driver.ocrRegion?.({ x: 900, y: 0, w: 10, h: 10 }))?.status).toBe("failed");
    expect((await driver.ocrRegion?.({ x: 0, y: 0, w: 0, h: 10 }))?.status).toBe("failed");
    expect(children[0]?.ops("ocrregion")).toHaveLength(1);
  });

  test("clipped OCR lines keep their flag", async () => {
    const { driver } = harness(() => ({
      ocrStatus: "truncated",
      lines: [{ text: "x", x: 0, y: 0, w: 5, h: 5, clipped: true }],
    }));
    expect((await driver.ocr("a.jpg"))[0]?.clipped).toBe(true);
  });

  test("visibleText keeps exact text and drops secrets and buttons", async () => {
    const cell = { x: 0, y: 0, w: 100, h: 20 };
    const { driver, state } = harness(() => ({
      status: "truncated",
      cells: [
        { ...cell, text: "R&D -1,200.50", role: "Text" },
        { ...cell, text: "hunter2", role: "Edit", label: "Password" },
        { ...cell, text: "hunter3", role: "Edit", isPassword: true },
        { ...cell, text: "OK", role: "Button" },
      ],
    }));
    expect(await driver.visibleText?.()).toEqual({
      status: "truncated",
      cells: [{ ...cell, text: "R&D -1,200.50", role: "Text" }],
    });
    state.handler = () => ({ status: "complete", cells: [{ ...cell, text: "OK", role: "Button" }] });
    expect(await driver.visibleText?.()).toEqual({ status: "empty", cells: [] });
    state.handler = () => ({ ok: false, error: "boom" });
    expect(await driver.visibleText?.()).toEqual({ status: "failed", cells: [] });
  });
});

describe("native helper source", () => {
  const source = readFileSync(new URL("./host-driver.ts", import.meta.url), "utf8");
  const has = (text: string) => source.includes(text);
  const between = (from: string, to: string) => {
    const start = source.indexOf(from);
    expect(start).toBeGreaterThan(-1);
    return source.slice(start, source.indexOf(to, start));
  };

  test("new ops and cached states exist", () => {
    for (const op of ["identity", "findelements", "windowsat", "visibletext", "ocrregion"]) {
      expect(has(`"${op}" {`)).toBe(true);
    }
    expect(has("cache.Add(AutomationElement.HasKeyboardFocusProperty)")).toBe(true);
    expect(has("cache.Add(SelectionItemPattern.IsSelectedProperty)")).toBe(true);
    expect(has("cache.Add(ExpandCollapsePattern.ExpandCollapseStateProperty)")).toBe(true);
    expect(has("$msg.deadlineMs")).toBe(true);
    expect(has("$msg.frameId")).toBe(true);
  });

  test("embedded C# has no PowerShell interpolation", () => {
    const blocks = [...source.matchAll(/-TypeDefinition @"\r?\n([\s\S]*?)\r?\n"@/g)];
    expect(blocks).toHaveLength(3);
    for (const block of blocks) expect(/[$`]/.test(block[1] ?? "")).toBe(false);
  });

  test("a scroll failure after the attempt is not unsupported", () => {
    const body = between("public static string Scroll(", "public static HostCell[] Read(");
    expect(body).toMatch(/if \(attempted\) throw;/);
  });

  test("named field reads do not fall back to focus", () => {
    const body = between("public static HostFieldRead ReadField(", "public static string NameAt(");
    expect(body).not.toContain("if (el == null) el = AutomationElement.FocusedElement;");
  });
});
