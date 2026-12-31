import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteActionCache, hostActionCacheKey } from "./action-cache.ts";
import {
  discoverHostBrowserCdpUrl,
  hostBrowserCdpEnabled,
  withChromiumDebuggingPort,
} from "./host-browser-cdp.ts";
import {
  abortMicroBatchOnFocusChange,
  checkMicroBatchPrecondition,
  planSpeculativeBatch,
} from "./host-microbatch.ts";
import { hostScreenshotPolicy } from "./host-screenshot-policy.ts";
import { hybridGroundingLadder, mixtureOfGrounding } from "./mixture-grounding.ts";
import { UiaSnapshotCache, digestUiaSnapshot } from "./uia-snapshot.ts";

describe("SQLite action cache", () => {
  test("persists hits, expires, and invalidates on UIA miss", () => {
    const dir = mkdtempSync(join(tmpdir(), "agentos-cache-"));
    const path = join(dir, "cache.sqlite");
    const cache = new SqliteActionCache(path, {});
    const key = {
      appName: "Notepad",
      windowTitlePattern: "Untitled - Notepad",
      controlName: "Text Editor",
      controlRole: "Edit",
      actionKind: "type",
    };
    try {
      expect(hostActionCacheKey(key)).toHaveLength(32);
      cache.put(key, { action: "type", text: "hello" }, "digest-a", 60_000, 1_000);
      const hit = cache.get(key, "digest-a", 1_100);
      expect(hit?.payload.text).toBe("hello");
      expect(hit?.hits).toBe(1);
      expect(cache.get(key, "digest-b", 1_200)).toBeNull();
      expect(cache.stats(key).misses).toBeGreaterThan(0);
      const missing = { ...key, controlName: "Missing" };
      expect(cache.get(missing, "digest-a", 1_300)).toBeNull();
      expect(cache.stats(missing).misses).toBe(1);
      cache.put(key, { action: "type", text: "hello" }, "digest-a", 10, 2_000);
      expect(cache.get(key, "digest-a", 2_050)).toBeNull();
      cache.put(key, { action: "type", text: "hello" }, "digest-a", 60_000, 3_000);
      cache.invalidateOnUiaMiss(key);
      expect(cache.get(key, "digest-a", 3_100)).toBeNull();
      cache.close();
      const reopened = new SqliteActionCache(path, {});
      reopened.put(key, { action: "click", element: "Save" }, "digest-c");
      expect(reopened.get(key, "digest-c")?.payload.element).toBe("Save");
      reopened.close();
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch (error) {
        // Windows can keep the SQLite file locked briefly after close.
        if ((error as NodeJS.ErrnoException | null)?.code !== "EBUSY") throw error;
      }
    }
  });

  test("does not store password steps", () => {
    const cache = new SqliteActionCache(":memory:", {});
    const stored = cache.put(
      {
        appName: "Edge",
        windowTitlePattern: "Sign in",
        controlName: "Password",
        controlRole: "Edit",
        actionKind: "type",
      },
      { action: "type", text: "secret" },
      "d",
    );
    expect(stored).toBeNull();
    cache.close();
  });
});

describe("4-tier hybrid grounding", () => {
  test("falls through native, CDP, UIA, then OCR/vision", () => {
    expect(hybridGroundingLadder({ action: "launch", nativeAvailable: true }).tier).toBe(1);
    expect(
      hybridGroundingLadder({
        action: "click",
        chromiumWindow: true,
        hasCdpRef: true,
      }).channel,
    ).toBe("cdp");
    expect(
      hybridGroundingLadder({
        action: "click",
        hasUiaRef: true,
      }).channel,
    ).toBe("uia");
    expect(
      hybridGroundingLadder({
        action: "click",
        hasUiaRef: false,
        uiaPoor: true,
      }).tier,
    ).toBe(4);
    expect(
      hybridGroundingLadder({
        action: "click",
        ocrHit: false,
        visionEnabled: true,
      }).channel,
    ).toBe("vision");
    expect(
      mixtureOfGrounding({ query: "OK", hasA11yRef: false, a11yPoor: false, hasUiaRef: true })
        .channel,
    ).toBe("a11y");
  });

  test("UIA snapshot cache reuses unchanged element hashes", () => {
    const cache = new UiaSnapshotCache();
    const first = cache.update([
      { name: "Save", role: "Button", x: 1, y: 2, w: 10, h: 10 },
      { name: "Name", role: "Edit", x: 1, y: 20, w: 40, h: 12 },
    ]);
    const second = cache.update([
      { name: "Save", role: "Button", x: 1, y: 2, w: 10, h: 10 },
      { name: "Name", role: "Edit", x: 1, y: 20, w: 40, h: 12 },
    ]);
    expect(first.reused).toBe(0);
    expect(second.unchanged).toBe(true);
    expect(second.reused).toBe(2);
    expect(
      digestUiaSnapshot([{ name: "Save", role: "Button", x: 1, y: 2, w: 10, h: 10 }]),
    ).toHaveLength(16);
  });
});

describe("speculative micro-batch", () => {
  test("adds preconditions and aborts on unexpected focus change", () => {
    const batch = planSpeculativeBatch(
      [
        { action: "click", element: "Search" },
        { action: "type", element: "Search", text: "Alan Turing", submit: true },
        { action: "key", key: "enter" },
      ],
      { frontWindow: "Wikipedia - Edge", focusedElement: "Search", digest: "abcd" },
    );
    expect(batch).toHaveLength(3);
    expect(batch?.[1]?.expectWindow).toBe("Wikipedia - Edge");
    expect(
      checkMicroBatchPrecondition(batch?.[1] ?? { action: "type" }, {
        frontWindow: "Notepad",
        focusedElement: "Search",
      }),
    ).toMatch(/precondition failed/);
    expect(
      abortMicroBatchOnFocusChange({
        expectedWindow: "Wikipedia - Edge",
        currentWindow: "Settings",
      }),
    ).toMatch(/unexpected window change/);
    expect(
      planSpeculativeBatch(
        [
          { action: "click", element: "Pay now" },
          { action: "key", key: "enter" },
        ],
        {
          frontWindow: "Shop",
        },
      ),
    ).toBeNull();
  });
});

describe("CDP default-on and screenshot policy", () => {
  test("CDP is enabled unless explicitly disabled", async () => {
    expect(hostBrowserCdpEnabled({})).toBe(true);
    expect(hostBrowserCdpEnabled({ AGENTOS_HOST_BROWSER_CDP: "0" })).toBe(false);
    expect(withChromiumDebuggingPort("Start-Process msedge 'https://example.com'")).toContain(
      "--remote-debugging-port=9222",
    );
    const found = await discoverHostBrowserCdpUrl({}, async () => {
      throw new Error("offline");
    });
    expect(found).toBeNull();
  });

  test("UIA/DOM steps skip full screenshots", () => {
    expect(hostScreenshotPolicy({ grounding: "uia" }).mode).toBe("skip");
    expect(hostScreenshotPolicy({ grounding: "cdp" }).mode).toBe("skip");
    expect(
      hostScreenshotPolicy({
        grounding: "vision",
        windowHash: "a",
        previousWindowHash: "a",
        bounds: { x: 0, y: 0, w: 100, h: 100 },
        previousBounds: { x: 0, y: 0, w: 100, h: 100 },
      }).mode,
    ).toBe("delta");
  });
});
