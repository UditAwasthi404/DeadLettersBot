import { describe, expect, test } from "bun:test";
import { computeFrameRmsAndZcr, createVadState, stepVadState } from "./voice-steer.ts";

describe("Client WebAudio VAD (RMS + ZCR)", () => {
  test("emits zero speech events on silence/high-ZCR hiss and detects real speech start/end", () => {
    const silence = new Float32Array(512);
    expect(computeFrameRmsAndZcr(silence)).toEqual({ rms: 0, zcr: 0 });

    // Alternating +/-0.1 has ZCR ~ 1.0 (white-noise hiss, rejected by maxVoiceZcr)
    const hiss = new Float32Array(512);
    for (let i = 0; i < hiss.length; i += 1) hiss[i] = i % 2 === 0 ? 0.1 : -0.1;
    const hissMetrics = computeFrameRmsAndZcr(hiss);
    expect(hissMetrics.zcr).toBeGreaterThan(0.9);

    let state = createVadState();
    expect(stepVadState(state, hissMetrics, 100).event).toBe("none");

    // Low-frequency voiced waveform (low ZCR, RMS > threshold)
    const voiced = new Float32Array(512);
    for (let i = 0; i < voiced.length; i += 1) {
      voiced[i] = Math.sin((2 * Math.PI * i) / 32) * 0.15;
    }
    const voicedMetrics = computeFrameRmsAndZcr(voiced);
    expect(voicedMetrics.rms).toBeGreaterThan(0.05);
    expect(voicedMetrics.zcr).toBeLessThan(0.15);

    state = stepVadState(state, voicedMetrics, 1_000).state;
    const started = stepVadState(state, voicedMetrics, 1_150);
    expect(started.event).toBe("speech_start");
    state = started.state;

    // Brief pause < hangoverMs stays speaking
    state = stepVadState(state, { rms: 0, zcr: 0 }, 1_300).state;
    expect(state.speaking).toBe(true);

    // Silence >= hangoverMs closes utterance cleanly
    const ended = stepVadState(state, { rms: 0, zcr: 0 }, 1_700);
    expect(ended.event).toBe("speech_end");
    expect(ended.durationMs).toBe(150);
  });
});
