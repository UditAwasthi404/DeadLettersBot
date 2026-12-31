import { describe, expect, test } from "bun:test";
import { colabFastChain } from "./providers.ts";
import { normalizeColabFastInput, publicColabFastSettings } from "./colab-fast-settings.ts";

describe("Colab Fast settings", () => {
  test("never returns the API key", () => {
    process.env.COLAB_FAST_API_KEY = "secret-session-key";
    const published = publicColabFastSettings();
    expect(published.keySet).toBe(true);
    expect(JSON.stringify(published)).not.toContain("secret-session-key");
    expect("apiKey" in published).toBe(false);
  });

  test("accepts a session https URL and maps off to none", () => {
    const parsed = normalizeColabFastInput({
      baseURL: "https://example.trycloudflare.com",
      model: "RadixArk/Qwen4-35B-A3B-NVFP4",
      reasoningEffort: "off",
      apiKey: "session-key",
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.reasoningEffort).toBe("none");
    expect(normalizeColabFastInput({ baseURL: "http://example.com" }).ok).toBe(false);
  });

  test("keeps Colab Fast first and only falls back to NVIDIA or xAI", () => {
    const previousNvidia = process.env.NVIDIA_API_KEY;
    const previousXai = process.env.XAI_API_KEY;
    process.env.NVIDIA_API_KEY = "nvidia-key";
    process.env.XAI_API_KEY = "xai-key";
    try {
      const chain = colabFastChain([], "xai");
      expect(chain.map((provider) => provider.id)).toEqual(["colab-fast", "xai"]);
      expect(colabFastChain([], "google").map((provider) => provider.id)[0]).toBe("colab-fast");
    } finally {
      if (previousNvidia === undefined) delete process.env.NVIDIA_API_KEY;
      else process.env.NVIDIA_API_KEY = previousNvidia;
      if (previousXai === undefined) delete process.env.XAI_API_KEY;
      else process.env.XAI_API_KEY = previousXai;
    }
  });
});
