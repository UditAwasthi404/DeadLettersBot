/**
 * Resolve inference provider chain from env.
 * INFERENCE_MOCK=1 → mock only.
 * Otherwise INFERENCE_PROVIDERS (or INFERENCE_PROVIDER) is a comma-separated chain.
 * Extra providers with their own keys join the chain unless AGENTOS_AUTO_ROUTE=0.
 * The default remains xAI so existing installs keep Grok.
 * INFERENCE_MODEL and INFERENCE_BASE_URL apply to the first provider only.
 */
import {
  type ProviderFactory,
  anthropicProvider,
  cerebrasProvider,
  compatibleAliasProvider,
  compatibleProvider,
  customProvider,
  deepseekProvider,
  fireworksProvider,
  geminiProvider,
  googleProvider,
  groqProvider,
  mockProvider,
  nvidiaProvider,
  ollamaProvider,
  openaiProvider,
  openrouterProvider,
  resolvedProviderNames,
  togetherProvider,
  xaiProvider,
} from "@agentos/inference";

const REGISTRY: Record<string, ProviderFactory> = {
  openai: openaiProvider,
  anthropic: anthropicProvider,
  xai: xaiProvider,
  google: googleProvider,
  gemini: geminiProvider,
  nvidia: nvidiaProvider,
  "nvidia-nim": nvidiaProvider,
  nim: nvidiaProvider,
  openrouter: openrouterProvider,
  "openai-compatible": compatibleProvider,
  compatible: compatibleAliasProvider,
  custom: customProvider,
  ollama: ollamaProvider,
  groq: groqProvider,
  deepseek: deepseekProvider,
  cerebras: cerebrasProvider,
  together: togetherProvider,
  "together-ai": togetherProvider,
  fireworks: fireworksProvider,
  "fireworks-ai": fireworksProvider,
  mock: mockProvider,
};

export function resolveProviders(): ProviderFactory[] {
  if (process.env.INFERENCE_MOCK === "1") {
    return [mockProvider];
  }
  const names = resolvedProviderNames();
  const out: ProviderFactory[] = [];
  for (const [index, name] of names.entries()) {
    const provider = REGISTRY[name];
    if (!provider) throw new Error(`unknown inference provider "${name}" in INFERENCE_PROVIDERS`);
    out.push(index === 0 ? withSharedDefaults(provider) : provider);
  }
  if (out.length === 0) throw new Error("INFERENCE_PROVIDERS must contain at least one provider");
  return out;
}

function withSharedDefaults(factory: ProviderFactory): ProviderFactory {
  return {
    id: factory.id,
    createSession(purpose, model, options) {
      const sharedModel = process.env.INFERENCE_MODEL?.trim();
      const sharedBase = process.env.INFERENCE_BASE_URL?.trim();
      return factory.createSession(purpose, model ?? (sharedModel || undefined), {
        ...options,
        baseURL: options?.baseURL ?? (sharedBase || undefined),
      });
    },
  };
}
