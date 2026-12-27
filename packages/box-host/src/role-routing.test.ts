import { describe, expect, test } from "bun:test";
import { resolveRoleRoute, resolvedProviderNames } from "@agentos/inference";
import { BENCHMARK_PRICING_USD_PER_M, computeEffectiveTurnCostUsd } from "./eval-benchmark.ts";
import { resolveProviders } from "./providers.ts";
import { resolveWhisperTarget } from "./voice-gateway.ts";

describe("multi-provider discovery and specialist defaults", () => {
  test("auto-includes extra keyed providers and stays exclusive when asked", () => {
    expect(
      resolvedProviderNames({
        INFERENCE_PROVIDERS: "xai",
        XAI_API_KEY: "x",
        GROQ_API_KEY: "gsk",
      }),
    ).toEqual(["xai", "groq"]);
    expect(
      resolvedProviderNames({
        INFERENCE_PROVIDERS: "xai",
        XAI_API_KEY: "x",
        GROQ_API_KEY: "gsk",
        AGENTOS_AUTO_ROUTE: "0",
      }),
    ).toEqual(["xai"]);
  });

  test("resolveProviders registers groq when its key is present", () => {
    const previous = {
      providers: process.env.INFERENCE_PROVIDERS,
      xai: process.env.XAI_API_KEY,
      groq: process.env.GROQ_API_KEY,
      mock: process.env.INFERENCE_MOCK,
    };
    process.env.INFERENCE_MOCK = "0";
    process.env.INFERENCE_PROVIDERS = "xai";
    process.env.XAI_API_KEY = "x";
    process.env.GROQ_API_KEY = "gsk";
    try {
      expect(resolveProviders().map((provider) => provider.id)).toEqual(["xai", "groq"]);
    } finally {
      restore("INFERENCE_PROVIDERS", previous.providers);
      restore("XAI_API_KEY", previous.xai);
      restore("GROQ_API_KEY", previous.groq);
      restore("INFERENCE_MOCK", previous.mock);
    }
  });

  test("single Groq key still routes every role to Groq", () => {
    const env = { GROQ_API_KEY: "gsk", INFERENCE_PROVIDERS: "groq" };
    expect(resolveRoleRoute("executor", env).providerIds).toEqual(["groq"]);
    expect(resolveRoleRoute("main", env).models.groq).toBe("openai/gpt-oss-120b");
  });
});

describe("Groq and local Whisper STT routing", () => {
  test("auto-selects Groq Whisper when only GROQ_API_KEY is set", () => {
    expect(resolveWhisperTarget({ GROQ_API_KEY: "gsk" })).toEqual({
      provider: "groq",
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: "gsk",
      model: "whisper-large-v3-turbo",
    });
  });

  test("keeps OpenAI Whisper when OPENAI_API_KEY overrides Groq", () => {
    expect(resolveWhisperTarget({ OPENAI_API_KEY: "sk", GROQ_API_KEY: "gsk" })?.provider).toBe(
      "openai",
    );
  });

  test("uses a local Whisper URL without an OpenAI key", () => {
    expect(resolveWhisperTarget({ WHISPER_BASE_URL: "http://127.0.0.1:8000/v1" })).toMatchObject({
      provider: "custom",
      baseUrl: "http://127.0.0.1:8000/v1",
      apiKey: "local",
    });
  });
});

describe("benchmark pricing for supported providers", () => {
  test("records free NVIDIA/Ollama rates and current cheap specialist prices", () => {
    expect(BENCHMARK_PRICING_USD_PER_M.nvidia).toMatchObject({ inputUsd: 0, outputUsd: 0 });
    expect(BENCHMARK_PRICING_USD_PER_M.ollama).toMatchObject({ inputUsd: 0, outputUsd: 0 });
    expect(BENCHMARK_PRICING_USD_PER_M["gemini-3.5-flash-lite"]).toMatchObject({
      inputUsd: 0.3,
      outputUsd: 2.5,
    });
    expect(BENCHMARK_PRICING_USD_PER_M["gemini-3.8-flash"]).toMatchObject({
      inputUsd: 0.75,
      outputUsd: 3.75,
    });
    expect(BENCHMARK_PRICING_USD_PER_M.groq).toMatchObject({ inputUsd: 0.17, outputUsd: 0.36 });
    expect(BENCHMARK_PRICING_USD_PER_M["deepseek-flash"]).toMatchObject({
      inputUsd: 0.15,
      outputUsd: 0.6,
    });
    expect(BENCHMARK_PRICING_USD_PER_M["grok-4.3"]).toMatchObject({
      inputUsd: 1.25,
      outputUsd: 2.5,
    });
    const nvidiaCost = computeEffectiveTurnCostUsd(
      { promptTokens: 1_000_000, completionTokens: 1_000_000, totalTokens: 2_000_000 },
      "nvidia",
    );
    expect(nvidiaCost).toBe(0);
  });
});

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
