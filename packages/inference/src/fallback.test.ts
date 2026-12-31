import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ModelMessage } from "@agentos/shared";
import { z } from "zod";
import {
  learnedTokenCap,
  providerCooldownUntil,
  recordProviderFailure,
  resetDecisionState,
  setInferenceDecisionClock,
} from "./decision-router.ts";
import {
  FallbackSession,
  HOST_DECISION_DEFAULTS,
  HostDecisionCancelledError,
  type HostDecisionClock,
  type HostDecisionReport,
  HostDecisionTimeoutError,
  NoEligibleInferenceSessionError,
  createFallbackSession,
  defaultFirstEventTimeoutMs,
  hostDecisionFailure,
  isRetryableInferenceError,
  resetBenchedProviders,
  withHostDecisionDeadline,
} from "./fallback.ts";
import { resolveProviderSpec } from "./provider-spec.ts";
import { MockSession } from "./providers/mock.ts";
import { OllamaSession } from "./providers/ollama.ts";
import type { InferenceSession, InferenceStreamEvent, InferenceTool } from "./session.ts";

const GROQ_413 =
  "Request too large for model `openai/gpt-oss-20b` in organization `org_01ke74kzvcfs8bzdmcv4e049ep` service tier `on_demand` on tokens per min (TPM): Limit 8000, Requested 11698, please reduce your message size and try again.";

function session(
  id: string,
  behavior: (signal?: AbortSignal) => AsyncIterable<InferenceStreamEvent> | never,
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
    streamComplete: async function* (_messages, _tools, signal) {
      yield* behavior(signal);
    },
  } as InferenceSession;
}

function messageOfTokens(tokens: number): ModelMessage {
  const overhead = JSON.stringify([{ role: "user", content: "" }]).length;
  const chars = Math.max(0, tokens * 4 - overhead);
  return { role: "user", content: "x".repeat(chars) };
}

const IMAGE_TURN: ModelMessage[] = [
  {
    role: "user",
    content: "what is on screen?",
    images: [{ mediaType: "image/png", data: "cccc" }],
  },
];

async function collect(
  fb: InferenceSession,
  messages: ModelMessage[],
  signal?: AbortSignal,
): Promise<string[]> {
  const out: string[] = [];
  for await (const ev of fb.streamComplete(messages, undefined, signal)) {
    if (ev.type === "token") out.push(ev.delta);
  }
  return out;
}

function replying(id: string, model: string, vision = true): InferenceSession {
  return session(
    id,
    async function* () {
      yield { type: "token", delta: model };
    },
    { model, vision },
  );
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

  test("an aliased provider receives its canonical model override", () => {
    const fb = createFallbackSession(
      "main",
      [
        {
          id: "gemini",
          createSession: (_purpose, model) => replying("google", model ?? "fallback"),
        },
      ],
      { google: "chosen" },
    );
    expect(fb.sessionId).toBe("main[google:chosen@main]");
  });

  test("empty and usage-only streams fail before the first real answer", async () => {
    const usage = { promptTokens: 5, completionTokens: 0, totalTokens: 5 };
    const empty = session("empty", async function* () {});
    const accountingOnly = session("usage", async function* () {
      yield { type: "token", delta: "" };
      yield { type: "usage", usage };
    });
    const fb = new FallbackSession("main", [empty, accountingOnly, replying("xai", "actual")]);
    const events: InferenceStreamEvent[] = [];
    for await (const ev of fb.streamComplete([{ role: "user", content: "hello" }])) events.push(ev);
    expect(events).toEqual([{ type: "token", delta: "actual" }]);
    expect(fb.lastAnsweredBy).toBe("xai");
    expect(fb.lastAttempts.map(({ outcome }) => outcome)).toEqual(["failed", "failed", "answered"]);
    const only = new FallbackSession("main", [accountingOnly]);
    await expect(collect(only, [messageOfTokens(14)])).rejects.toThrow("no text or tool call");
    expect(only.lastAnsweredBy).toBeNull();
  });

  test("tool-only replies count and preserve usage delivered before the tool call", async () => {
    const usage = { promptTokens: 5, completionTokens: 2, totalTokens: 7 };
    const first = session("first", async function* () {
      yield { type: "usage", usage };
      yield { type: "toolCall", toolCall: { id: "tool-1", name: "Read", args: {} } };
    });
    const fb = new FallbackSession("main", [first, replying("xai", "backup")]);
    const events: string[] = [];
    for await (const ev of fb.streamComplete([messageOfTokens(5)])) events.push(ev.type);
    expect(events).toEqual(["usage", "toolCall"]);
    expect(fb.lastAnsweredSession).toMatchObject({ providerId: "first", usage });
  });

  test("breaking the consumer loop releases the underlying provider stream", async () => {
    let closed = false;
    const provider = session("first", async function* () {
      try {
        yield { type: "token", delta: "ok" };
      } finally {
        closed = true;
      }
    });
    const fb = new FallbackSession("main", [provider]);
    for await (const _ of fb.streamComplete([messageOfTokens(5)])) break;
    expect(closed).toBe(true);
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

  test("aborts the silent request before starting a fresh backup request", async () => {
    const caller = new AbortController();
    const calls: string[] = [];
    const silent = session("silent", async function* (signal) {
      calls.push("started");
      await new Promise<void>((_, reject) => {
        signal?.addEventListener("abort", () => {
          calls.push("aborted");
          reject(Object.assign(new Error("fetch aborted"), { name: "AbortError" }));
        });
      });
    });
    const backup = session("backup", async function* (signal) {
      calls.push(signal?.aborted ? "cancelled backup" : "backup");
      yield { type: "token", delta: "ok" };
    });
    const fb = new FallbackSession("main", [silent, backup], 20);
    expect(await collect(fb, [messageOfTokens(5)], caller.signal)).toEqual(["ok"]);
    expect(calls).toEqual(["started", "aborted", "backup"]);
    expect(caller.signal.aborted).toBe(false);
    expect(fb.lastAttempts.map((attempt) => attempt.outcome)).toEqual(["timeout", "answered"]);
  });

  test("caller cancellation stops the chain even when the SDK reports a transport error", async () => {
    const caller = new AbortController();
    let backups = 0;
    let stopped = false;
    const first = session("a", (signal) => {
      caller.abort(new Error("user stopped"));
      stopped = signal?.aborted === true;
      throw Object.assign(new Error("connection closed"), { status: 503 });
    });
    const backup = session("b", async function* () {
      backups++;
      yield { type: "token", delta: "backup" };
    });
    const fb = new FallbackSession("main", [first, backup]);
    await expect(collect(fb, [messageOfTokens(5)], caller.signal)).rejects.toThrow("user stopped");
    expect(stopped).toBe(true);
    expect(backups).toBe(0);
    expect(fb.lastAttempts).toEqual([]);
    expect(providerCooldownUntil("a")).toBe(0);
  });

  test("a cancelled factory session starts no requests, including after timeout overrides", async () => {
    const caller = new AbortController();
    let started = 0;
    const provider = session("a", async function* () {
      started++;
      yield { type: "token", delta: "late" };
    });
    const fb = createFallbackSession(
      "main",
      [{ id: "a", createSession: () => provider }],
      undefined,
      { abortSignal: caller.signal },
    );
    if (!(fb instanceof FallbackSession)) throw new Error("Expected a fallback session");
    const chain = fb.withFirstEventTimeout(100).withBackup(null, [], 50);
    caller.abort(new Error("cancelled before routing"));
    await expect(collect(chain, [messageOfTokens(5)])).rejects.toThrow("cancelled before routing");
    expect(started).toBe(0);
  });

  test("a caller can stop an unresponsive final provider after partial output", async () => {
    const caller = new AbortController();
    const stalled = session("a", async function* () {
      yield { type: "token", delta: "first" };
      await new Promise<void>(() => {});
    });
    const fb = new FallbackSession("main", [stalled]);
    const iterator = fb
      .streamComplete([messageOfTokens(5)], undefined, caller.signal)
      [Symbol.asyncIterator]();
    expect((await iterator.next()).value).toEqual({ type: "token", delta: "first" });
    const pending = iterator.next();
    caller.abort(new Error("stop streaming"));
    await expect(pending).rejects.toThrow("stop streaming");
    expect(fb.lastAttempts[0]?.outcome).toBe("answered");
    expect(providerCooldownUntil("a")).toBe(0);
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
    expect(fb.lastAttempts).toHaveLength(1);
    expect(fb.lastAttempts[0]).toMatchObject({
      providerId: "a",
      outcome: "failed",
      errorKind: "transient",
    });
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

  test("fails explicitly when no session in the chain is eligible", async () => {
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
    const failure = await collect(fb, [messageOfTokens(11_698)]).catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(NoEligibleInferenceSessionError);
    expect(isRetryableInferenceError(failure)).toBe(false);
    expect(groqCalls).toBe(0);
    expect(fb.lastDecision?.status).toBe("no_eligible_session");
    expect(fb.lastAttempts).toEqual([]);
    expect(fb.lastAnsweredBy).toBeNull();
  });

  test("reports missing vision when no session can accept images", async () => {
    const fb = new FallbackSession("main", [
      replying("groq", "openai/gpt-oss-20b", false),
      replying("ollama", "llama3.2", false),
    ]);
    await expect(collect(fb, IMAGE_TURN)).rejects.toThrow("Vision unavailable");
    expect(fb.lastAttempts).toEqual([]);
  });

  test("runs the eligible second model from the same provider", async () => {
    const fb = new FallbackSession("main", [
      replying("xai", "text-only", false),
      replying("xai", "grok-4.3"),
    ]);
    expect(await collect(fb, IMAGE_TURN)).toEqual(["grok-4.3"]);
    expect(fb.lastDecision?.selectedSessionId).toBe("xai:grok-4.3@main");
    expect(fb.lastAnsweredBy).toBe("xai");
    expect(fb.lastAnsweredSession).toMatchObject({
      sessionId: "xai:grok-4.3@main",
      providerId: "xai",
      model: "grok-4.3",
    });
  });

  test("withBackup keeps another model from the same provider", async () => {
    const head = new FallbackSession("summarization", [replying("xai", "grok-a")]);
    const backup = new FallbackSession("executor", [
      replying("xai", "grok-a"),
      replying("xai", "grok-b"),
    ]);
    const merged = head.withBackup(backup, [], 1_000);
    await collect(merged, [{ role: "user", content: "hi" }]);
    expect(merged.lastDecision?.rankedSessionIds).toEqual(["xai:grok-a@main", "xai:grok-b@main"]);
  });

  test("falls back to another model after a timeout and records the attempts", async () => {
    let silentCalls = 0;
    const silent = session(
      "xai",
      async function* () {
        silentCalls++;
        await new Promise((resolve) => setTimeout(resolve, 5_000));
        yield { type: "token", delta: "late" };
      },
      { model: "slow" },
    );
    const fb = new FallbackSession("main", [silent, replying("xai", "fast")], 30);
    expect(await collect(fb, [{ role: "user", content: "hi" }])).toEqual(["fast"]);
    expect(fb.lastAttempts.map((attempt) => [attempt.model, attempt.outcome])).toEqual([
      ["slow", "timeout"],
      ["fast", "answered"],
    ]);
    expect(fb.lastAttempts[0]?.latencyMs).toBeGreaterThanOrEqual(20);
    expect(fb.lastDecision?.responder?.model).toBe("fast");

    expect(await collect(fb, [{ role: "user", content: "hi" }])).toEqual(["fast"]);
    expect(silentCalls).toBe(1);
    expect(fb.lastDecision?.rankedSessionIds).toEqual(["xai:fast@main", "xai:slow@main"]);
  });

  test("still tries cooled sessions when every eligible session is cooling down", async () => {
    recordProviderFailure("xai", { status: 429, message: "rate limit" }, "grok-a");
    const fb = new FallbackSession("main", [
      replying("xai", "text-only", false),
      replying("xai", "grok-a"),
    ]);
    expect(await collect(fb, IMAGE_TURN)).toEqual(["grok-a"]);
    expect(fb.lastDecision?.status).toBe("cooldown_only");
    expect(fb.lastAttempts.map((attempt) => attempt.model)).toEqual(["grok-a"]);
  });

  test("keeps a mock-only chain working on the explicit mock path", async () => {
    const fb = new FallbackSession("main", [new MockSession("main")]);
    expect(await collect(fb, IMAGE_TURN)).toEqual(["Mock reply: what is on screen?"]);
    expect(fb.lastDecision?.status).toBe("mock");
    expect(fb.lastAnsweredSession?.usage?.totalTokens).toBeGreaterThan(0);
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

/** Manual monotonic clock. Timers fire in order as time advances. */
class FakeClock implements HostDecisionClock {
  time = 1_000;
  private timers: { at: number; run: () => void }[] = [];
  now = () => this.time;
  setTimer = (run: () => void, ms: number) => {
    const timer = { at: this.time + ms, run };
    this.timers.push(timer);
    return timer;
  };
  clearTimer = (handle: unknown) => {
    this.timers = this.timers.filter((timer) => timer !== handle);
  };
  nextDelay() {
    return Math.min(...this.timers.map((timer) => timer.at)) - this.time;
  }
  get pending() {
    return this.timers.length;
  }
  sleep(ms: number) {
    return new Promise<void>((resolve) => this.setTimer(resolve, ms));
  }
  async flush() {
    for (let i = 0; i < 200; i++) await Promise.resolve();
  }
  async advance(ms: number) {
    const end = this.time + ms;
    await this.flush();
    for (;;) {
      const next = [...this.timers].sort((a, b) => a.at - b.at)[0];
      if (!next || next.at > end) break;
      this.clearTimer(next);
      this.time = Math.max(this.time, next.at);
      next.run();
      await this.flush();
    }
    this.time = end;
    await this.flush();
  }
}

const ASK: ModelMessage[] = [{ role: "user", content: "click Save" }];
/** A provider that never answers. */
const forever = async function* (): AsyncGenerator<InferenceStreamEvent> {
  yield await new Promise<never>(() => {});
};
const token = (delta: string): InferenceStreamEvent => ({ type: "token", delta });
const call = (args: unknown = { action: "click" }): InferenceStreamEvent => ({
  type: "toolCall",
  toolCall: { id: "c1", name: "HostComputer", args: args as Record<string, unknown> },
});

function track(stream: AsyncIterable<InferenceStreamEvent>) {
  const state = { events: [] as InferenceStreamEvent[], error: undefined as unknown, done: false };
  const finished = (async () => {
    try {
      for await (const event of stream) state.events.push(event);
    } catch (error) {
      state.error = error;
    }
    state.done = true;
  })();
  return { state, finished };
}

function counted(id: string, calls: string[], events: InferenceStreamEvent[] = [token(id)]) {
  return session(
    id,
    async function* () {
      calls.push(id);
      yield* events;
    },
    { model: `${id}-model` },
  );
}

describe("host decision deadline", () => {
  let clock: FakeClock;
  beforeEach(() => {
    resetBenchedProviders();
    clock = new FakeClock();
  });
  afterEach(() => resetDecisionState());

  test("defaults are 12s to output, 8s idle and 30s total", () => {
    expect(HOST_DECISION_DEFAULTS).toEqual({
      firstOutputMs: 12_000,
      idleMs: 8_000,
      totalMs: 30_000,
    });
  });

  test("a silent only provider times out and its request is aborted", async () => {
    let seen: AbortSignal | undefined;
    const silent = session("a", async function* (signal) {
      seen = signal;
      yield* forever();
    });
    const bounded = withHostDecisionDeadline(new FallbackSession("main", [silent]), { clock });
    const run = track(bounded.streamComplete(ASK));
    await clock.advance(11_999);
    expect(run.state.done).toBe(false);
    await clock.advance(1);
    expect(run.state.done).toBe(true);
    expect(run.state.error).toBeInstanceOf(HostDecisionTimeoutError);
    expect((run.state.error as HostDecisionTimeoutError).reason).toBe("first_output");
    expect(seen?.aborted).toBe(true);
    expect(bounded.lastHostDecision).toMatchObject({
      outcome: "timeout",
      timeout: "first_output",
      firstUsableMs: null,
      elapsedMs: 12_000,
    });
    expect(bounded.lastHostDecision?.providerId).toBeUndefined();
    expect(clock.pending).toBe(0);
  });

  test("the last candidate of a chain is bounded too", async () => {
    const signals: AbortSignal[] = [];
    const silent = (id: string) =>
      session(id, async function* (signal) {
        if (signal) signals.push(signal);
        yield* forever();
      });
    const chain = new FallbackSession("main", [silent("a"), silent("b")]);
    const run = track(withHostDecisionDeadline(chain, { clock }).streamComplete(ASK));
    await clock.advance(12_000);
    expect(signals.map((s) => s.aborted)).toEqual([true, false]);
    await clock.advance(12_000);
    expect(run.state.done).toBe(true);
    expect(signals.map((s) => s.aborted)).toEqual([true, true]);
    expect(chain.lastAttempts.map((a) => a.outcome)).toEqual(["timeout", "timeout"]);
  });

  test("a long silent chain stops at the total deadline", async () => {
    const calls: string[] = [];
    const silent = (id: string) =>
      session(id, async function* () {
        calls.push(id);
        yield* forever();
      });
    const chain = new FallbackSession("main", ["a", "b", "c", "d"].map(silent));
    const run = track(withHostDecisionDeadline(chain, { clock }).streamComplete(ASK));
    await clock.advance(30_000);
    expect(run.state.done).toBe(true);
    expect((run.state.error as HostDecisionTimeoutError).reason).toBe("total");
    expect(calls).toEqual(["a", "b", "c"]);
  });

  test("a single non-fallback session is bounded and reports its model", async () => {
    const slow = session(
      "solo",
      async function* () {
        await clock.sleep(700);
        yield token("hi");
        await clock.sleep(300);
        yield call();
      },
      { model: "solo-1" },
    );
    const reports: HostDecisionReport[] = [];
    const bounded = withHostDecisionDeadline(slow, { clock, onReport: (r) => reports.push(r) });
    expect(bounded.providerId).toBe("solo");
    const run = track(bounded.streamComplete(ASK));
    await clock.advance(1_000);
    await run.finished;
    expect(run.state.events).toEqual([token("hi"), call()]);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      outcome: "completed",
      firstUsableMs: 700,
      elapsedMs: 1_000,
      providerId: "solo",
      model: "solo-1",
      sessionId: "solo:solo-1@main",
    });

    const stuck = withHostDecisionDeadline(
      session("stuck", async function* () {
        yield* forever();
      }),
      { clock },
    );
    const second = track(stuck.streamComplete(ASK));
    await clock.advance(12_000);
    expect(second.state.error).toBeInstanceOf(HostDecisionTimeoutError);
  });

  test("reports the provider that actually answered after fallback", async () => {
    const calls: string[] = [];
    const broken = session("a", () => {
      throw Object.assign(new Error("down"), { status: 503 });
    });
    const chain = new FallbackSession("main", [broken, counted("b", calls)]);
    const bounded = withHostDecisionDeadline(chain, { clock });
    expect(bounded).toBeInstanceOf(FallbackSession);
    expect(await collect(bounded, ASK)).toEqual(["b"]);
    expect(bounded.lastHostDecision).toMatchObject({ providerId: "b", model: "b-model" });
    expect(bounded.lastHostDecision?.attempts.map((a) => a.outcome)).toEqual([
      "failed",
      "answered",
    ]);
    expect(bounded.lastAnsweredBy).toBe("b");
    expect(chain.lastAnsweredBy).toBe("b");
  });

  test("a stall after the first token ends at the idle limit without switching", async () => {
    const calls: string[] = [];
    const stalls = session("a", async function* () {
      yield token("first");
      yield* forever();
    });
    const chain = new FallbackSession("main", [stalls, counted("b", calls)]);
    const run = track(withHostDecisionDeadline(chain, { clock }).streamComplete(ASK));
    await clock.advance(7_999);
    expect(run.state.done).toBe(false);
    await clock.advance(1);
    const error = run.state.error as HostDecisionTimeoutError;
    expect(error.reason).toBe("idle");
    expect(error.partialOutput).toBe(true);
    expect(calls).toEqual([]);
    expect(chain.lastAttempts).toHaveLength(1);
    expect(chain.lastAttempts[0]).toMatchObject({ outcome: "timeout", errorKind: "timeout" });
  });

  test("steady output is still cut off by the total deadline", async () => {
    const chatty = session("a", async function* () {
      for (;;) {
        yield token("x");
        await clock.sleep(5_000);
      }
    });
    const run = track(withHostDecisionDeadline(chatty, { clock }).streamComplete(ASK));
    await clock.advance(30_000);
    expect((run.state.error as HostDecisionTimeoutError).reason).toBe("total");
    expect(run.state.events).toHaveLength(6);
  });

  test("remaining turn time caps the decision and an exhausted budget starts nothing", async () => {
    const calls: string[] = [];
    const silent = session("a", async function* () {
      yield* forever();
    });
    const chain = new FallbackSession("main", [silent, counted("b", calls)]);
    const run = track(
      withHostDecisionDeadline(chain, { clock, remainingMs: 3_000 }).streamComplete(ASK),
    );
    await clock.advance(3_000);
    expect((run.state.error as HostDecisionTimeoutError).reason).toBe("budget");
    expect(providerCooldownUntil("a")).toBe(0);

    const empty = withHostDecisionDeadline(counted("c", calls), { clock, remainingMs: () => 0 });
    await expect(collect(empty, ASK)).rejects.toBeInstanceOf(HostDecisionTimeoutError);
    expect(empty.lastHostDecision).toMatchObject({ outcome: "timeout", timeout: "budget" });
    expect(calls).toEqual([]);
  });

  test("heartbeats are not progress before or after output", async () => {
    const usage = { promptTokens: 1, completionTokens: 0, totalTokens: 1 };
    const beat = { type: "heartbeat" } as unknown as InferenceStreamEvent;
    const before = session("a", async function* () {
      for (;;) {
        yield token("");
        yield token(" ");
        yield { type: "reasoning", delta: "" };
        yield { type: "usage", usage };
        yield beat;
        await clock.sleep(1_000);
      }
    });
    const first = track(
      withHostDecisionDeadline(new FallbackSession("main", [before]), { clock }).streamComplete(
        ASK,
      ),
    );
    await clock.advance(12_000);
    expect((first.state.error as HostDecisionTimeoutError).reason).toBe("first_output");
    expect(first.state.events).toEqual([]);

    const after = session("b", async function* () {
      yield token("hi");
      for (;;) {
        await clock.sleep(1_000);
        yield token("");
        yield { type: "usage", usage };
        yield beat;
      }
    });
    const second = track(withHostDecisionDeadline(after, { clock }).streamComplete(ASK));
    await clock.advance(8_000);
    expect((second.state.error as HostDecisionTimeoutError).reason).toBe("idle");
    expect(second.state.events.some((e) => (e.type as string) === "heartbeat")).toBe(false);
  });

  test("reasoning alone is not usable output, but keeps a started response alive", async () => {
    const calls: string[] = [];
    const thinker = session("a", async function* () {
      for (;;) {
        yield { type: "reasoning", delta: "hm" };
        await clock.sleep(2_000);
      }
    });
    const chain = new FallbackSession("main", [thinker, counted("b", calls)]);
    const first = track(withHostDecisionDeadline(chain, { clock }).streamComplete(ASK));
    await clock.advance(12_000);
    await first.finished;
    expect(first.state.events).toEqual([token("b")]);

    const steady = session("c", async function* () {
      yield { type: "reasoning", delta: "plan" };
      await clock.sleep(1_000);
      yield token("hi");
      for (let i = 0; i < 3; i++) {
        await clock.sleep(5_000);
        yield { type: "reasoning", delta: "more" };
      }
    });
    const bounded = withHostDecisionDeadline(steady, { clock });
    const second = track(bounded.streamComplete(ASK));
    await clock.advance(16_000);
    await second.finished;
    expect(second.state.error).toBeUndefined();
    expect(second.state.events[0]).toEqual({ type: "reasoning", delta: "plan" });
    expect(bounded.lastHostDecision?.firstUsableMs).toBe(1_000);
  });

  test("a timeout discards tool calls from the unfinished response", async () => {
    const calls: string[] = [];
    const stalls = session("a", async function* () {
      yield call();
      yield* forever();
    });
    const chain = new FallbackSession("main", [stalls, counted("b", calls)]);
    const run = track(withHostDecisionDeadline(chain, { clock }).streamComplete(ASK));
    await clock.advance(8_000);
    expect(run.state.events).toEqual([]);
    expect((run.state.error as HostDecisionTimeoutError).discardedToolCalls).toBe(1);
    expect(calls).toEqual([]);
  });

  test("partial tool JSON never escapes", async () => {
    const partial = session("a", async function* () {
      yield token("Clicking");
      yield call();
      yield call('{"action":"cli');
    });
    const bounded = withHostDecisionDeadline(partial, { clock });
    const run = track(bounded.streamComplete(ASK));
    await run.finished;
    expect(run.state.events).toEqual([token("Clicking")]);
    expect(run.state.error).toBeInstanceOf(Error);
    expect(bounded.lastHostDecision).toMatchObject({ outcome: "failed", discardedToolCalls: 2 });
  });

  test("output arriving after the deadline is dropped", async () => {
    let release = () => {};
    const late = session("a", async function* () {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      yield call();
    });
    const run = track(withHostDecisionDeadline(late, { clock }).streamComplete(ASK));
    await clock.flush();
    // The clock passes the limit before the timer callback gets to run.
    clock.time += 12_500;
    release();
    await run.finished;
    expect(run.state.events).toEqual([]);
    expect(run.state.error).toBeInstanceOf(HostDecisionTimeoutError);
  });

  test("cancellation during fallback is distinct and starts no further provider", async () => {
    const calls: string[] = [];
    const caller = new AbortController();
    const broken = session("a", () => {
      throw Object.assign(new Error("down"), { status: 503 });
    });
    const waiting = session("b", async function* () {
      calls.push("b");
      yield* forever();
    });
    const chain = new FallbackSession("main", [broken, waiting, counted("c", calls)]);
    const bounded = withHostDecisionDeadline(chain, { clock });
    const run = track(bounded.streamComplete(ASK, undefined, caller.signal));
    await clock.advance(2_000);
    caller.abort(new Error("user stopped"));
    await run.finished;
    expect(run.state.error).toBeInstanceOf(HostDecisionCancelledError);
    expect(hostDecisionFailure(run.state.error)).toBe("cancelled");
    expect(isRetryableInferenceError(run.state.error)).toBe(false);
    expect(bounded.lastHostDecision).toMatchObject({ outcome: "cancelled", elapsedMs: 2_000 });
    expect(calls).toEqual(["b"]);
    expect(providerCooldownUntil("b")).toBe(0);
    expect(clock.pending).toBe(0);
  });

  test("a provider failure is classified apart from cancellation and timeouts", async () => {
    const broken = session("a", () => {
      throw Object.assign(new Error("down"), { status: 503 });
    });
    const bounded = withHostDecisionDeadline(broken, { clock });
    const error = await collect(bounded, ASK).catch((err: unknown) => err);
    expect((error as Error).message).toBe("down");
    expect(hostDecisionFailure(error)).toBe("failed");
    expect(bounded.lastHostDecision?.outcome).toBe("failed");

    const outer = new AbortController();
    const waiting = withHostDecisionDeadline(
      session("b", async function* () {
        yield* forever();
      }),
      { clock },
    );
    const run = track(waiting.streamComplete(ASK, undefined, outer.signal));
    await clock.flush();
    outer.abort(new DOMException("expired", "TimeoutError"));
    await run.finished;
    expect(hostDecisionFailure(run.state.error)).toBe("timeout");
  });

  test("a healthy first provider is never switched", async () => {
    const calls: string[] = [];
    const chain = new FallbackSession("main", [counted("a", calls, [call()]), counted("b", calls)]);
    const run = track(withHostDecisionDeadline(chain, { clock }).streamComplete(ASK));
    await run.finished;
    expect(run.state.events).toEqual([call()]);
    expect(calls).toEqual(["a"]);
  });

  test("the deadline survives per-provider timeout overrides and per-call use", async () => {
    const calls: string[] = [];
    const silent = session("a", async function* () {
      yield* forever();
    });
    const chain = new FallbackSession("main", [silent, counted("b", calls)]);
    const bounded = withHostDecisionDeadline(chain, { clock });
    const brisk = bounded.withFirstEventTimeout(2_000);
    const run = track(brisk.streamComplete(ASK));
    await clock.advance(2_000);
    await run.finished;
    expect(run.state.events).toEqual([token("b")]);
    expect(bounded.lastHostDecision?.firstUsableMs).toBe(2_000);

    resetBenchedProviders();
    const direct = new FallbackSession("main", [silent]);
    const perCall = track(
      direct.streamComplete(ASK, undefined, undefined, { clock, firstOutputMs: 500 }),
    );
    await clock.advance(500);
    expect(perCall.state.error).toBeInstanceOf(HostDecisionTimeoutError);
  });

  test("wrapping leaves the original session unbounded", async () => {
    const slow = session("a", async function* () {
      await clock.sleep(60_000);
      yield token("eventually");
    });
    const chain = new FallbackSession("main", [slow]);
    withHostDecisionDeadline(chain, { clock });
    const run = track(chain.streamComplete(ASK));
    await clock.advance(60_000);
    await run.finished;
    expect(run.state.events).toEqual([token("eventually")]);
  });

  test("a chain hidden behind a lazy wrapper shares the deadline and reports its model", async () => {
    const calls: string[] = [];
    const silent = session("a", async function* () {
      yield* forever();
    });
    const chain = new FallbackSession("main", [silent, counted("b", calls)]);
    const lazy: InferenceSession = {
      purpose: "main",
      providerId: "deferred",
      async *streamComplete(messages, tools, signal) {
        await Promise.resolve();
        yield* chain.streamComplete(messages, tools, signal);
      },
    };
    const bounded = withHostDecisionDeadline(lazy, { clock });
    const run = track(bounded.streamComplete(ASK));
    await clock.advance(12_000);
    await clock.flush();
    expect(run.state.events).toEqual([token("b")]);
    expect(bounded.lastHostDecision).toMatchObject({
      outcome: "completed",
      firstUsableMs: 12_000,
      providerId: "b",
      model: "b-model",
    });
    expect(bounded.lastHostDecision?.attempts.map((a) => [a.providerId, a.outcome])).toEqual([
      ["a", "timeout"],
      ["b", "answered"],
    ]);
    expect(chain.lastAnsweredBy).toBe("b");
    expect(clock.pending).toBe(0);

    const stuck = new FallbackSession("main", [
      session("c", async function* () {
        yield call();
        yield* forever();
      }),
    ]);
    const hidden = withHostDecisionDeadline(
      {
        purpose: "main",
        providerId: "deferred",
        async *streamComplete(messages, tools, signal) {
          yield* stuck.streamComplete(messages, tools, signal);
        },
      },
      { clock },
    );
    const second = track(hidden.streamComplete(ASK));
    await clock.advance(8_000);
    await clock.flush();
    expect(second.state.events).toEqual([]);
    expect(second.state.error).toMatchObject({ reason: "idle", discardedToolCalls: 1 });
    expect(hidden.lastHostDecision).toMatchObject({
      outcome: "timeout",
      providerId: "c",
      discardedToolCalls: 1,
    });
    expect(clock.pending).toBe(0);
  });

  test("stopping early releases the stream and its timers", async () => {
    let seen: AbortSignal | undefined;
    const chatty = session("a", async function* (signal) {
      seen = signal;
      yield token("one");
      yield token("two");
    });
    const bounded = withHostDecisionDeadline(chatty, { clock });
    for await (const _ of bounded.streamComplete(ASK)) break;
    expect(seen?.aborted).toBe(true);
    expect(bounded.lastHostDecision?.outcome).toBe("stopped");
    expect(clock.pending).toBe(0);
  });
});

describe("host decision deadline over the provider wire", () => {
  const chunk = (delta: Record<string, unknown>, finish: string | null = null) =>
    `data: ${JSON.stringify({
      id: "c",
      object: "chat.completion.chunk",
      created: 1,
      model: "m",
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`;
  const toolStart = (args: string) =>
    chunk({
      role: "assistant",
      tool_calls: [
        { index: 0, id: "call_a", type: "function", function: { name: "lookup", arguments: args } },
      ],
    });
  const tools: InferenceTool[] = [
    { name: "lookup", description: "Look up", parameters: z.object({ q: z.string() }) },
  ];
  let server: ReturnType<typeof Bun.serve> | undefined;
  afterEach(() => {
    server?.stop(true);
    server = undefined;
  });

  function wire(parts: string[], close: boolean) {
    const state = { aborted: false };
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        request.signal.addEventListener("abort", () => {
          state.aborted = true;
        });
        const body = new ReadableStream({
          start(controller) {
            for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
            if (close) {
              controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
              controller.close();
            }
          },
          cancel() {
            state.aborted = true;
          },
        });
        return new Response(body, { headers: { "content-type": "text/event-stream" } });
      },
    });
    const spec = resolveProviderSpec(
      "ollama",
      { OLLAMA_MODEL: "m" },
      { purpose: "main", baseURL: `http://127.0.0.1:${server.port}/v1` },
    );
    return { state, provider: new OllamaSession("main", spec) };
  }

  test("a completed tool call passes through", async () => {
    const { provider } = wire([toolStart('{"q":"a"}'), chunk({}, "tool_calls")], true);
    const run = track(withHostDecisionDeadline(provider).streamComplete(ASK, tools));
    await run.finished;
    expect(run.state.error).toBeUndefined();
    expect(run.state.events.filter((e) => e.type === "toolCall")).toEqual([
      { type: "toolCall", toolCall: { id: "call_a", name: "lookup", args: { q: "a" } } },
    ]);
  });

  test("truncated tool JSON from the wire is rejected", async () => {
    const { provider } = wire([toolStart('{"q":"a'), chunk({}, "length")], true);
    const run = track(withHostDecisionDeadline(provider).streamComplete(ASK, tools));
    await run.finished;
    expect(run.state.events.filter((e) => e.type === "toolCall")).toEqual([]);
    expect(hostDecisionFailure(run.state.error)).toBe("failed");
  });

  test("a stall inside tool JSON times out and aborts the HTTP request", async () => {
    const { provider, state } = wire(
      [chunk({ role: "assistant", content: "Looking" }), toolStart('{"q":"a')],
      false,
    );
    const clock = new FakeClock();
    const bounded = withHostDecisionDeadline(provider, { clock });
    const run = track(bounded.streamComplete(ASK, tools));
    const until = Date.now() + 3_000;
    while (clock.nextDelay() !== 8_000 && Date.now() < until) await Bun.sleep(10);
    expect(clock.nextDelay()).toBe(8_000);
    await Bun.sleep(150);
    await clock.advance(8_000);
    await run.finished;
    expect(run.state.events).toEqual([token("Looking")]);
    const error = run.state.error as HostDecisionTimeoutError;
    expect(error.reason).toBe("idle");
    expect(error.discardedToolCalls).toBe(1);
    const closed = Date.now() + 2_000;
    while (!state.aborted && Date.now() < closed) await Bun.sleep(10);
    expect(state.aborted).toBe(true);
  });
});
