import { describe, expect, test } from "bun:test";
import {
  applyCoordinateProfile,
  coordinateProfile,
  coordinateProfileEnabled,
  modelPointToPixels,
} from "./host-coordinates.ts";

describe("host coordinate profiles", () => {
  test("stay off unless the flag is exactly 1", () => {
    expect(coordinateProfileEnabled({})).toBe(false);
    expect(coordinateProfileEnabled({ AGENTOS_HOST_COORD_PROFILE: "1" })).toBe(true);
  });

  test("uses pixels unless the model or override asks for 0-1000", () => {
    expect(coordinateProfile("grok-4.7")).toBe("pixels");
    expect(coordinateProfile("gemini-live-1")).toBe("normalized-1000");
    expect(coordinateProfile("gemini-live-1", "pixels")).toBe("pixels");
  });

  test("maps 1000 to the last pixel and leaves pixel points unchanged", () => {
    expect(modelPointToPixels(1000, 1000, 1280, 720, "normalized-1000")).toEqual({ x: 1279, y: 719 });
    expect(modelPointToPixels(0, 0, 1280, 720, "normalized-1000")).toEqual({ x: 0, y: 0 });
    expect(modelPointToPixels(40, 12, 1280, 720, "pixels")).toEqual({ x: 40, y: 12 });
  });

  test("leaves a step unchanged while the profile flag is off", () => {
    const step = { action: "click", x: 500, y: 500 };
    expect(applyCoordinateProfile(step, { imageWidth: 1280, imageHeight: 720 }, "gemini-live-1", {})).toEqual(step);
    expect(
      applyCoordinateProfile(step, { imageWidth: 1280, imageHeight: 720 }, "gemini-live-1", {
        AGENTOS_HOST_COORD_PROFILE: "1",
      }),
    ).toEqual({ action: "click", x: 640, y: 360 });
  });
});
