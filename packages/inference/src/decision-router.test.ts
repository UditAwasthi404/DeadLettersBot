import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ModelMessage } from "@agentos/shared";
import { z } from "zod";
import {
  DEFAULT_ANSWER_RESERVE_TOKENS,
  DecisionRouter,
  candidateFromSession,
  classifyInferenceError,
  decideInferenceRoute,
  estimateInferenceRequestTokens,
  learnedTokenCap,
  parseLearnedTokenLimit,
  recordLearnedTokenCap,
  recordProviderFailure,
  resetDecisionState,
  resolveProviderLimits,
  setInferenceDecisionClock,
} from "./decision-router.ts";
import { MockSession } from "./providers/mock.ts";
import { OllamaSession } from "./providers/ollama.ts";
import { resolveProviderSpec } from "./provider-spec.ts";
import { type InferenceTool, inferenceSessionId } from "./session.ts";

const GROQ_413 =
  "Request too large for model `openai/gpt-oss-20b` in organization `org_01ke74kzvcfs8bzdmcv4e049ep` service tier `on_demand` on tokens per min (TPM): Limit 8000, Requested 11698, please reduce your message size and try again.";

function messageOfTokens(tokens: number): ModelMessage {
  const overhead = JSON.stringify([{ role: "user", content: "" }]).length;
  const chars = Math.max(0, tokens * 4 - overhead);
  return { role: "user", content: "x".repeat(chars) };
}

describe("token estimation and catalog", () => {
  test("counts messages, tool schemas, and images", () => {
    const tools: InferenceTool[] = [
      {
        name: "Computer",
        description: "Click and type on the desktop",
        parameters: z.object({ action: z.string(), x: z.number(), y: z.number() }),
      },
    ];
    const textOnly = estimateInferenceRequestTokens([{ role: "user", content: "hello world" }]);
    const withTools = estimateInferenceRequestTokens(
      [{ role: "user", content: "hello world" }],
      tools,
    );
    const withImage = estimateInferenceRequestTokens([
      {
        role: "user",
        content: "what is on screen?",
        images: [{ mediaType: "image/png", data: "aaaa" }],
      },
    ]);
    expect(textOnly.needsVision).toBe(false);
    expect(textOnly.needsTools).toBe(false);
    expect(withTools.needsTools).toBe(true);
    expect(withTools.toolTokens).toBeGreaterThan(0);
    expect(withTools.total).toBeGreaterThan(textOnly.total);
    expect(withImage.needsVision).toBe(true);
    expect(withImage.imageCount).toBe(1);
    expect(withImage.imageTokens).toBe(1_600);
    expect(withImage.total).toBeGreaterThan(textOnly.total);
    expect(textOnly.answerTokens).toBe(DEFAULT_ANSWER_RESERVE_TOKENS);
    expect(textOnly.total).toBe(textOnly.messageTokens + DEFAULT_ANSWER_RESERVE_TOKENS);
  });

  test("gives Groq a conservative free-tier TPM cap unless overridden", () => {
    expect(resolveProviderLimits("groq", "openai/gpt-oss-20b", {}).tpmLimit).toBe(8_000);
    expect(
      resolveProviderLimits("groq", "openai/gpt-oss-20b", { GROQ_TPM_LIMIT: "30000" }).tpmLimit,
    ).toBe(30_000);
    expect(
      resolveProviderLimits("groq", "openai/gpt-oss-20b", { GROQ_TPM_LIMIT: "0" }).tpmLimit,
    ).toBeUndefined();
    expect(
      resolveProviderLimits("groq", "openai/gpt-oss-20b", {
        INFERENCE_DISABLE_FREE_TIER_CAPS: "1",
      }).tpmLimit,
    ).toBeUndefined();
    expect(resolveProviderLimits("nvidia", "moonshotai/kimi-k3.1-pro", {}).vision).toBe(true);
    expect(resolveProviderLimits("groq", "openai/gpt-oss-20b", {}).vision).toBe(false);
  });
});

describe("decideInferenceRoute", () => {
  beforeEach(() => resetDecisionState());

  test("skips Groq free-tier gpt-oss-20b for an 11.7k-token request", () => {
    const decision = decideInferenceRoute(
      { purpose: "main", messages: [messageOfTokens(11_698)] },
      [
        { providerId: "groq", model: "openai/gpt-oss-20b" },
        { providerId: "nvidia", model: "moonshotai/kimi-k3.1-pro" },
      ],
      {},
    );
    expect(decision.estimatedTokens).toBeGreaterThan(8_000);
    expect(decision.selectedProviderId).toBe("nvidia");
    expect(decision.rankedProviderIds).toEqual(["nvidia"]);
    expect(decision.reasons.some((reason) => reason.code === "token_cap")).toBe(true);
  });

  test("still allows a 1k-token request to use Groq", () => {
    const decision = decideInferenceRoute(
      { purpose: "summarization", messages: [messageOfTokens(1_000)] },
      [
        { providerId: "groq", model: "openai/gpt-oss-20b" },
        { providerId: "nvidia", model: "moonshotai/kimi-k3.1-pro" },
      ],
      {},
    );
    expect(decision.estimatedTokens).toBeLessThan(8_000);
    expect(decision.selectedProviderId).toBe("groq");
    expect(decision.rankedProviderIds[0]).toBe("groq");
  });

  test("skips non-vision providers when the turn has images", () => {
    const decision = decideInferenceRoute(
      {
        purpose: "main",
        messages: [
          {
            role: "user",
            content: "read the screenshot",
            images: [{ mediaType: "image/jpeg", data: "bbbb" }],
          },
        ],
      },
      [
        { providerId: "groq", model: "openai/gpt-oss-20b", vision: false },
        { providerId: "google", model: "gemini-3.8-flash", vision: true },
      ],
      {},
    );
    expect(decision.needsVision).toBe(true);
    expect(decision.selectedProviderId).toBe("google");
    expect(decision.reasons.some((reason) => reason.code === "vision")).toBe(true);
  });

  test("returns an explicit empty route when every candidate is filtered", () => {
    const decision = decideInferenceRoute(
      { purpose: "main", messages: [messageOfTokens(11_698)] },
      [{ providerId: "groq", model: "openai/gpt-oss-20b" }],
      {},
    );
    expect(decision.status).toBe("no_eligible_session");
    expect(decision.restoredBecauseFiltered).toBe(false);
    expect(decision.rankedProviderIds).toEqual([]);
    expect(decision.selectedProviderId).toBeNull();
    expect(decision.rankedSessionIds).toEqual([]);
    expect(decision.selectedSessionId).toBeNull();
    expect(decision.unavailableReason).toContain("openai/gpt-oss-20b");
    expect(decision.reasons.map((reason) => reason.disposition)).toEqual(["skipped"]);
  });

  test("reserves answer tokens before accepting a session", () => {
    const request = { purpose: "main", messages: [messageOfTokens(7_800)] };
    const candidates = [{ providerId: "groq", model: "openai/gpt-oss-20b" }];
    expect(decideInferenceRoute(request, candidates, {}).status).toBe("no_eligible_session");
    expect(
      decideInferenceRoute(request, candidates, { INFERENCE_ANSWER_RESERVE_TOKENS: "0" })
        .selectedProviderId,
    ).toBe("groq");
  });

  test("uses the actual output limit from each session to check context fit", () => {
    const candidate = (model: string, output: number) => candidateFromSession(
      new OllamaSession("main", resolveProviderSpec("ollama", { OLLAMA_MAX_TOKENS: String(output) }, { model })),
    );
    const decision = decideInferenceRoute(
      { messages: [messageOfTokens(2_000)] },
      [candidate("long", 2_001), candidate("fits", 2_000)],
      { OLLAMA_CONTEXT_WINDOW: "4000" },
    );
    expect(decision.rankedSessionIds).toEqual(["ollama:fits@main"]);
    expect(decision.estimatedTokens).toBe(4_000);
    expect(decision.reasons[0]).toMatchObject({ model: "long", code: "token_cap" });
  });

  test("offline capability checks match local model and configured vision/tool settings", () => {
    const model = "gemma3:4b";
    expect(resolveProviderLimits("ollama", model, {}).vision).toBe(true);
    expect(resolveProviderLimits("ollama", model, { INFERENCE_VISION: "0" }).vision).toBe(false);
    expect(resolveProviderLimits("ollama", "llama3.2", { INFERENCE_VISION: "1" }).vision).toBe(true);
    expect(resolveProviderLimits("xai", undefined, { INFERENCE_TOOLS: "0" }).tools).toBe(false);
  });

  test("ranks a second model from the same provider when the first is skipped", () => {
    const decision = decideInferenceRoute(
      {
        purpose: "main",
        messages: [
          {
            role: "user",
            content: "read the screenshot",
            images: [{ mediaType: "image/png", data: "bbbb" }],
          },
        ],
      },
      [
        { providerId: "xai", model: "text-only", vision: false },
        { providerId: "xai", model: "grok-4.3", vision: true },
      ],
      {},
    );
    const first = inferenceSessionId("xai", "text-only", "main");
    const second = inferenceSessionId("xai", "grok-4.3", "main");
    expect(decision.rankedSessionIds).toEqual([second]);
    expect(decision.selectedSessionId).toBe(second);
    expect(decision.selectedProviderId).toBe("xai");
    expect(decision.reasons.find((reason) => reason.sessionId === first)?.disposition).toBe(
      "skipped",
    );
    expect(decision.reasons.find((reason) => reason.sessionId === second)?.disposition).toBe(
      "selected",
    );
  });

  test("explains missing vision when no vision model is eligible", () => {
    const decision = decideInferenceRoute(
      {
        purpose: "main",
        messages: [
          {
            role: "user",
            content: "read the screenshot",
            images: [{ mediaType: "image/png", data: "bbbb" }],
          },
        ],
      },
      [
        { providerId: "groq", model: "openai/gpt-oss-20b" },
        { providerId: "ollama", model: "llama3.2" },
      ],
      {},
    );
    expect(decision.status).toBe("no_eligible_session");
    expect(decision.rankedSessionIds).toEqual([]);
    expect(decision.unavailableReason).toContain("Vision unavailable");
    expect(decision.reasons.every((reason) => reason.code === "vision")).toBe(true);
  });

  test("does not restore sessions missing tools or credentials", () => {
    const tools: InferenceTool[] = [
      { name: "Computer", description: "Click", parameters: z.object({}) },
    ];
    const decision = decideInferenceRoute(
      { purpose: "main", messages: [{ role: "user", content: "hi" }], tools },
      [
        { providerId: "xai", model: "grok-4.3", tools: false },
        { providerId: "openai", model: "gpt-4.1", credentials: false },
      ],
      {},
    );
    expect(decision.status).toBe("no_eligible_session");
    expect(decision.reasons.map((reason) => reason.code)).toEqual(["tools", "credentials"]);
  });

  test("takes an explicit mock path when only mock sessions are configured", () => {
    const mock = candidateFromSession(new MockSession("main"));
    expect(mock.model).toBe("mock");
    expect(mock.sessionId).toBe(inferenceSessionId("mock", "mock", "main"));
    const decision = decideInferenceRoute(
      {
        purpose: "main",
        messages: [
          {
            role: "user",
            content: "read the screenshot",
            images: [{ mediaType: "image/png", data: "bbbb" }],
          },
        ],
      },
      [mock],
      {},
    );
    expect(decision.status).toBe("mock");
    expect(decision.rankedSessionIds).toEqual([mock.sessionId]);
    expect(decision.reasons.some((reason) => reason.code === "mock_mode")).toBe(true);
  });

  test("derives a session ID for sessions that do not declare one", () => {
    const legacy = {
      providerId: "xai",
      purpose: "executor" as const,
      model: "grok-4.3",
      async *streamComplete() {},
    };
    expect(candidateFromSession(legacy)).toMatchObject({
      model: "grok-4.3",
      sessionId: "xai:grok-4.3@executor",
    });
  });
});

describe("learned token caps and error classification", () => {
  beforeEach(() => resetDecisionState());
  afterEach(() => {
    resetDecisionState();
    setInferenceDecisionClock();
  });

  test("parses the Groq TPM limit and keeps small requests on Groq", () => {
    expect(parseLearnedTokenLimit({ status: 413, message: GROQ_413 })).toBe(8_000);
    recordLearnedTokenCap("groq", 8_000, "openai/gpt-oss-20b");
    expect(learnedTokenCap("groq", "openai/gpt-oss-20b")).toBe(8_000);

    const large = decideInferenceRoute(
      { messages: [messageOfTokens(10_000)] },
      [
        { providerId: "groq", model: "openai/gpt-oss-20b" },
        { providerId: "deepseek", model: "deepseek-v4-pro" },
      ],
      { INFERENCE_DISABLE_FREE_TIER_CAPS: "1" },
    );
    expect(large.selectedProviderId).toBe("deepseek");
    expect(large.reasons.some((reason) => reason.code === "learned_cap")).toBe(true);

    const small = decideInferenceRoute(
      { messages: [messageOfTokens(1_000)] },
      [
        { providerId: "groq", model: "openai/gpt-oss-20b" },
        { providerId: "deepseek", model: "deepseek-v4-pro" },
      ],
      { INFERENCE_DISABLE_FREE_TIER_CAPS: "1" },
    );
    expect(small.selectedProviderId).toBe("groq");
  });

  test("classifies payload, rate-limit, and auth failures", () => {
    expect(classifyInferenceError({ status: 413, message: GROQ_413 })).toMatchObject({
      kind: "payload_limit",
      retryable: true,
      learnedLimit: 8_000,
    });
    expect(classifyInferenceError({ status: 429, message: "rate limit" }).kind).toBe("rate_limit");
    expect(classifyInferenceError({ status: 401, message: "unauthorized" })).toMatchObject({
      kind: "auth_billing",
      retryable: true,
    });
    expect(classifyInferenceError({ status: 404, message: "model_not_found" }).kind).toBe(
      "auth_billing",
    );
  });

  test("a broad learned limit cannot be raised by a more permissive model cap", () => {
    recordLearnedTokenCap("google", 4_000);
    recordLearnedTokenCap("gemini", 8_000, "large");
    expect(learnedTokenCap("google", "large")).toBe(4_000);
    recordLearnedTokenCap("google", 2_000, "small");
    expect(learnedTokenCap("gemini", "small")).toBe(2_000);
  });

  test("DecisionRouter.learnFromError records the reported cap", () => {
    const router = new DecisionRouter({ INFERENCE_DISABLE_FREE_TIER_CAPS: "1" });
    expect(
      router.learnFromError("groq", { statusCode: 413, message: GROQ_413 }, "openai/gpt-oss-20b"),
    ).toBe(8_000);
    const decision = router.decide({ messages: [messageOfTokens(10_000)] }, [
      { providerId: "groq", model: "openai/gpt-oss-20b" },
      { providerId: "xai", model: "grok-4.3" },
    ]);
    expect(decision.selectedProviderId).toBe("xai");
  });
});

describe("cooldown circuit breaker", () => {
  let now = 1_000_000;

  beforeEach(() => {
    resetDecisionState();
    now = 1_000_000;
    setInferenceDecisionClock(() => now);
  });

  afterEach(() => {
    resetDecisionState();
    setInferenceDecisionClock();
  });

  test("demotes a 429 provider for a short cooldown, then recovers", () => {
    recordProviderFailure("groq", { status: 429, message: "rate limit" });
    const cooled = decideInferenceRoute(
      { messages: [{ role: "user", content: "hi" }] },
      [{ providerId: "groq" }, { providerId: "nvidia" }],
      {},
      now,
    );
    expect(cooled.selectedProviderId).toBe("nvidia");
    expect(cooled.reasons.some((reason) => reason.code === "cooldown")).toBe(true);

    now += 16_000;
    const recovered = decideInferenceRoute(
      { messages: [{ role: "user", content: "hi" }] },
      [{ providerId: "groq" }, { providerId: "nvidia" }],
      {},
      now,
    );
    expect(recovered.selectedProviderId).toBe("groq");
  });

  test("a rolling TPM rejection honors Retry-After without learning a permanent cap", () => {
    const result = recordProviderFailure("xai", {
      status: 429,
      message: "Rate limit reached on tokens per minute: Limit 2000, Used 1999, Requested 10",
      headers: { "retry-after": "90" },
    });
    expect(result).toMatchObject({ kind: "rate_limit", retryAfterMs: 90_000 });
    expect(learnedTokenCap("xai")).toBeUndefined();
    recordProviderFailure("xai", { status: 503 });
    const candidates = [{ providerId: "xai" }, { providerId: "google" }];
    const request = { messages: [messageOfTokens(3_000)] };
    expect(decideInferenceRoute(request, candidates, {}, now + 89_999).selectedProviderId).toBe("google");
    expect(decideInferenceRoute(request, candidates, {}, now + 90_000).selectedProviderId).toBe("xai");
  });

  test("a user cancellation does not increase the next failure's cooldown", () => {
    recordProviderFailure("xai", { name: "AbortError" });
    recordProviderFailure("xai", { status: 503 });
    const decision = decideInferenceRoute(
      { messages: [messageOfTokens(100)] },
      [{ providerId: "xai" }, { providerId: "google" }],
      {},
      now + 15_001,
    );
    expect(decision.selectedProviderId).toBe("xai");
  });

  test("uses a longer cooldown for 401/402/404 model failures", () => {
    recordProviderFailure("groq", { status: 401, message: "unauthorized" });
    now += 16_000;
    const stillCooled = decideInferenceRoute(
      { messages: [{ role: "user", content: "hi" }] },
      [{ providerId: "groq" }, { providerId: "nvidia" }],
      {},
      now,
    );
    expect(stillCooled.selectedProviderId).toBe("nvidia");

    now += 5 * 60_000;
    const recovered = decideInferenceRoute(
      { messages: [{ role: "user", content: "hi" }] },
      [{ providerId: "groq" }, { providerId: "nvidia" }],
      {},
      now,
    );
    expect(recovered.selectedProviderId).toBe("groq");
  });

  test("cools down only the model that failed", () => {
    recordProviderFailure("xai", { status: 429, message: "rate limit" }, "grok-a");
    const decision = decideInferenceRoute(
      { purpose: "main", messages: [{ role: "user", content: "hi" }] },
      [
        { providerId: "xai", model: "grok-a" },
        { providerId: "xai", model: "grok-b" },
      ],
      {},
      now,
    );
    expect(decision.rankedSessionIds).toEqual(["xai:grok-b@main", "xai:grok-a@main"]);
  });

  test("tries cooled sessions last when every eligible candidate is cooling down", () => {
    recordProviderFailure("groq", { status: 429, message: "rate limit" });
    recordProviderFailure("nvidia", { status: 503, message: "overloaded" });
    const decision = decideInferenceRoute(
      { messages: [{ role: "user", content: "hi" }] },
      [{ providerId: "groq" }, { providerId: "nvidia" }],
      {},
      now,
    );
    expect(decision.status).toBe("cooldown_only");
    expect(decision.rankedProviderIds).toEqual(["groq", "nvidia"]);
    expect(decision.selectedProviderId).toBe("groq");
    expect(decision.reasons.some((reason) => reason.code === "all_cooled")).toBe(true);
    expect(decision.reasons.filter((reason) => reason.disposition === "demoted")).toHaveLength(2);
  });
});
