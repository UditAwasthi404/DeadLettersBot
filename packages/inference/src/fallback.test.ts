import { beforeEach, describe, expect, test } from "bun:test";
import type { ModelMessage } from "@agentos/shared";
import { FallbackSession, isRetryableInferenceError, resetBenchedProviders } from "./fallback.ts";
import type { InferenceSession, InferenceStreamEvent } from "./session.ts";

function session(
  id: string,
  behavior: () => AsyncIterable<InferenceStreamEvent> | never,
): InferenceSession {
  return {
    providerId: id,
    purpose: "main",
    streamComplete: async function* () {
      yield* behavior();
    },
  };
}

describe("isRetryableInferenceError", () => {
  test("retries rate limits and 5xx", () => {
    expect(isRetryableInferenceError({ status: 429 })).toBe(true);
    expect(isRetryableInferenceError({ statusCode: 503 })).toBe(true);
    expect(isRetryableInferenceError({ message: "rate limit exceeded" })).toBe(true);
  });

  test("falls through when a provider's billing is exhausted", () => {
    expect(isRetryableInferenceError({ statusCode: 402, message: "Payment Required" })).toBe(true);
  });

  test("does not retry client auth errors", () => {
    expect(isRetryableInferenceError({ status: 401, message: "unauthorized" })).toBe(false);
  });
});

describe("FallbackSession", () => {
  beforeEach(() => resetBenchedProviders());

  test("falls through to secondary on 5xx before first token", async () => {
    const primary = session("a", () => {
      throw Object.assign(new Error("upstream"), { status: 503 });
    });
    const secondary = session("b", async function* () {
      yield { type: "token", delta: "ok" };
    });
    const fb = new FallbackSession("main", [primary, secondary]);
    const out: string[] = [];
    for await (const ev of fb.streamComplete([{ role: "user", content: "hi" }])) {
      if (ev.type === "token") out.push(ev.delta);
    }
    expect(out).toEqual(["ok"]);
  });

  test("falls through to secondary on rate limit before first token", async () => {
    const primary = session("a", () => {
      throw Object.assign(new Error("rate limit"), { status: 429 });
    });
    const secondary = session("b", async function* () {
      yield { type: "token", delta: "ok" };
    });
    const fb = new FallbackSession("main", [primary, secondary]);
    const msgs: ModelMessage[] = [{ role: "user", content: "hi" }];
    const out: string[] = [];
    for await (const ev of fb.streamComplete(msgs)) {
      if (ev.type === "token") out.push(ev.delta);
    }
    expect(out).toEqual(["ok"]);
  });

  test("moves on when a provider accepts the request and then stays silent", async () => {
    const silent = session("a", async function* () {
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      yield { type: "token", delta: "late" };
    });
    const secondary = session("b", async function* () {
      yield { type: "token", delta: "ok" };
    });
    const started = Date.now();
    const out: string[] = [];
    for await (const ev of new FallbackSession("main", [silent, secondary], 50).streamComplete([
      { role: "user", content: "hi" },
    ])) {
      if (ev.type === "token") out.push(ev.delta);
    }
    expect(out).toEqual(["ok"]);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  test("tries a provider that went silent last on the next request", async () => {
    let silentCalls = 0;
    const silent = session("a", async function* () {
      silentCalls++;
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      yield { type: "token", delta: "late" };
    });
    const secondary = session("b", async function* () {
      yield { type: "token", delta: "ok" };
    });
    const fb = new FallbackSession("main", [silent, secondary], 50);
    const ask = async () => {
      const out: string[] = [];
      for await (const ev of fb.streamComplete([{ role: "user", content: "hi" }])) {
        if (ev.type === "token") out.push(ev.delta);
      }
      return out;
    };
    expect(await ask()).toEqual(["ok"]);
    const started = Date.now();
    expect(await ask()).toEqual(["ok"]);
    expect(silentCalls).toBe(1);
    expect(Date.now() - started).toBeLessThan(40);
  });

  test("keeps a slow provider first when the one behind it fails too", async () => {
    const calls: string[] = [];
    const slow = session("a", async function* () {
      calls.push("a");
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      yield { type: "token", delta: "late" };
    });
    const broken = session("b", () => {
      calls.push("b");
      throw Object.assign(new Error("overloaded"), { status: 503 });
    });
    const fb = new FallbackSession("main", [slow, broken], 30);
    for (let k = 0; k < 2; k++) {
      await expect(
        (async () => {
          for await (const _ of fb.streamComplete([{ role: "user", content: "hi" }])) {
          }
        })(),
      ).rejects.toThrow("overloaded");
    }
    expect(calls).toEqual(["a", "b", "a", "b"]);
  });

  test("does not continue with another provider after a token was streamed", async () => {
    const primary = session("a", async function* () {
      yield { type: "token", delta: "partial" };
      throw Object.assign(new Error("overloaded"), { status: 503 });
    });
    const secondary = session("b", async function* () {
      yield { type: "token", delta: "other" };
    });
    const fb = new FallbackSession("main", [primary, secondary]);
    const out: string[] = [];
    let thrown: unknown;
    try {
      for await (const ev of fb.streamComplete([{ role: "user", content: "hi" }])) {
        if (ev.type === "token") out.push(ev.delta);
      }
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe("overloaded");
    expect(out).toEqual(["partial"]);
  });
});
