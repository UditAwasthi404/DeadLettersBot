import { describe, expect, test } from "bun:test";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  type IconDetectorOptions,
  createIconDetector,
  findPythonAsync,
  pythonWorksAsync,
} from "./host-icons.ts";

type Msg = Record<string, any>;

class FakeProc extends EventEmitter {
  killed = false;
  sent: Msg[] = [];
  stdout = Object.assign(new EventEmitter(), { setEncoding() {} });
  stderr = Object.assign(new EventEmitter(), { setEncoding() {} });
  stdin = Object.assign(new EventEmitter(), {
    write: (line: string) => {
      this.sent.push(JSON.parse(line));
      return true;
    },
  });
  line(msg: Msg) {
    this.stdout.emit("data", `${JSON.stringify(msg)}\n`);
  }
  kill() {
    this.killed = true;
    return true;
  }
}

const asChild = (proc: FakeProc) => proc as unknown as ChildProcessWithoutNullStreams;
const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));
const BOX = { left: 1, top: 2, w: 10, h: 10, score: 0.9 };

function missing() {
  const proc = new FakeProc();
  queueMicrotask(() => proc.emit("error", new Error("ENOENT")));
  return asChild(proc);
}

function harness(options: IconDetectorOptions = {}, autoReady = true) {
  const workers: FakeProc[] = [];
  const state = { probes: 0 };
  const detector = createIconDetector("unused-icon-detector", {
    findPython: async () => {
      state.probes += 1;
      return { command: "fake-python", args: [] };
    },
    ensureModel: async () => true,
    spawn: () => {
      const proc = new FakeProc();
      workers.push(proc);
      if (autoReady) queueMicrotask(() => proc.line({ ready: true, gpu: "fake" }));
      return asChild(proc);
    },
    detectTimeoutMs: 60,
    restartCooldownMs: 0,
    ...options,
  });
  return { detector, workers, state };
}

describe("icon detector startup", () => {
  test("a missing Python candidate fails asynchronously without a 15s sync probe", async () => {
    const started = Date.now();
    const ok = await pythonWorksAsync("definitely-missing-python-dlb", [], 4_000, {
      spawn: missing,
    });
    expect(ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  test("findPythonAsync returns null when no candidate works", async () => {
    const found = await findPythonAsync([{ command: "definitely-missing-python-dlb", args: [] }], {
      spawn: missing,
    });
    expect(found).toBeNull();
  });

  test("cancelling a probe kills it and skips later candidates", async () => {
    const probes: FakeProc[] = [];
    const controller = new AbortController();
    const found = findPythonAsync(
      [
        { command: "a", args: [] },
        { command: "b", args: [] },
      ],
      {
        signal: controller.signal,
        spawn: () => {
          const proc = new FakeProc();
          probes.push(proc);
          return asChild(proc);
        },
      },
    );
    await tick();
    controller.abort();
    expect(await found).toBeNull();
    expect(probes).toHaveLength(1);
    expect(probes[0]?.killed).toBe(true);
  });

  test("stop cancels an in-flight probe and never starts a worker", async () => {
    let signal: AbortSignal | undefined;
    let finish: (value: { command: string; args: string[] }) => void = () => {};
    const { detector, workers } = harness({
      findPython: (s) => {
        signal = s;
        return new Promise((resolve) => {
          finish = resolve;
        });
      },
    });
    detector.warmup();
    await tick();
    detector.stop();
    expect(signal?.aborted).toBe(true);
    finish({ command: "fake", args: [] });
    await tick();
    expect(workers).toHaveLength(0);
  });

  test("an unready detector skips icons for this frame", async () => {
    const { detector, workers } = harness({}, false);
    expect(await detector.detect("missing.jpg")).toEqual([]);
    await tick();
    expect(await detector.detect("missing.jpg")).toEqual([]);
    expect(workers[0]?.sent).toHaveLength(0);
    detector.stop();
  });

  test("one warmup per generation", async () => {
    const { detector, workers } = harness();
    detector.warmup();
    detector.warmup();
    await tick();
    detector.warmup();
    await tick();
    expect(workers).toHaveLength(1);
    detector.stop();
    detector.warmup();
    detector.warmup();
    await tick();
    expect(workers).toHaveLength(2);
    detector.stop();
  });

  test("a failed warmup is not retried in the same generation", async () => {
    let attempts = 0;
    const { detector } = harness({
      ensureModel: async () => {
        attempts += 1;
        return false;
      },
    });
    detector.warmup();
    await tick();
    detector.warmup();
    await tick();
    expect(attempts).toBe(1);
    detector.stop();
  });

  test("a worker that never becomes ready is killed", async () => {
    const { detector, workers } = harness({ startupTimeoutMs: 20 }, false);
    detector.warmup();
    await tick(50);
    expect(workers[0]?.killed).toBe(true);
    detector.stop();
  });
});

describe("icon detection", () => {
  test("returns boxes for the matching capture", async () => {
    const { detector, workers } = harness();
    detector.warmup();
    await tick();
    const pending = detector.detect("a.bgra", { width: 4, height: 4 }, "cap-1");
    const msg = workers[0]?.sent[0] as Msg;
    expect(msg).toMatchObject({ path: "a.bgra", raw: [4, 4], captureId: "cap-1" });
    workers[0]?.line({ id: msg.id, captureId: "cap-1", boxes: [BOX] });
    expect(await pending).toEqual([BOX]);
    detector.stop();
  });

  test("a stalled worker is retired and replaced", async () => {
    const { detector, workers } = harness({ detectTimeoutMs: 20 });
    detector.warmup();
    await tick();
    expect(await detector.detect("a.jpg")).toEqual([]);
    expect(workers[0]?.killed).toBe(true);
    await detector.detect("b.jpg");
    await tick();
    expect(workers).toHaveLength(2);
    workers[0]?.emit("exit", 1);
    const pending = detector.detect("c.jpg", undefined, 3);
    const msg = workers[1]?.sent.at(-1) as Msg;
    workers[1]?.line({ id: msg.id, captureId: msg.captureId, boxes: [BOX] });
    expect(await pending).toEqual([BOX]);
    detector.stop();
  });

  test("late detections for an older capture are discarded", async () => {
    const { detector, workers } = harness({ detectTimeoutMs: 500 });
    detector.warmup();
    await tick();
    const old = detector.detect("a.jpg", undefined, 1);
    const fresh = detector.detect("b.jpg", undefined, 2);
    const [a, b] = workers[0]?.sent as [Msg, Msg];
    workers[0]?.line({ id: a.id, captureId: a.captureId, boxes: [BOX] });
    expect(await old).toEqual([]);
    workers[0]?.line({ id: b.id, captureId: b.captureId, boxes: [BOX] });
    expect(await fresh).toEqual([BOX]);
    detector.stop();
  });

  test("a reply tagged with another capture is discarded", async () => {
    const { detector, workers } = harness({ detectTimeoutMs: 500 });
    detector.warmup();
    await tick();
    const pending = detector.detect("a.jpg", undefined, "cap-2");
    const msg = workers[0]?.sent[0] as Msg;
    workers[0]?.line({ id: msg.id, captureId: "cap-1", boxes: [BOX] });
    expect(await pending).toEqual([]);
    detector.stop();
  });

  test("stop settles pending detections", async () => {
    const { detector } = harness({ detectTimeoutMs: 5_000 });
    detector.warmup();
    await tick();
    const pending = detector.detect("a.jpg");
    detector.stop();
    expect(await pending).toEqual([]);
  });
});
