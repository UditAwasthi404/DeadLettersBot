import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  hostBrowserCdpEnabled,
  looksLikeChromiumWindow,
  tryHostBrowserCdp,
} from "./host-browser-cdp.ts";

describe("UIA pattern dispatch and CDP opt-in", () => {
  test("helper caches Value/Toggle properties and exposes uiact with click fallback", () => {
    const source = readFileSync(new URL("./host-driver.ts", import.meta.url), "utf8");
    expect(source).toContain("cache.Add(ValuePattern.ValueProperty)");
    expect(source).toContain("cache.Add(TogglePattern.ToggleStateProperty)");
    expect(source).toContain("GetCachedPropertyValue(ValuePattern.ValueProperty");
    expect(source).toContain('op: "uiact"');
    expect(source).toContain('return "fallback"');
    expect(source).toContain("InvokePattern.Pattern");
    expect(source).toContain("ValuePattern.Pattern");
    expect(source).toContain("SelectionItemPattern.Pattern");
  });

  test("CDP attach is on by default and only matches Chromium windows", async () => {
    expect(hostBrowserCdpEnabled({})).toBe(true);
    expect(hostBrowserCdpEnabled({ AGENTOS_HOST_BROWSER_CDP: "0" })).toBe(false);
    expect(
      hostBrowserCdpEnabled({
        AGENTOS_HOST_BROWSER_CDP_URL: "http://127.0.0.1:9222",
      }),
    ).toBe(true);
    expect(looksLikeChromiumWindow("Inbox - Google Chrome")).toBe(true);
    expect(looksLikeChromiumWindow("Notepad")).toBe(false);
    expect(await tryHostBrowserCdp("Notepad", { action: "click", element: "Save" }, {})).toBeNull();
    expect(
      await tryHostBrowserCdp(
        "Notepad",
        { action: "click", element: "Save" },
        { AGENTOS_HOST_BROWSER_CDP: "0" },
      ),
    ).toBeNull();
  });
});
