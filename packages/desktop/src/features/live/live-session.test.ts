import { describe, expect, test } from "bun:test";
import { compositePointToDesktop, composeLiveFrame } from "./live-frame.ts";
import {
  initialLiveSession,
  liveCombinations,
  liveMayDispatch,
  reduceLiveSession,
} from "./live-session.ts";

describe("gemini live session", () => {
  test("covers all eight source combinations", () => {
    expect(liveCombinations()).toHaveLength(8);
  });

  test("guide cannot dispatch and a grok pin blocks gemini control", () => {
    let session = reduceLiveSession(initialLiveSession(true), {
      type: "preview",
      sources: { screen: true, camera: true, mic: true },
    });
    session = reduceLiveSession(session, { type: "start", control: true, controller: "gemini" });
    expect(session.phase).toBe("guide");
    expect(session.controller).toBe("grok");
    expect(liveMayDispatch(session)).toBe(false);
  });

  test("control starts only when Gemini is the chosen controller", () => {
    let session = reduceLiveSession(initialLiveSession(false), {
      type: "preview",
      sources: { screen: true, camera: false, mic: true },
    });
    session = reduceLiveSession(session, { type: "start", control: true, controller: "gemini" });
    expect(session.phase).toBe("control");
    expect(liveMayDispatch(session)).toBe(true);
  });

  test("takeover suspends dispatch and resume returns to guide", () => {
    let session = reduceLiveSession(initialLiveSession(false), {
      type: "preview",
      sources: { screen: true, camera: true, mic: true },
    });
    session = reduceLiveSession(session, { type: "start", control: true, controller: "gemini" });
    session = reduceLiveSession(session, { type: "takeover" });
    expect(session.phase).toBe("suspended");
    expect(liveMayDispatch(session)).toBe(false);
    session = reduceLiveSession(session, { type: "resume" });
    expect(session.phase).toBe("guide");
    expect(liveMayDispatch(session)).toBe(false);
  });

  test("source changes drop queued samples", () => {
    let session = reduceLiveSession(initialLiveSession(false), {
      type: "preview",
      sources: { screen: true, camera: false, mic: false },
    });
    session = reduceLiveSession(session, { type: "start", control: false, controller: "none" });
    session = reduceLiveSession(session, { type: "sample" });
    expect(session.queuedSamples).toBe(1);
    session = reduceLiveSession(session, { type: "source", sources: { screen: true, camera: true, mic: false } });
    expect(session.queuedSamples).toBe(0);
  });

  test("camera rail, label and padding are not desktop targets", () => {
    const frame = composeLiveFrame({ screen: true, camera: true });
    const desktop = { width: 1920, height: 1080, originX: -1920, originY: 0 };
    expect(compositePointToDesktop({ x: 0, y: 0 }, frame, desktop)).toEqual({ x: -1920, y: 0 });
    expect(compositePointToDesktop({ x: frame.screen.width - 1, y: frame.screen.height - 1 }, frame, desktop)).toEqual({
      x: -1,
      y: 1079,
    });
    expect(compositePointToDesktop({ x: frame.camera!.x + 4, y: frame.camera!.y + 4 }, frame, desktop)).toBeNull();
    expect(compositePointToDesktop({ x: frame.label!.x + 2, y: 2 }, frame, desktop)).toBeNull();
  });
});
