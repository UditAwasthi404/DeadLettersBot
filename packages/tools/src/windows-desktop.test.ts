import { describe, expect, test } from "bun:test";
import { desktopAccessibilityPlan } from "./a11y-desktop.ts";
import {
  desktopObservation,
  nativeUiaEnabled,
  parseWindowsUiDump,
  readWindowsDesktop,
} from "./windows-desktop.ts";

describe("windows desktop", () => {
  test("parses a UI Automation dump and prefers the tree", () => {
    const nodes = parseWindowsUiDump(
      "Save\tControlType.Button\tsave\n\nClose\tControlType.Button\t",
    );
    expect(nodes).toHaveLength(2);
    expect(nodes[0]?.name).toBe("Save");
    expect(nodes[0]).not.toHaveProperty("x");
    expect(
      desktopObservation(
        { platform: "win32", api: "UI Automation", available: true, reason: "ok" },
        nodes,
      ).modality,
    ).toBe("text");
    expect(
      desktopObservation(
        { platform: "linux", api: "AT-SPI", available: false, reason: "not windows" },
        [],
      ).modality,
    ).toBe("screenshot");
  });

  test("parses BoundingRectangle and keeps dumps without it", () => {
    expect(parseWindowsUiDump("Save\tControlType.Button\tsave\t12,34,56,78\n")[0]).toEqual({
      name: "Save",
      controlType: "ControlType.Button",
      automationId: "save",
      x: 12,
      y: 34,
      width: 56,
      height: 78,
    });
    expect(parseWindowsUiDump("Dock\tControlType.Pane\tdock\t-8, 0, 10, 12\n")[0]).toMatchObject({
      x: -8,
      y: 0,
      width: 10,
      height: 12,
    });
    expect(parseWindowsUiDump("Close\tControlType.Button\t\n")[0]).toEqual({
      name: "Close",
      controlType: "ControlType.Button",
      automationId: "",
    });
    const broken = parseWindowsUiDump("Ok\tControlType.Button\tok\tnot-a-rect\n")[0];
    expect(broken).toEqual({
      name: "Ok",
      controlType: "ControlType.Button",
      automationId: "ok",
    });
    expect(broken).not.toHaveProperty("width");
  });

  test("plan names each desktop API and the UIA gate defaults off", () => {
    expect(desktopAccessibilityPlan("win32")).toMatchObject({
      platform: "win32",
      api: "UI Automation",
      available: false,
      reason: "UI Automation stays off unless AGENTOS_NATIVE_UIA=1",
    });
    expect(desktopAccessibilityPlan("linux")).toMatchObject({ api: "AT-SPI", available: false });
    expect(desktopAccessibilityPlan("darwin")).toMatchObject({ api: "AX", available: false });
    expect(nativeUiaEnabled({ env: {} })).toBe(false);
    expect(nativeUiaEnabled({ env: { AGENTOS_NATIVE_UIA: "true" } })).toBe(false);
    expect(nativeUiaEnabled({ env: { AGENTOS_NATIVE_UIA: "1" } })).toBe(true);
    expect(nativeUiaEnabled({ nativeUia: true, env: {} })).toBe(true);
    expect(nativeUiaEnabled({ nativeUia: false, env: { AGENTOS_NATIVE_UIA: "1" } })).toBe(false);
  });

  test("gate off on win32 returns an empty tree and does not invoke", async () => {
    let calls = 0;
    const result = await readWindowsDesktop("Save", {
      platform: "win32",
      nativeUia: false,
      env: { AGENTOS_NATIVE_UIA: "1" },
      run: async () => {
        calls += 1;
        throw new Error("PowerShell should not run");
      },
    });
    expect(calls).toBe(0);
    expect(result).toMatchObject({
      ok: false,
      action: "desktop",
      nodes: [],
      synthetic: true,
      modality: "text",
      reason: "native UI Automation is gated off",
    });
    expect(result.message).toContain("AGENTOS_NATIVE_UIA=1");
    expect(result.invoked).toBeUndefined();
    expect(result.askUser).toBeUndefined();
  });

  test("a closed gate on this host never starts PowerShell", async () => {
    let calls = 0;
    const result = await readWindowsDesktop("Save", {
      nativeUia: false,
      run: async () => {
        calls += 1;
        throw new Error("PowerShell should not run");
      },
    });
    expect(calls).toBe(0);
    expect(result.ok).toBe(false);
    if (process.platform === "win32") {
      expect(result.synthetic).toBe(true);
      expect(result.nodes).toEqual([]);
      expect(String(result.message)).toContain("AGENTOS_NATIVE_UIA=1");
    } else {
      expect(result.synthetic).toBeUndefined();
      expect(String(result.message).length).toBeGreaterThan(0);
    }
  });

  test("gate on reads and invokes through the stub, including rectangle coords", async () => {
    const scripts: string[] = [];
    let invokeEnv = "";
    const result = await readWindowsDesktop("Save", {
      platform: "win32",
      env: { AGENTOS_NATIVE_UIA: "1" },
      run: async (script, env) => {
        scripts.push(script);
        if (script.includes("InvokePattern")) {
          invokeEnv = env.KITTY_UIA_NAME ?? "";
          return "invoked\n";
        }
        return "Save\tControlType.Button\tsave\t10,20,30,40\n";
      },
    });
    expect(scripts).toHaveLength(2);
    expect(scripts[0]).toContain("BoundingRectangle");
    expect(scripts[1]).toContain("InvokePattern");
    expect(invokeEnv).toBe("Save");
    expect(result).toMatchObject({
      ok: true,
      action: "desktop",
      invoked: "Save",
      modality: "text",
      nodes: [
        {
          name: "Save",
          controlType: "ControlType.Button",
          automationId: "save",
          x: 10,
          y: 20,
          width: 30,
          height: 40,
        },
      ],
    });
  });

  test("an empty live tree falls back to the screenshot script", async () => {
    const scripts: string[] = [];
    const result = await readWindowsDesktop(undefined, {
      platform: "win32",
      nativeUia: true,
      env: {},
      run: async (script) => {
        scripts.push(script);
        return "";
      },
    });
    expect(scripts).toHaveLength(2);
    expect(scripts[1]).toContain("CopyFromScreen");
    expect(result).toMatchObject({
      ok: false,
      modality: "screenshot",
      nodes: [],
      reason: "UI Automation tree was empty",
    });
    expect(String(result.screenshotPath)).toMatch(/screen\.png$/);
    expect(result.synthetic).toBeUndefined();
  });

  test("non-windows hosts still refuse and do not call PowerShell", async () => {
    let calls = 0;
    const run = async () => {
      calls += 1;
      throw new Error("PowerShell should not run");
    };
    const linux = await readWindowsDesktop("Next", {
      platform: "linux",
      nativeUia: true,
      env: { AGENTOS_NATIVE_UIA: "1" },
      run,
    });
    expect(calls).toBe(0);
    expect(linux).toMatchObject({
      ok: false,
      action: "desktop",
      nodes: [],
      modality: "screenshot",
      message: "not probed",
    });
    expect(linux.synthetic).toBeUndefined();

    const darwin = await readWindowsDesktop(undefined, {
      platform: "darwin",
      env: { AGENTOS_NATIVE_UIA: "1" },
      run,
    });
    expect(calls).toBe(0);
    expect(darwin.message).toBe("this host is not macOS, so the AX API was not called");

    const irreversible = await readWindowsDesktop("Delete account", {
      platform: "linux",
      nativeUia: true,
      run,
    });
    expect(calls).toBe(0);
    expect(irreversible).toMatchObject({
      ok: false,
      askUser: true,
      message: 'Confirm before activating "Delete account". Nothing was clicked.',
    });
  });
});
