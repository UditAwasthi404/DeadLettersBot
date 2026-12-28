import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ModelMessage } from "@agentos/shared";
import {
  learnedTokenCap,
  resetDecisionState,
  setInferenceDecisionClock,
} from "./decision-router.ts";
import {
  FallbackSession,
  defaultFirstEventTimeoutMs,
  isRetryableInferenceError,
  resetBenchedProviders,
} from "./fallback.ts";
import type { InferenceSession, InferenceStreamEvent } from "./session.ts";

const GROQ_413 =
  "Request too large for model `openai/gpt-oss-20b` in organization `org_01ke74kzvcfs8bzdmcv4e049ep` service tier `on_demand` on tokens per min (TPM): Limit 8000, Requested 11698, please reduce your message size and try again.";

function session(
  id: string,
  behavior: () => AsyncIterable<InferenceStreamEvent> | never,
  extra?: { model?: string; vision?: boolean; tools?: boolean },
): InferenceSession {
  return {
    providerId: id,
    purpose: "main",
    ...(extra?.model || extra?.vision !== undefined || extra?.tools !== undefined
      ? {
          spec: {
            model: extra.model,
            capabilities: {
              vision: extra.vision ?? true,
              tools: extra.tools ?? true,
              streaming: true,
            },
          },
        }
      : {}),
    streamComplete: async function* () {
      yield* behavior();
    },
  } as InferenceSession;
}

function messageOfTokens(tokens: number): ModelMessage {
  const overhead = JSON.stringify([{ role: "user", content: "" }]).length;
  const chars = Math.max(0, tokens * 4 - overhead);
  return { role: "user", content: "x".repeat(chars) };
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

  test("falls through on auth errors so the next provider can answer", () => {
    expect(isRetryableInferenceError({ status: 401, message: "unauthorized" })).toBe(true);
  });

  test("falls through on Groq 413 TPM request-too-large errors", () => {
    expect(isRetryableInferenceError({ status: 413, message: GROQ_413 })).toBe(true);
  });

  test("falls through when one provider rejects the request shape", () => {
    expect(
      isRetryableInferenceError({
        statusCode: 400,
        message: "Bad Request",
        responseBody: "Function call is missing a thought_signature in functionCall parts.",
      }),
    ).toBe(true);
  });

  test("does not fall through on abort", () => {
    expect(isRetryableInferenceError(Object.assign(new Error("x"), { name: "AbortError" }))).toBe(
      false,
    );
  });
});

describe("defaultFirstEventTimeoutMs", () => {
  test("waits less for the executor unless configured", () => {
    expect(defaultFirstEventTimeoutMs({}, "executor")).toBe(12_000);
    expect(defaultFirstEventTimeoutMs({}, "main")).toBe(60_000);
    expect(
      defaultFirstEventTimeoutMs({ INFERENCE_FIRST_EVENT_TIMEOUT_MS: "5000" }, "executor"),
    ).toBe(5_000);
  });
});

describe("FallbackSession", () => {
  const previousFreeTierCaps = process.env.INFERENCE_DISABLE_FREE_TIER_CAPS;
  beforeEach(() => resetBenchedProviders());
  afterEach(() => {
    resetDecisionState();
    setInferenceDecisionClock();
    if (previousFreeTierCaps === undefined) {
      process.env.INFERENCE_DISABLE_FREE_TIER_CAPS = "";
    } else {
      process.env.INFERENCE_DISABLE_FREE_TIER_CAPS = previousFreeTierCaps;
    }
  });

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

  test("moves past a silent provider and a rejecting one, then benches both", async () => {
    const calls: string[] = [];
    const nvidia = session("nvidia", async function* () {
      calls.push("nvidia");
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      yield { type: "token", delta: "late" };
    });
    const google = session("google", () => {
      calls.push("google");
      throw Object.assign(new Error("Bad Request"), { statusCode: 400 });
    });
    const xai = session("xai", async function* () {
      calls.push("xai");
      yield { type: "token", delta: "ok" };
    });
    const fb = new FallbackSession("executor", [nvidia, google, xai], 30);
    for (let k = 0; k < 2; k++) {
      for await (const _ of fb.streamComplete([{ role: "user", content: "hi" }])) {
      }
    }
    expect(calls).toEqual(["nvidia", "google", "xai", "xai"]);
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

  test("falls back on Groq 413 TPM errors and learns the 8k cap", async () => {
    process.env.INFERENCE_DISABLE_FREE_TIER_CAPS = "1";
    let groqCalls = 0;
    const groq = session(
      "groq",
      () => {
        groqCalls++;
        throw Object.assign(new Error(GROQ_413), { status: 413 });
      },
      { model: "openai/gpt-oss-20b", vision: false },
    );
    const nvidia = session(
      "nvidia",
      async function* () {
        yield { type: "token", delta: "ok" };
      },
      { model: "moonshotai/kimi-k3.1-pro", vision: true },
    );
    const fb = new FallbackSession("main", [groq, nvidia]);
    const first: string[] = [];
    for await (const ev of fb.streamComplete([messageOfTokens(11_698)])) {
      if (ev.type === "token") first.push(ev.delta);
    }
    expect(first).toEqual(["ok"]);
    expect(groqCalls).toBe(1);
    expect(learnedTokenCap("groq", "openai/gpt-oss-20b")).toBe(8_000);
    expect(fb.lastAnsweredBy).toBe("nvidia");

    groqCalls = 0;
    const large: string[] = [];
    for await (const ev of fb.streamComplete([messageOfTokens(10_000)])) {
      if (ev.type === "token") large.push(ev.delta);
    }
    expect(large).toEqual(["ok"]);
    expect(groqCalls).toBe(0);
    expect(fb.lastDecision?.selectedProviderId).toBe("nvidia");

    let smallGroqCalls = 0;
    const groqSmall = session(
      "groq",
      async function* () {
        smallGroqCalls++;
        yield { type: "token", delta: "tiny" };
      },
      { model: "openai/gpt-oss-20b", vision: false },
    );
    const fbSmall = new FallbackSession("summarization", [groqSmall, nvidia]);
    const small: string[] = [];
    for await (const ev of fbSmall.streamComplete([messageOfTokens(1_000)])) {
      if (ev.type === "token") small.push(ev.delta);
    }
    expect(small).toEqual(["tiny"]);
    expect(smallGroqCalls).toBe(1);
  });

  test("pre-flight skips Groq when the default free-tier TPM cap cannot fit", async () => {
    let groqCalls = 0;
    const groq = session(
      "groq",
      async function* () {
        groqCalls++;
        yield { type: "token", delta: "groq" };
      },
      { model: "openai/gpt-oss-20b", vision: false },
    );
    const nvidia = session(
      "nvidia",
      async function* () {
        yield { type: "token", delta: "nvidia" };
      },
      { model: "moonshotai/kimi-k3.1-pro", vision: true },
    );
    const fb = new FallbackSession("main", [groq, nvidia]);
    const out: string[] = [];
    for await (const ev of fb.streamComplete([messageOfTokens(11_698)])) {
      if (ev.type === "token") out.push(ev.delta);
    }
    expect(out).toEqual(["nvidia"]);
    expect(groqCalls).toBe(0);
  });

  test("skips non-vision providers when the request includes images", async () => {
    let groqCalls = 0;
    const groq = session(
      "groq",
      async function* () {
        groqCalls++;
        yield { type: "token", delta: "groq" };
      },
      { model: "openai/gpt-oss-20b", vision: false },
    );
    const google = session(
      "google",
      async function* () {
        yield { type: "token", delta: "seen" };
      },
      { model: "gemini-3.8-flash", vision: true },
    );
    const fb = new FallbackSession("main", [groq, google]);
    const out: string[] = [];
    for await (const ev of fb.streamComplete([
      {
        role: "user",
        content: "what is on screen?",
        images: [{ mediaType: "image/png", data: "cccc" }],
      },
    ])) {
      if (ev.type === "token") out.push(ev.delta);
    }
    expect(out).toEqual(["seen"]);
    expect(groqCalls).toBe(0);
  });

  test("still tries the only provider when pre-flight would filter it", async () => {
    let groqCalls = 0;
    const groq = session(
      "groq",
      async function* () {
        groqCalls++;
        yield { type: "token", delta: "only" };
      },
      { model: "openai/gpt-oss-20b", vision: false },
    );
    const fb = new FallbackSession("main", [groq]);
    const out: string[] = [];
    for await (const ev of fb.streamComplete([messageOfTokens(11_698)])) {
      if (ev.type === "token") out.push(ev.delta);
    }
    expect(out).toEqual(["only"]);
    expect(groqCalls).toBe(1);
  });

  test("benches a 429 provider briefly and a 401 provider longer", async () => {
    let now = 5_000_000;
    setInferenceDecisionClock(() => now);
    let groqCalls = 0;
    const groq = session("groq", () => {
      groqCalls++;
      throw Object.assign(new Error("rate limit"), { status: 429 });
    });
    const nvidia = session("nvidia", async function* () {
      yield { type: "token", delta: "ok" };
    });
    const fb = new FallbackSession("main", [groq, nvidia]);
    const ask = async () => {
      const out: string[] = [];
      for await (const ev of fb.streamComplete([{ role: "user", content: "hi" }])) {
        if (ev.type === "token") out.push(ev.delta);
      }
      return out;
    };
    expect(await ask()).toEqual(["ok"]);
    expect(groqCalls).toBe(1);
    expect(await ask()).toEqual(["ok"]);
    expect(groqCalls).toBe(1);

    now += 16_000;
    expect(await ask()).toEqual(["ok"]);
    expect(groqCalls).toBe(2);

    resetBenchedProviders();
    groqCalls = 0;
    const unauthorized = session("groq", () => {
      groqCalls++;
      throw Object.assign(new Error("unauthorized"), { status: 401 });
    });
    const authFb = new FallbackSession("main", [unauthorized, nvidia]);
    const askAuth = async () => {
      const out: string[] = [];
      for await (const ev of authFb.streamComplete([{ role: "user", content: "hi" }])) {
        if (ev.type === "token") out.push(ev.delta);
      }
      return out;
    };
    expect(await askAuth()).toEqual(["ok"]);
    now += 16_000;
    expect(await askAuth()).toEqual(["ok"]);
    expect(groqCalls).toBe(1);
    now += 5 * 60_000;
    expect(await askAuth()).toEqual(["ok"]);
    expect(groqCalls).toBe(2);
  });
});
