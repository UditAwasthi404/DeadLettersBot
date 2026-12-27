import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ModelMessage } from "@agentos/shared";
import { z } from "zod";
import {
  DecisionRouter,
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
import type { InferenceTool } from "./session.ts";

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

  test("restores the original chain when every candidate is filtered", () => {
    const decision = decideInferenceRoute(
      { purpose: "main", messages: [messageOfTokens(11_698)] },
      [{ providerId: "groq", model: "openai/gpt-oss-20b" }],
      {},
    );
    expect(decision.restoredBecauseFiltered).toBe(true);
    expect(decision.rankedProviderIds).toEqual(["groq"]);
    expect(decision.selectedProviderId).toBe("groq");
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

  test("still tries cooled providers when every candidate is cooling down", () => {
    recordProviderFailure("groq", { status: 429, message: "rate limit" });
    recordProviderFailure("nvidia", { status: 503, message: "overloaded" });
    const decision = decideInferenceRoute(
      { messages: [{ role: "user", content: "hi" }] },
      [{ providerId: "groq" }, { providerId: "nvidia" }],
      {},
      now,
    );
    expect(decision.rankedProviderIds).toEqual(["groq", "nvidia"]);
    expect(decision.selectedProviderId).toBe("groq");
    expect(decision.reasons.some((reason) => reason.code === "all_cooled")).toBe(true);
  });
});
