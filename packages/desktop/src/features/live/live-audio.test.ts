import { describe, expect, test } from "bun:test";
import { base64ToInt16, bytesToBase64, downsampleTo16k, pcmBytes } from "./live-audio.ts";

describe("live audio", () => {
  test("downsamples microphone samples to 16 kHz PCM", () => {
    const input = new Float32Array(48_000).fill(0.5);
    const pcm = downsampleTo16k(input, 48_000);
    expect(pcm.length).toBe(16_000);
    expect(pcm[0]).toBeGreaterThan(16_000);
  });

  test("round-trips PCM through base64", () => {
    const samples = new Int16Array([0, 1200, -1200]);
    const encoded = bytesToBase64(pcmBytes(samples));
    expect(Array.from(base64ToInt16(encoded))).toEqual([0, 1200, -1200]);
  });
});
