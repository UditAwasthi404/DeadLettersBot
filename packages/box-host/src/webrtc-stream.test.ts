import { describe, expect, test } from "bun:test";
import { type RingBufferFrame, selectFreshRingFrame } from "@agentos/tools";

interface StreamSidecarModule {
  FFMPEG_CGROUP_SAFE_ARGS: string[];
  selectTargetFps: (nowMs: number, lastDamageAtMs: number) => number;
  isRingFrameFresh: (
    ringFrame: RingBufferFrame | null,
    preActionDamageSeq: number,
    actionDoneAtMs: number,
  ) => boolean;
}

describe("Phase 4A cgroup-safe WebRTC stream sidecar & damageSeq ring buffer", () => {
  test("caps ffmpeg to 1 thread ultrafast zerolatency within 2GB cgroup budget", async () => {
    const mod = (await import(
      new URL("../../../infra/docker/agentos-stream.mjs", import.meta.url).href
    )) as StreamSidecarModule;
    expect(mod.FFMPEG_CGROUP_SAFE_ARGS).toContain("-threads");
    expect(mod.FFMPEG_CGROUP_SAFE_ARGS[mod.FFMPEG_CGROUP_SAFE_ARGS.indexOf("-threads") + 1]).toBe(
      "1",
    );
    expect(mod.FFMPEG_CGROUP_SAFE_ARGS).toContain("ultrafast");
    expect(mod.FFMPEG_CGROUP_SAFE_ARGS).toContain("zerolatency");
    expect(mod.FFMPEG_CGROUP_SAFE_ARGS).toContain("800k");
  });

  test("throttles capture from 20 fps during active damage to 4 fps when idle > 1s", async () => {
    const mod = (await import(
      new URL("../../../infra/docker/agentos-stream.mjs", import.meta.url).href
    )) as StreamSidecarModule;
    expect(mod.selectTargetFps(10_500, 10_000)).toBe(20);
    expect(mod.selectTargetFps(11_000, 10_000)).toBe(20);
    expect(mod.selectTargetFps(11_001, 10_000)).toBe(4);
  });

  test("enforces monotonic damageSeq > preActionDamageSeq and capturedAtMs >= actionDoneAtMs", async () => {
    const mod = (await import(
      new URL("../../../infra/docker/agentos-stream.mjs", import.meta.url).href
    )) as StreamSidecarModule;
    const staleSeq: RingBufferFrame = {
      damageSeq: 5,
      capturedAtMs: 2_000,
      bytes: 120,
      jpegBase64: "AAA",
    };
    const staleTime: RingBufferFrame = {
      damageSeq: 6,
      capturedAtMs: 1_999,
      bytes: 120,
      jpegBase64: "BBB",
    };
    const freshFrame: RingBufferFrame = {
      damageSeq: 6,
      capturedAtMs: 2_005,
      bytes: 120,
      jpegBase64: "CCC",
    };

    expect(mod.isRingFrameFresh(staleSeq, 5, 2_000)).toBe(false);
    expect(mod.isRingFrameFresh(staleTime, 5, 2_000)).toBe(false);
    expect(mod.isRingFrameFresh(freshFrame, 5, 2_000)).toBe(true);

    expect(selectFreshRingFrame(staleSeq, 5, 2_000)).toBeNull();
    expect(selectFreshRingFrame(staleTime, 5, 2_000)).toBeNull();
    expect(selectFreshRingFrame(freshFrame, 5, 2_000)).toEqual({ data: "CCC", bytes: 3 });
  });
});
