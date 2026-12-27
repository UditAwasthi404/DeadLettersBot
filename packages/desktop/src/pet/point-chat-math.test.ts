import { describe, expect, test } from "bun:test";
import { formatPointAndChatPrompt, logicalSelectionToPhysicalCrop } from "./point-chat-math.ts";

describe("Point & Chat mixed-DPI physical crop math", () => {
  test("converts logical drag coordinates at 150% scaleFactor to exact physical pixels", () => {
    const crop = logicalSelectionToPhysicalCrop(
      { x: 200, y: 120, width: 400, height: 300 },
      { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1.5 },
      { width: 2880, height: 1620 },
    );
    expect(crop).toEqual({ x: 300, y: 180, width: 600, height: 450 });
  });

  test("handles secondary monitor with negative display.bounds.x at 125% scaling", () => {
    const crop = logicalSelectionToPhysicalCrop(
      { x: -1400, y: 80, width: 320, height: 240 },
      { bounds: { x: -1536, y: 0, width: 1536, height: 864 }, scaleFactor: 1.25 },
      { width: 1920, height: 1080 },
    );
    expect(crop).toEqual({ x: 170, y: 100, width: 400, height: 300 });
  });

  test("normalizes reverse drag directions and clamps safely within physical image bounds", () => {
    const crop = logicalSelectionToPhysicalCrop(
      { x: 1900, y: 1050, width: 200, height: 200 },
      { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 2 },
      { width: 3840, height: 2160 },
    );
    expect(crop).toEqual({ x: 3800, y: 2100, width: 40, height: 60 });
  });

  test("formats active window metadata prefix cleanly", () => {
    const formatted = formatPointAndChatPrompt("Why is this chart spiking?", {
      app: "Microsoft Edge",
      title: "Grafana - Production Latency",
    });
    expect(formatted).toBe(
      "[Point & Chat | App: Microsoft Edge | Window: Grafana - Production Latency]\nWhy is this chart spiking?",
    );
  });
});
