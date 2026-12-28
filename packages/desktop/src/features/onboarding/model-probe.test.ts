import { describe, expect, test } from "bun:test";
import { detectProviderFromKey, trimApiKey } from "./key-utils.ts";
import { detectOllama } from "./ollama-detect.ts";

describe("onboarding model probe helpers", () => {
  test("trims keys and detects providers from prefixes", () => {
    expect(trimApiKey('  "sk-ant-abc"  ')).toBe("sk-ant-abc");
    expect(detectProviderFromKey("sk-ant-abc")).toBe("anthropic");
    expect(detectProviderFromKey("xai-abc")).toBe("xai");
    expect(detectProviderFromKey("AIza123")).toBe("google");
    expect(detectProviderFromKey("sk-abc")).toBe("openai");
  });

  test("reports a local model when Ollama tags succeed", async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ models: [{ name: "llama3.2" }] }), {
        status: 200,
      })) as typeof fetch;
    await expect(detectOllama(fetchImpl)).resolves.toEqual({ ok: true, model: "llama3.2" });
  });
});
