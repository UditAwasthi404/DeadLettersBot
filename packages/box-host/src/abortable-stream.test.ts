import { describe, expect, test } from "bun:test";
import { untilAborted } from "./abortable-stream.ts";

async function* tokens(count: number, delayMs = 0) {
  for (let index = 0; index < count; index += 1) {
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    yield index;
  }
}

describe("untilAborted", () => {
  test("passes every value through when not aborted", async () => {
    const seen: number[] = [];
    for await (const value of untilAborted(tokens(3), new AbortController().signal))
      seen.push(value);
    expect(seen).toEqual([0, 1, 2]);
  });

  test("stops after the value during which the signal aborted", async () => {
    const controller = new AbortController();
    const seen: number[] = [];
    for await (const value of untilAborted(tokens(10), controller.signal)) {
      seen.push(value);
      if (value === 1) controller.abort();
    }
    expect(seen).toEqual([0, 1]);
  });

  test("abandons a stream that is still waiting for its first value", async () => {
    const controller = new AbortController();
    async function* silent() {
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      yield 1;
    }
    setTimeout(() => controller.abort(), 20);
    const started = Date.now();
    const seen: number[] = [];
    for await (const value of untilAborted(silent(), controller.signal)) seen.push(value);
    expect(seen).toEqual([]);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  test("yields nothing when already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const seen: number[] = [];
    for await (const value of untilAborted(tokens(3), controller.signal)) seen.push(value);
    expect(seen).toEqual([]);
  });
});
