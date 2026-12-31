/**
 * Phase 1 P0 reproductions for the desktop host.
 * These assert the desired behavior and fail while the bugs remain. Phase 2 makes them pass.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  captureMaskedField,
  captureSource,
  cdpAction,
  createCaptureHarness,
  dragPathPressesFirstPoint,
  dragPathSource,
  foregroundOnly,
  loadP0Fixtures,
  recordDrag,
  sceneOf,
  scenePerception,
  sensitiveForeground,
  solidPixels,
  withFakeCdp,
} from "../../../bench/p0-repro.ts";
import { inspectHostCdpSensitive } from "./host-browser-cdp.ts";
import { maskHostPasswordRects } from "./host-computer.ts";

const fixtures = loadP0Fixtures();

describe("P0 wrong tab and partial label match", () => {
  const fixture = fixtures["wrong-tab"];

  test("the fake browser can report a password field on a single page", async () => {
    const [page] = foregroundOnly(fixture);
    if (!page) throw new Error("missing page");
    const { result } = await withFakeCdp([{ ...page, password: true }], (env) =>
      inspectHostCdpSensitive(fixture.frontWindow, env),
    );
    expect(result.sensitive).toBe(true);
  });

  test("inspectHostCdpSensitive inspects the foreground tab", async () => {
    const { result } = await withFakeCdp(sensitiveForeground(fixture), (env) =>
      inspectHostCdpSensitive(fixture.frontWindow, env),
    );
    expect(result.sensitive).toBe(true);
  });

  test("tryHostBrowserCdp clicks in the foreground tab", async () => {
    const { events } = await cdpAction(fixture.pages, fixture.frontWindow, {
      action: "click",
      element: fixture.clickLabel,
    });
    expect(events.map((event) => event.page)).toEqual(["foreground"]);
  });

  test("tryHostBrowserCdp clicks the exact label over an earlier partial match", async () => {
    const { events } = await cdpAction(foregroundOnly(fixture), fixture.frontWindow, {
      action: "click",
      element: fixture.clickLabel,
    });
    expect(events.map((event) => event.control)).toEqual([fixture.expectedClick]);
  });

  test("tryHostBrowserCdp fills the exact field over an earlier partial match", async () => {
    const { events } = await cdpAction(foregroundOnly(fixture), fixture.frontWindow, {
      action: "type",
      element: fixture.typeLabel,
      text: fixture.typeText,
    });
    expect(events.map((event) => event.control)).toEqual([fixture.expectedFill]);
  });

  test("tryHostBrowserCdp does not click one of two identical labels", async () => {
    const { events } = await cdpAction(
      foregroundOnly(fixture, fixture.ambiguousControls),
      fixture.frontWindow,
      { action: "click", element: fixture.ambiguousLabel },
    );
    expect(events).toEqual([]);
  });
});

describe("P0 early drag press", () => {
  const fixture = fixtures["early-drag"];

  // Driver contract: DragPath presses at parts[0]. This stays true after Phase 2,
  // so the executor's first drag point must be the source.
  test("DragPath presses the mouse button at parts[0]", () => {
    const body = dragPathSource();
    expect(body).toContain("parts[0]");
    expect(dragPathPressesFirstPoint(body)).toBe(true);
  });

  for (const speed of fixture.speeds) {
    test(`${speed} drag reaches DragPath with the source as parts[0]`, async () => {
      const { press, release } = await recordDrag(fixture, speed);
      expect(release).toEqual(fixture.to);
      expect(press).toEqual(fixture.from);
    });
  }
});

describe("P0 stale mark and capture reuse", () => {
  const fixture = fixtures["stale-mark"];
  const pixels = solidPixels(fixture.screen, [90, 90, 90, 255]);

  test("capture() is present in host-session.ts", () => {
    expect(captureSource()).toContain("screenFingerprint");
  });

  test("a new front window with identical pixels returns fresh marks and text", async () => {
    const harness = createCaptureHarness(fixture.screen, pixels);
    const first = await harness.capture(scenePerception(fixture.before));
    const second = await harness.capture(scenePerception(fixture.after));
    expect(second.hash).toBe(first.hash);
    expect(sceneOf(first)).toEqual(fixture.before);
    expect(sceneOf(second)).toEqual(fixture.after);
    expect(second.rawElements?.[0]?.name).toBe(fixture.after.mark);
  });

  test("refreshed perception in the same window replaces cached marks", async () => {
    const refreshed = { ...fixture.after, frontWindow: fixture.before.frontWindow };
    const harness = createCaptureHarness(fixture.screen, pixels);
    await harness.capture(scenePerception(fixture.before));
    harness.expirePerception();
    const second = await harness.capture(scenePerception(refreshed));
    expect(harness.world.labels).toBe(2);
    expect(sceneOf(second)).toEqual(refreshed);
  });
});

describe("P0 masked-field thumbnail", () => {
  const fixture = fixtures["masked-thumbnail"];

  test("maskHostPasswordRects masks the field and leaves other pixels", () => {
    const { width, height } = fixture.screen;
    const pixels = solidPixels(fixture.screen, fixture.secretPixel);
    expect(maskHostPasswordRects(pixels, width, height, [fixture.field])).toBe(1);
    const inside = (fixture.field.y * width + fixture.field.x) * 4;
    expect([...pixels.subarray(inside, inside + 4)]).toEqual(fixture.maskPixel);
    expect([...pixels.subarray(0, 4)]).toEqual(fixture.secretPixel);
  });

  test("the full screenshot masks the password field", async () => {
    const { jpeg } = await captureMaskedField(fixture);
    expect(jpeg).toEqual(fixture.maskPixel);
  });

  test("the thumbnail masks the password field", async () => {
    const { thumb } = await captureMaskedField(fixture);
    expect(thumb).toEqual(fixture.maskPixel);
  });
});

describe("P0 helper privacy and unavailable OCR", () => {
  test("uncertain masking suppresses labels, text, elements and caches", () => {
    const source = captureSource();
    expect(source).toContain("passwordInfo.uncertain");
    expect(source).toMatch(/privacyUncertain|passwordInfo\.uncertain/);
    expect(source).toContain("lastPerception = null");
    expect(source).toContain("lastEncoded = null");
    expect(source).toContain("const marks = privacyUncertain ? [] : perception.marks");
    expect(source).toContain("withheld: privacyUncertain || !encoded.ok");
  });

  test("unavailable OCR still permits a native UIA read", () => {
    const source = readFileSync(new URL("./host-session.ts", import.meta.url), "utf8");
    expect(source).toContain('ocrStatus === "unavailable"');
    expect(source).toContain("rawElements");
  });
});
