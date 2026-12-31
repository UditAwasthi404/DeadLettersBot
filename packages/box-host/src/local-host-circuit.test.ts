import { afterEach, describe, expect, test } from "bun:test";
import { LocalHostExecutor, resetLocalHostCircuit } from "./local-host-executor.ts";

afterEach(() => resetLocalHostCircuit());

describe("local host circuit", () => {
  test("an offline model is probed once and then skipped", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      throw new Error("connect refused");
    }) as typeof fetch;
    const config = {
      model: "qwen-test",
      baseUrl: "http://127.0.0.1:9",
      timeoutMs: 200,
      contextTokens: 256,
    };
    const first = new LocalHostExecutor(config, "open notepad", fetchImpl);
    first.prewarm();
    await new Promise((resolve) => setTimeout(resolve, 30));
    const second = new LocalHostExecutor(config, "open notepad", fetchImpl);
    second.prewarm();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(calls).toBe(1);
  });
});
