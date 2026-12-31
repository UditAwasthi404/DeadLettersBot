import { describe, expect, test } from "bun:test";
import { createCaptureHarness, scenePerception, solidPixels } from "../../../bench/p0-repro.ts";
import {
  type CachedCapture,
  type CaptureIdentity,
  type CaptureSemantics,
  HOST_CAPTURE_MASK_VERSION,
  applyCaptureRedaction,
  captureAccessibilityDigest,
  captureMaskDigest,
  capturePixelDigest,
  captureMaskUncertain,
  createCaptureIconReader,
  createGrabCooldown,
  pickCaptureSource,
  encodeRedactedCapture,
  encodedFrameReusable,
  passwordRectsFromElements,
  unmaskedVisualBoxes,
} from "./host-capture.ts";
import { type HostElement, maskHostPasswordRects } from "./host-computer.ts";

describe("local screen reading", () => {
  test("unchanged frames reuse labels, but a one-pixel edit refreshes labels and bytes", async () => {
    const size = { width: 320, height: 180 };
    const pixels = solidPixels(size, [90, 90, 90, 255]);
    const before = capturePixelDigest(pixels);
    const harness = createCaptureHarness(size, pixels);
    const scene = { frontWindow: "Notes", mark: "Open", screenText: "1" };
    const first = await harness.capture(scenePerception(scene));
    const next = await harness.capture(scenePerception(scene));
    expect(harness.world.labels).toBe(1);
    expect(next.jpeg).toBe(first.jpeg);
    expect(next.generation).toBe(first.generation + 1);
    pixels[4] = 200; // A pixel skipped by the previous sampled motion detector.
    const edited = await harness.capture(scenePerception({ ...scene, screenText: "2" }));
    expect(edited.hash).not.toBe(first.hash);
    expect(capturePixelDigest(pixels)).not.toBe(before);
    expect(harness.world.labels).toBe(2);
    expect(edited.jpeg[4]).toBe(200);
    expect(edited.screenText).toBe("2");
  });

  test("a UIA refresh reuses painted bytes only, preserving fresh accessibility data", async () => {
    const size = { width: 320, height: 180 };
    const harness = createCaptureHarness(size, solidPixels(size, [90, 90, 90, 255]));
    const scene = { frontWindow: "Notes", mark: "Open", screenText: "1" };
    const first = await harness.capture(scenePerception(scene));
    harness.expirePerception();
    const refreshed = scenePerception(scene);
    if (!refreshed.rawElements?.[0]) throw new Error("missing fixture control");
    refreshed.rawElements[0].enabled = false;
    const next = await harness.capture(refreshed);
    expect(next.jpeg).toBe(first.jpeg);
    expect(next.rawElements?.[0]?.enabled).toBe(false);
    expect(first.rawElements?.[0]?.enabled).toBe(true);
    expect(harness.world.labels).toBe(2);
  });

  test("a busy detector cannot delay a read or deliver icons for a different frame", async () => {
    const start = createCaptureIconReader<string>();
    let finish!: (value: string[]) => void;
    const slow = new Promise<string[]>((resolve) => {
      finish = resolve;
    });
    let calls = 0;
    const first = start(() => {
      calls++;
      return slow;
    });
    expect(await first(5)).toEqual([]);
    expect(
      await start(async () => {
        calls++;
        return ["queued"];
      })(5),
    ).toEqual([]);
    expect(calls).toBe(1);
    finish(["stale"]);
    await Bun.sleep(1);
    expect(await start(async () => ["fresh"])(50)).toEqual(["fresh"]);
    expect(
      await start(async () => {
        throw new Error("missing model");
      })(5),
    ).toEqual([]);
  });

  test("cached OCR is filtered using the fresh password mask, including partial overlaps", () => {
    const labels = [
      { left: 1, top: 10, w: 110, h: 8, text: "account and password" },
      { left: 1, top: 30, w: 60, h: 8, text: "Save" },
    ];
    const rects = [{ x: 109.8, y: 12, w: 20.5, h: 10 }];
    expect(unmaskedVisualBoxes(labels, { rects, uncertain: false })).toEqual([labels[1]]);
    expect(unmaskedVisualBoxes(labels, { rects, uncertain: true })).toEqual([]);
    expect(captureMaskDigest(rects)).not.toBe(
      captureMaskDigest([{ x: 109.1, y: 12, w: 20.5, h: 10 }]),
    );
  });
});

function element(name: string, patch: Partial<HostElement> = {}): HostElement {
  return {
    name,
    role: "Button",
    scope: "window",
    x: 10,
    y: 10,
    w: 40,
    h: 20,
    enabled: true,
    ...patch,
  };
}

function semantics(
  frontWindow: string,
  mark: string,
): CaptureSemantics<{ id: number; name: string }, HostElement> {
  return {
    marks: [{ id: 1, name: mark }],
    screenText: `${mark} text`,
    rawElements: [element(mark)],
    frontWindow,
  };
}

const identity: CaptureIdentity = {
  pixelHash: "pixels-a",
  surface: "host",
  frontWindow: "Invoices",
  width: 1280,
  height: 720,
  display: "primary",
  maskVersion: HOST_CAPTURE_MASK_VERSION,
  perceptionGeneration: 3,
  accessibilityDigest: "a11y-1",
};

function cached(): CachedCapture<ReturnType<typeof semantics>> {
  return { ...identity, semantics: semantics("Invoices", "Open") };
}

describe("encodedFrameReusable", () => {
  test("reuses image and semantics only when everything matches", () => {
    const previous = cached();
    const result = encodedFrameReusable({ previous, current: { ...identity } });
    expect(result.reuseImage).toBe(true);
    expect(result.reuseSemantics).toBe(true);
    expect(result.semantics).toBe(previous.semantics);
  });

  test("identical pixels with a different front window do not reuse semantic capture", () => {
    const refreshed = semantics("Mail", "Compose");
    const result = encodedFrameReusable({
      previous: cached(),
      current: { ...identity, frontWindow: "Mail" },
      refreshed,
    });
    expect(result.reuseSemantics).toBe(false);
    expect(result.reuseImage).toBe(false);
    expect(result.semantics).toBe(refreshed);
  });

  test("same surface, geometry and mask version reuse image bytes while refreshed perception replaces marks", () => {
    const refreshed = semantics("Invoices", "Close");
    const result = encodedFrameReusable({
      previous: cached(),
      current: { ...identity, perceptionGeneration: 4 },
      refreshed,
    });
    expect(result.reuseImage).toBe(true);
    expect(result.reuseSemantics).toBe(false);
    expect(result.semantics?.marks).toEqual([{ id: 1, name: "Close" }]);
    expect(result.semantics).toBe(refreshed);
  });

  test("a changed accessibility digest blocks semantic reuse only", () => {
    const result = encodedFrameReusable({
      previous: cached(),
      current: { ...identity, accessibilityDigest: "a11y-2" },
    });
    expect(result.reuseImage).toBe(true);
    expect(result.reuseSemantics).toBe(false);
    expect(result.semantics).toBeUndefined();
  });

  test("differing refreshed perception replaces cached marks even without a new generation", () => {
    const refreshed = semantics("Invoices", "Close");
    const result = encodedFrameReusable({
      previous: cached(),
      current: { ...identity },
      refreshed,
    });
    expect(result.reuseImage).toBe(true);
    expect(result.reuseSemantics).toBe(false);
    expect(result.semantics).toBe(refreshed);
  });

  test("missing perception generation or accessibility digest blocks semantic reuse", () => {
    const previous = { ...cached(), accessibilityDigest: undefined };
    const result = encodedFrameReusable({
      previous,
      current: { ...identity, accessibilityDigest: undefined },
    });
    expect(result.reuseImage).toBe(true);
    expect(result.reuseSemantics).toBe(false);
  });

  const changes: Array<[string, Partial<CaptureIdentity>]> = [
    ["pixel hash", { pixelHash: "pixels-b" }],
    ["surface", { surface: "vm" }],
    ["width", { width: 1024 }],
    ["height", { height: 768 }],
    ["display", { display: "secondary" }],
    ["mask version", { maskVersion: HOST_CAPTURE_MASK_VERSION + 1 }],
    ["mask digest", { maskDigest: "1,2,3,4" }],
  ];
  for (const [label, patch] of changes) {
    test(`a different ${label} blocks image reuse`, () => {
      const result = encodedFrameReusable({
        previous: cached(),
        current: { ...identity, ...patch },
      });
      expect(result.reuseImage).toBe(false);
      expect(result.reuseSemantics).toBe(false);
    });
  }

  test("a pixel fingerprint alone is not enough", () => {
    const bare = { pixelHash: "pixels-a" } as CaptureIdentity;
    const result = encodedFrameReusable({ previous: bare, current: { ...bare } });
    expect(result.reuseImage).toBe(false);
    expect(result.reuseSemantics).toBe(false);
  });

  test("no previous frame reuses nothing", () => {
    const refreshed = semantics("Invoices", "Open");
    expect(encodedFrameReusable({ previous: null, current: identity, refreshed })).toEqual({
      reuseImage: false,
      reuseSemantics: false,
      semantics: refreshed,
    });
  });
});

describe("captureAccessibilityDigest", () => {
  test("changes when a control moves and ignores password values", () => {
    const base = [element("Open")];
    expect(captureAccessibilityDigest(base)).toBe(captureAccessibilityDigest([element("Open")]));
    expect(captureAccessibilityDigest(base)).not.toBe(
      captureAccessibilityDigest([element("Open", { x: 50 })]),
    );
    const secret = element("Password", { role: "Edit", isPassword: true, value: "one" });
    expect(captureAccessibilityDigest([secret])).toBe(
      captureAccessibilityDigest([{ ...secret, value: "two" }]),
    );
  });
});

const display = { physicalX: 100, physicalY: 50, dipWidth: 200, dipHeight: 100, scaleFactor: 2 };

describe("passwordRectsFromElements", () => {
  test("scales password fields from physical pixels into the capture bitmap", () => {
    const found = passwordRectsFromElements(
      [
        element("Sign in"),
        element("Forgot password"),
        element("Secret", { role: "Edit", isPassword: true, x: 140, y: 70, w: 80, h: 40 }),
        element("Enter password", { role: "Edit", x: 100, y: 50, w: 40, h: 20 }),
      ],
      display,
      200,
      100,
    );
    expect(found.uncertain).toBe(false);
    expect(found.rects).toEqual([
      { x: 20, y: 10, w: 40, h: 20 },
      { x: 0, y: 0, w: 20, h: 10 },
    ]);
    expect(captureMaskDigest(found.rects)).toBe("0,0,20,10;20,10,40,20");
  });

  test("drops fields entirely on another display", () => {
    const found = passwordRectsFromElements(
      [element("Secret", { isPassword: true, x: 0, y: 0, w: 50, h: 20 })],
      display,
      200,
      100,
    );
    expect(found).toEqual({ rects: [], uncertain: false });
  });

  test("flags password-like elements without usable bounds", () => {
    for (const patch of [{ w: 0 }, { h: -1 }, { x: Number.NaN }, { y: undefined }]) {
      const found = passwordRectsFromElements(
        [{ name: "Password", role: "Edit", x: 120, y: 60, w: 40, h: 20, ...patch }],
        display,
        200,
        100,
      );
      expect(found.uncertain).toBe(true);
    }
  });
});

const W = 20;
const H = 10;
const field = { x: 4, y: 2, w: 6, h: 3 };

function bitmap(): Buffer {
  return Buffer.alloc(W * H * 4, 200);
}

function pixel(pixels: Uint8Array, x: number, y: number): number[] {
  const i = (y * W + x) * 4;
  return [...pixels.subarray(i, i + 4)];
}

describe("applyCaptureRedaction", () => {
  test("masks password rects and leaves other pixels", () => {
    const result = applyCaptureRedaction(bitmap(), W, H, [field], maskHostPasswordRects);
    if (!result.ok) throw new Error(result.reason);
    expect(result.masked).toBe(1);
    expect(result.maskVersion).toBe(HOST_CAPTURE_MASK_VERSION);
    expect(pixel(result.bitmap, 4, 2)).toEqual([18, 18, 18, 255]);
    expect(pixel(result.bitmap, 0, 0)).toEqual([200, 200, 200, 200]);
  });

  test("fails closed when masking is uncertain", () => {
    const uncertain = passwordRectsFromElements(
      [element("Password", { role: "Edit", isPassword: true, w: 0 })],
      display,
      W,
      H,
    );
    expect(applyCaptureRedaction(bitmap(), W, H, uncertain, maskHostPasswordRects).ok).toBe(false);
    expect(applyCaptureRedaction(bitmap(), W, H, [field], undefined).ok).toBe(false);
    expect(applyCaptureRedaction(bitmap(), W, H, [], null).ok).toBe(false);
    expect(applyCaptureRedaction(bitmap(), W, H, undefined, maskHostPasswordRects).ok).toBe(false);
    expect(
      applyCaptureRedaction(bitmap(), W, H, [{ x: 1, y: 1, w: 0, h: 2 }], maskHostPasswordRects).ok,
    ).toBe(false);
    expect(applyCaptureRedaction(bitmap(), W, H, [field], () => 0).ok).toBe(false);
    expect(
      applyCaptureRedaction(bitmap(), W, H, [field], () => {
        throw new Error("boom");
      }).ok,
    ).toBe(false);
    expect(applyCaptureRedaction(Buffer.alloc(4), W, H, [field], maskHostPasswordRects).ok).toBe(
      false,
    );
  });
});

describe("encodeRedactedCapture", () => {
  test("the thumbnail path masks before encoding", () => {
    const order: string[] = [];
    const result = encodeRedactedCapture({
      bitmap: bitmap(),
      width: W,
      height: H,
      rects: [field],
      maskFn: (pixels, width, height, rects) => {
        order.push("mask");
        return maskHostPasswordRects(pixels, width, height, rects);
      },
      encodeThumbnail: (pixels) => {
        order.push("thumbnail");
        return pixel(pixels, 5, 3);
      },
      encodeScreenshot: (pixels) => {
        order.push("screenshot");
        return pixel(pixels, 5, 3);
      },
    });
    expect(order).toEqual(["mask", "thumbnail", "screenshot"]);
    if (!result.ok) throw new Error(result.reason);
    expect(result.thumbnail).toEqual([18, 18, 18, 255]);
    expect(result.screenshot).toEqual([18, 18, 18, 255]);
  });

  test("an uncertain mask omits the output", () => {
    let encoded = 0;
    const rects = passwordRectsFromElements([{ name: "Passcode", role: "Edit" }], display, W, H);
    const result = encodeRedactedCapture({
      bitmap: bitmap(),
      width: W,
      height: H,
      rects,
      maskFn: maskHostPasswordRects,
      encodeThumbnail: () => {
        encoded += 1;
        return "thumb";
      },
      encodeScreenshot: () => {
        encoded += 1;
        return "jpeg";
      },
    });
    expect(result.ok).toBe(false);
    expect("thumbnail" in result).toBe(false);
    expect("screenshot" in result).toBe(false);
    expect(encoded).toBe(0);
  });
});

describe("privacy enumeration", () => {
  test("a password beyond the ranked listing still masks when mask enumeration is complete", () => {
    const ranked = Array.from({ length: 32 }, (_, index) => ({
      name: `Control ${index}`,
      role: "Button",
      x: 10,
      y: 10,
      w: 40,
      h: 16,
    }));
    const masks = [
      ...ranked,
      { name: "Password", role: "Edit", isPassword: true, x: 100, y: 50, w: 80, h: 20 },
    ];
    const fromRanked = passwordRectsFromElements(ranked, display, W, H);
    const fromMasks = passwordRectsFromElements(masks, display, W, H);
    expect(fromRanked.rects).toEqual([]);
    expect(fromMasks.uncertain).toBe(false);
    expect(fromMasks.rects.length).toBe(1);
  });

  test("a valid empty mask enumeration is certain and unmasked", () => {
    const found = passwordRectsFromElements([], display, W, H);
    expect(found).toEqual({ rects: [], uncertain: false });
  });

  test("mask enumeration failure is uncertain and suppresses pixels", () => {
    const found = passwordRectsFromElements(null, display, W, H);
    expect(found.uncertain).toBe(true);
    const encoded = encodeRedactedCapture({
      bitmap: new Uint8Array(W * H * 4),
      width: W,
      height: H,
      rects: found,
      maskFn: maskHostPasswordRects,
      encodeThumbnail: () => "thumb",
      encodeScreenshot: () => "jpeg",
    });
    expect(encoded.ok).toBe(false);
  });
});

describe("deliberate omission", () => {
  const run = (extra: Record<string, unknown>, rects: any = [field]) => {
    const calls = { thumb: 0, shot: 0 };
    const result = encodeRedactedCapture({
      bitmap: bitmap(),
      width: W,
      height: H,
      rects,
      maskFn: maskHostPasswordRects,
      encodeThumbnail: () => {
        calls.thumb += 1;
        return "thumb";
      },
      encodeScreenshot: () => {
        calls.shot += 1;
        return "jpeg";
      },
      ...extra,
    });
    return { calls, result };
  };

  test("distinguishes present, omitted and withheld", () => {
    expect(run({}).result.pixels).toBe("present");
    const omitted = run({ omit: true });
    expect(omitted.result.ok).toBe(true);
    expect(omitted.result.pixels).toBe("omitted");
    expect(omitted.calls).toEqual({ thumb: 0, shot: 0 });
    const withheld = run({ omit: true }, { rects: [], uncertain: true });
    expect(withheld.result.ok).toBe(false);
    expect(withheld.result.pixels).toBe("withheld");
    expect(withheld.calls).toEqual({ thumb: 0, shot: 0 });
  });

  test("a hidden preview encodes no thumbnail", () => {
    const hidden = run({ thumbnailConsumer: false });
    expect(hidden.calls).toEqual({ thumb: 0, shot: 1 });
    expect(hidden.result.ok && hidden.result.thumbnail).toBeUndefined();
    expect(run({ thumbnailConsumer: true }).calls).toEqual({ thumb: 1, shot: 1 });
  });
});

describe("capture source selection", () => {
  test("only a unique display match is accepted", () => {
    const a = { display_id: "1" };
    const b = { display_id: "2" };
    expect(pickCaptureSource([b, a], "1", 2)).toBe(a);
    expect(pickCaptureSource([b], "1", 2)).toBeNull();
    expect(pickCaptureSource([b], "1", 1)).toBeNull();
    expect(pickCaptureSource([a, { display_id: "1" }], "1", 2)).toBeNull();
    expect(pickCaptureSource([], "1", 1)).toBeNull();
  });

  test("one anonymous source is accepted only on a single-display machine", () => {
    const only = { display_id: "" };
    expect(pickCaptureSource([only], "1", 1)).toBe(only);
    expect(pickCaptureSource([only], "1", 2)).toBeNull();
    expect(pickCaptureSource([only, { display_id: "" }], "1", 1)).toBeNull();
  });
});

describe("grab cooldown", () => {
  test("cools down after repeated failures and probes for recovery", () => {
    let now = 0;
    const gate = createGrabCooldown({ threshold: 3, baseMs: 1000, maxMs: 3000, now: () => now });
    for (let i = 0; i < 3; i++) {
      expect(gate.allow()).toBe(true);
      gate.fail();
    }
    expect(gate.allow()).toBe(false);
    now = 1000;
    expect(gate.allow()).toBe(true);
    expect(gate.allow()).toBe(false);
    gate.fail();
    now = 2500;
    expect(gate.allow()).toBe(false);
    now = 3000;
    expect(gate.allow()).toBe(true);
    gate.fail();
    now = 6000;
    expect(gate.allow()).toBe(true);
    gate.succeed();
    expect(gate.allow()).toBe(true);
    expect(gate.healthy()).toBe(true);
  });
});

describe("mask status and identity keys", () => {
  test("truncated masks are uncertain", () => {
    for (const status of ["truncated", "failed", "timeout", "unavailable"]) {
      expect(captureMaskUncertain(status)).toBe(true);
    }
    expect(captureMaskUncertain("complete")).toBe(false);
    expect(captureMaskUncertain("empty")).toBe(false);
    expect(captureMaskUncertain(undefined)).toBe(false);
  });

  test("a different target key blocks reuse", () => {
    const previous = { ...cached(), target: "tok-a" };
    expect(encodedFrameReusable({ previous, current: { ...identity, target: "tok-a" } }).reuseImage).toBe(true);
    expect(encodedFrameReusable({ previous, current: { ...identity, target: "tok-b" } }).reuseImage).toBe(false);
  });

  test("selection and expansion change the accessibility digest", () => {
    const tab = element("Home", { role: "TabItem" });
    expect(captureAccessibilityDigest([{ ...tab, selected: true }])).not.toBe(
      captureAccessibilityDigest([{ ...tab, selected: false }]),
    );
  });
});
