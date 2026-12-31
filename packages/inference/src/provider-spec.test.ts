import { describe, expect, test } from "bun:test";
import type { ModelMessage } from "@agentos/shared";
import { createFallbackSession } from "./fallback.ts";
import {
  MissingApiKeyError,
  prepareProviderMessages,
  providerConfigErrors,
  resolveProviderSpec,
} from "./provider-spec.ts";
import { compatibleProvider } from "./providers/compatible.ts";
import type { ProviderFactory } from "./session.ts";

describe("provider configuration", () => {
  test("keeps xAI as the default and names the missing key", () => {
    expect(() => resolveProviderSpec("xai", {})).toThrow(MissingApiKeyError);
    expect(() => resolveProviderSpec("xai", {})).toThrow(/XAI_API_KEY/);
  });

  test("resolves each major provider from its own key, model, and base URL", () => {
    const xai = resolveProviderSpec("xai", { XAI_API_KEY: "x", XAI_MODEL: "grok-4-fast" });
    expect(xai).toMatchObject({
      id: "xai",
      model: "grok-4-fast",
      baseURL: "https://api.x.ai/v1",
      wire: "chat",
    });
    expect(xai.capabilities).toMatchObject({ tools: true, vision: true, streaming: true });

    const xaiDefault = resolveProviderSpec("xai", { XAI_API_KEY: "x" });
    expect(xaiDefault).toMatchObject({
      id: "xai",
      model: "grok-4.3",
    });
    expect(xaiDefault.reasoningEffort).toBeUndefined();
    const xaiExplicitEffort = resolveProviderSpec("xai", {
      XAI_API_KEY: "x",
      XAI_MODEL: "grok-4.7",
      XAI_REASONING_EFFORT: "low",
    });
    expect(xaiExplicitEffort.reasoningEffort).toBe("low");
    const xaiNonReasoning = resolveProviderSpec("xai", {
      XAI_API_KEY: "x",
      XAI_MODEL: "grok-4-fast-non-reasoning",
      XAI_REASONING_EFFORT: "high",
    });
    expect(xaiNonReasoning.reasoningEffort).toBeUndefined();
    const xai420 = resolveProviderSpec("xai", {
      XAI_API_KEY: "x",
      XAI_MODEL: "grok-4.20-0309-reasoning",
      XAI_REASONING_EFFORT: "low",
    });
    expect(xai420.reasoningEffort).toBeUndefined();

    const openai = resolveProviderSpec(
      "openai",
      { OPENAI_API_KEY: "sk" },
      { purpose: "summarization" },
    );
    expect(openai.model).toBe("gpt-4.1-mini");
    expect(openai.wire).toBe("responses");
    const openaiMain = resolveProviderSpec("openai", { OPENAI_API_KEY: "sk" });
    expect(openaiMain.model).toBe("gpt-4.1");

    const xaiExec = resolveProviderSpec(
      "xai",
      { XAI_API_KEY: "x", XAI_MODEL: "grok-4.3" },
      { purpose: "executor" },
    );
    expect(xaiExec.model).toBe("grok-4.3");
    expect(xaiExec.reasoningEffort).toBe("none");
    expect(xaiExec.purpose).toBe("executor");
    const xai47Exec = resolveProviderSpec(
      "xai",
      { XAI_API_KEY: "x", XAI_MODEL: "grok-4.3" },
      { purpose: "executor", model: "grok-4.7" },
    );
    expect(xai47Exec.model).toBe("grok-4.7");
    expect(xai47Exec.reasoningEffort).toBeUndefined();
    const xai47None = resolveProviderSpec("xai", {
      XAI_API_KEY: "x",
      XAI_MODEL: "grok-4.7",
      XAI_REASONING_EFFORT: "none",
    });
    expect(xai47None.reasoningEffort).toBeUndefined();
    const xai47Low = resolveProviderSpec("xai", {
      XAI_API_KEY: "x",
      XAI_MODEL: "grok-4.7",
      XAI_REASONING_EFFORT: "low",
    });
    expect(xai47Low.reasoningEffort).toBe("low");
    const xaiExecOverride = resolveProviderSpec(
      "xai",
      { XAI_API_KEY: "x", XAI_EXECUTOR_MODEL: "grok-4.20-0309-non-reasoning" },
      { purpose: "executor" },
    );
    expect(xaiExecOverride.model).toBe("grok-4.20-0309-non-reasoning");

    const anthropic = resolveProviderSpec("anthropic", {
      ANTHROPIC_API_KEY: "sk",
      ANTHROPIC_BASE_URL: "https://proxy.example/anthropic",
    });
    expect(anthropic.model).toBe("claude-sonnet-4-6");
    expect(anthropic.baseURL).toBe("https://proxy.example/anthropic");
    const anthropicExec = resolveProviderSpec(
      "anthropic",
      { ANTHROPIC_API_KEY: "sk" },
      { purpose: "executor" },
    );
    expect(anthropicExec.model).toBe("claude-haiku-4-5");

    const google = resolveProviderSpec("gemini", { GEMINI_API_KEY: "g" });
    expect(google.id).toBe("google");
    expect(google.model).toBe("gemini-3.8-flash");
    const googleCheap = resolveProviderSpec(
      "google",
      { GEMINI_API_KEY: "g" },
      { purpose: "summarization" },
    );
    expect(googleCheap.model).toBe("gemini-3.5-flash-lite");
    expect(google.baseURL).toContain("generativelanguage.googleapis.com");

    const router = resolveProviderSpec("openrouter", {
      OPENROUTER_API_KEY: "or",
      OPENROUTER_MODEL: "anthropic/claude-sonnet-4",
    });
    expect(router.model).toBe("anthropic/claude-sonnet-4");
    expect(router.headers?.["X-Title"]).toBe("AgentOS");

    const nvidia = resolveProviderSpec("nvidia", { NVIDIA_API_KEY: "nvapi-test" });
    expect(nvidia).toMatchObject({
      id: "nvidia",
      model: "nvidia/nemotron-3.5-super-vl-120b-a12b",
      baseURL: "https://integrate.api.nvidia.com/v1",
      wire: "chat",
      maxTokens: 16384,
      seed: 0,
      reasoningEffort: "low",
    });
    expect(nvidia.capabilities).toMatchObject({ tools: true, vision: true, streaming: true });
    expect(resolveProviderSpec("nvidia-nim", { NGC_API_KEY: "nvapi-ngc" }).id).toBe("nvidia");
    expect(() => resolveProviderSpec("nvidia", {})).toThrow(/NVIDIA_API_KEY/);
    const nvidiaExec = resolveProviderSpec(
      "nvidia",
      { NVIDIA_API_KEY: "nvapi-test" },
      { purpose: "executor" },
    );
    expect(nvidiaExec.model).toBe("nvidia/nemotron-3.5-super-vl-120b-a12b");

    const groq = resolveProviderSpec("groq", { GROQ_API_KEY: "gsk" });
    expect(groq).toMatchObject({
      id: "groq",
      model: "openai/gpt-oss-120b",
      baseURL: "https://api.groq.com/openai/v1",
      wire: "chat",
    });
    expect(groq.capabilities.vision).toBe(false);
    expect(
      resolveProviderSpec("groq", { GROQ_API_KEY: "gsk" }, { purpose: "executor" }).model,
    ).toBe("openai/gpt-oss-20b");
    expect(() => resolveProviderSpec("groq", {})).toThrow(/GROQ_API_KEY/);

    const deepseek = resolveProviderSpec("deepseek", { DEEPSEEK_API_KEY: "dsk" });
    expect(deepseek.baseURL).toBe("https://api.deepseek.com");
    expect(deepseek.model).toBe("deepseek-v4-pro");
    expect(
      resolveProviderSpec("deepseek", { DEEPSEEK_API_KEY: "dsk" }, { purpose: "summarization" })
        .model,
    ).toBe("deepseek-flash");

    expect(resolveProviderSpec("cerebras", { CEREBRAS_API_KEY: "csk" }).baseURL).toBe(
      "https://api.cerebras.ai/v1",
    );
    expect(resolveProviderSpec("together", { TOGETHER_API_KEY: "tsk" }).id).toBe("together");
    expect(resolveProviderSpec("fireworks", { FIREWORKS_API_KEY: "fsk" }).baseURL).toBe(
      "https://api.fireworks.ai/inference/v1",
    );
  });

  test("accepts a loopback OpenAI-compatible server without a key", () => {
    const local = resolveProviderSpec("openai-compatible", {
      OPENAI_COMPATIBLE_BASE_URL: "http://127.0.0.1:1234/v1",
      OPENAI_COMPATIBLE_MODEL: "qwen2.5",
    });
    expect(local.baseURL).toBe("http://127.0.0.1:1234/v1");
    expect(local.apiKey).toBe("local");
    expect(local.requiresKey).toBe(false);
    expect(() =>
      resolveProviderSpec("custom", { OPENAI_COMPATIBLE_BASE_URL: "https://llm.example/v1" }),
    ).toThrow(/OPENAI_COMPATIBLE_API_KEY/);
    expect(() => resolveProviderSpec("openai-compatible", {})).toThrow(
      /OPENAI_COMPATIBLE_BASE_URL/,
    );
  });

  test("points Ollama at /v1 and only enables vision for vision models", () => {
    const text = resolveProviderSpec("ollama", { OLLAMA_BASE_URL: "http://localhost:11434" });
    expect(text.baseURL).toBe("http://localhost:11434/v1");
    expect(text.capabilities.tools).toBe(true);
    expect(text.capabilities.vision).toBe(false);
    const sight = resolveProviderSpec("ollama", { OLLAMA_MODEL: "llava" });
    expect(sight.capabilities.vision).toBe(true);
  });

  test("falls back when the first provider has no key and fails clearly when none do", () => {
    expect(
      providerConfigErrors({ INFERENCE_PROVIDERS: "xai,openai", OPENAI_API_KEY: "sk" }),
    ).toEqual([]);
    expect(providerConfigErrors({ INFERENCE_PROVIDERS: "xai" }).join("\n")).toMatch(/XAI_API_KEY/);
    expect(providerConfigErrors({ INFERENCE_PROVIDERS: "nope" }).join("\n")).toMatch(/unknown/);
    expect(providerConfigErrors({ INFERENCE_MOCK: "1" })).toEqual([]);
  });

  test("skips a keyless provider in the chain and refuses a pinned missing key", () => {
    const skipped = createFallbackSession("main", [xaiFactory(), openaiFactory()]);
    expect(skipped.providerId).toBe("openai");
    expect(() =>
      createFallbackSession("main", [xaiFactory()], undefined, undefined, false),
    ).toThrow(/XAI_API_KEY/);
  });

  test("local compatible readiness does not call the network", async () => {
    const previous = {
      base: process.env.OPENAI_COMPATIBLE_BASE_URL,
      key: process.env.OPENAI_COMPATIBLE_API_KEY,
      model: process.env.OPENAI_COMPATIBLE_MODEL,
    };
    process.env.OPENAI_COMPATIBLE_BASE_URL = "http://127.0.0.1:11434/v1";
    process.env.OPENAI_COMPATIBLE_MODEL = "llama3.2";
    restore("OPENAI_COMPATIBLE_API_KEY", undefined);
    try {
      const session = compatibleProvider.createSession("main");
      const events = [];
      for await (const event of session.streamComplete([])) events.push(event.type);
      expect(events).toEqual(["usage"]);
    } finally {
      restore("OPENAI_COMPATIBLE_BASE_URL", previous.base);
      restore("OPENAI_COMPATIBLE_API_KEY", previous.key);
      restore("OPENAI_COMPATIBLE_MODEL", previous.model);
    }
  });

  test("strips screenshots for models that cannot see", () => {
    const messages: ModelMessage[] = [
      {
        role: "user",
        content: "What is on screen?",
        images: [{ mediaType: "image/jpeg", data: "abc" }],
      },
    ];
    const kept = prepareProviderMessages(messages, true);
    expect(kept[0]?.images).toHaveLength(1);
    const stripped = prepareProviderMessages(messages, false);
    expect(stripped[0]?.images).toBeUndefined();
    expect(stripped[0]?.content).toMatch(/does not accept images/);
  });
});

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function xaiFactory(): ProviderFactory {
  return {
    id: "xai",
    createSession() {
      throw new MissingApiKeyError("xai", ["XAI_API_KEY"]);
    },
  };
}

function openaiFactory(): ProviderFactory {
  return {
    id: "openai",
    createSession(purpose) {
      return {
        providerId: "openai",
        purpose,
        streamComplete: async function* () {
          yield {
            type: "usage" as const,
            usage: {
              promptTokens: 0,
              completionTokens: 0,
              totalTokens: 0,
              source: "estimate" as const,
            },
          };
        },
      };
    },
  };
}
