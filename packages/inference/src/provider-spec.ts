/**
 * Provider selection from environment.
 * Names, models, base URLs, and keys are configuration, not code changes.
 */

import type { ModelMessage } from "@agentos/shared";
import type { InferencePurpose } from "./session.ts";

export type Env = Record<string, string | undefined>;

export type ProviderWire = "chat" | "responses" | "anthropic" | "mock";

export interface ProviderCapabilities {
  tools: boolean;
  vision: boolean;
  streaming: boolean;
}

export type ReasoningEffort = "none" | "low" | "medium" | "high" | "xhigh";

export interface ProviderSpec {
  id: string;
  model: string;
  purpose?: InferencePurpose;
  baseURL?: string;
  apiKey?: string;
  wire: ProviderWire;
  capabilities: ProviderCapabilities;
  requiresKey: boolean;
  keyEnv: string[];
  headers?: Record<string, string>;
  maxTokens?: number;
  seed?: number;
  reasoningEffort?: ReasoningEffort;
}

export class MissingApiKeyError extends Error {
  override readonly name = "MissingApiKeyError";
  readonly providerId: string;
  readonly envNames: string[];

  constructor(providerId: string, envNames: string[]) {
    super(
      `Missing API key for provider "${providerId}". Set ${envNames.join(" or ")}. INFERENCE_API_KEY is also accepted. For a local OpenAI-compatible server, set OPENAI_COMPATIBLE_BASE_URL to a loopback URL instead.`,
    );
    this.providerId = providerId;
    this.envNames = envNames;
  }
}

export class ProviderConfigError extends Error {
  override readonly name = "ProviderConfigError";
}

export const PROVIDER_IDS = [
  "xai",
  "openai",
  "anthropic",
  "google",
  "gemini",
  "nvidia",
  "nvidia-nim",
  "nim",
  "openrouter",
  "openai-compatible",
  "compatible",
  "custom",
  "ollama",
  "groq",
  "deepseek",
  "cerebras",
  "together",
  "fireworks",
  "mock",
  "colab-fast",
  "colab",
] as const;

const ALIASES: Record<string, string> = {
  grok: "xai",
  gemini: "google",
  "nvidia-nim": "nvidia",
  nim: "nvidia",
  compatible: "openai-compatible",
  custom: "openai-compatible",
  "openai-compat": "openai-compatible",
  "together-ai": "together",
  "fireworks-ai": "fireworks",
  colab: "colab-fast",
};

interface ProviderDefaults {
  main: string;
  executor: string;
  summary: string;
  baseURL?: string;
  wire: ProviderWire;
  keyEnv: string[];
  requiresKey: boolean;
  modelEnv: string;
  executorEnv?: string;
  baseEnv: string;
}

const DEFAULTS: Record<string, ProviderDefaults> = {
  xai: {
    main: "grok-4.3",
    executor: "grok-4.3",
    summary: "grok-4.3",
    baseURL: "https://api.x.ai/v1",
    wire: "chat",
    keyEnv: ["XAI_API_KEY", "INFERENCE_API_KEY"],
    requiresKey: true,
    modelEnv: "XAI_MODEL",
    executorEnv: "XAI_EXECUTOR_MODEL",
    baseEnv: "XAI_BASE_URL",
  },
  openai: {
    main: "gpt-4.1",
    executor: "gpt-4.1-mini",
    summary: "gpt-4.1-mini",
    wire: "responses",
    keyEnv: ["OPENAI_API_KEY", "INFERENCE_API_KEY"],
    requiresKey: true,
    modelEnv: "OPENAI_MODEL",
    executorEnv: "OPENAI_EXECUTOR_MODEL",
    baseEnv: "OPENAI_BASE_URL",
  },
  anthropic: {
    main: "claude-sonnet-4-6",
    executor: "claude-haiku-4-5",
    summary: "claude-haiku-4-5",
    wire: "anthropic",
    keyEnv: ["ANTHROPIC_API_KEY", "INFERENCE_API_KEY"],
    requiresKey: true,
    modelEnv: "ANTHROPIC_MODEL",
    executorEnv: "ANTHROPIC_EXECUTOR_MODEL",
    baseEnv: "ANTHROPIC_BASE_URL",
  },
  google: {
    main: "gemini-3.8-flash",
    executor: "gemini-3.5-flash-lite",
    summary: "gemini-3.5-flash-lite",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    wire: "chat",
    keyEnv: [
      "GOOGLE_API_KEY",
      "GEMINI_API_KEY",
      "GOOGLE_GENERATIVE_AI_API_KEY",
      "INFERENCE_API_KEY",
    ],
    requiresKey: true,
    modelEnv: "GEMINI_MODEL",
    executorEnv: "GEMINI_EXECUTOR_MODEL",
    baseEnv: "GOOGLE_BASE_URL",
  },
  nvidia: {
    main: "nvidia/nemotron-3.5-super-vl-120b-a12b",
    executor: "nvidia/nemotron-3.5-super-vl-120b-a12b",
    summary: "nvidia/nemotron-3.5-super-vl-120b-a12b",
    baseURL: "https://integrate.api.nvidia.com/v1",
    wire: "chat",
    keyEnv: ["NVIDIA_API_KEY", "NGC_API_KEY", "INFERENCE_API_KEY"],
    requiresKey: true,
    modelEnv: "NVIDIA_MODEL",
    executorEnv: "NVIDIA_EXECUTOR_MODEL",
    baseEnv: "NVIDIA_BASE_URL",
  },
  openrouter: {
    main: "anthropic/claude-sonnet-4.6",
    executor: "openai/gpt-4.1-mini",
    summary: "openai/gpt-4.1-mini",
    baseURL: "https://openrouter.ai/api/v1",
    wire: "chat",
    keyEnv: ["OPENROUTER_API_KEY", "INFERENCE_API_KEY"],
    requiresKey: true,
    modelEnv: "OPENROUTER_MODEL",
    executorEnv: "OPENROUTER_EXECUTOR_MODEL",
    baseEnv: "OPENROUTER_BASE_URL",
  },
  "openai-compatible": {
    main: "gpt-4.1",
    executor: "gpt-4.1-mini",
    summary: "gpt-4.1-mini",
    wire: "chat",
    keyEnv: ["OPENAI_COMPATIBLE_API_KEY", "INFERENCE_API_KEY"],
    requiresKey: true,
    modelEnv: "OPENAI_COMPATIBLE_MODEL",
    executorEnv: "OPENAI_COMPATIBLE_EXECUTOR_MODEL",
    baseEnv: "OPENAI_COMPATIBLE_BASE_URL",
  },
  ollama: {
    main: "llama3.2",
    executor: "llama3.2",
    summary: "llama3.2",
    baseURL: "http://127.0.0.1:11434/v1",
    wire: "chat",
    keyEnv: [],
    requiresKey: false,
    modelEnv: "OLLAMA_MODEL",
    executorEnv: "OLLAMA_EXECUTOR_MODEL",
    baseEnv: "OLLAMA_BASE_URL",
  },
  groq: {
    main: "openai/gpt-oss-120b",
    executor: "openai/gpt-oss-20b",
    summary: "openai/gpt-oss-20b",
    baseURL: "https://api.groq.com/openai/v1",
    wire: "chat",
    keyEnv: ["GROQ_API_KEY", "INFERENCE_API_KEY"],
    requiresKey: true,
    modelEnv: "GROQ_MODEL",
    executorEnv: "GROQ_EXECUTOR_MODEL",
    baseEnv: "GROQ_BASE_URL",
  },
  deepseek: {
    main: "deepseek-v4-pro",
    executor: "deepseek-flash",
    summary: "deepseek-flash",
    baseURL: "https://api.deepseek.com",
    wire: "chat",
    keyEnv: ["DEEPSEEK_API_KEY", "INFERENCE_API_KEY"],
    requiresKey: true,
    modelEnv: "DEEPSEEK_MODEL",
    executorEnv: "DEEPSEEK_EXECUTOR_MODEL",
    baseEnv: "DEEPSEEK_BASE_URL",
  },
  cerebras: {
    main: "gpt-oss-120b",
    executor: "gpt-oss-120b",
    summary: "gpt-oss-120b",
    baseURL: "https://api.cerebras.ai/v1",
    wire: "chat",
    keyEnv: ["CEREBRAS_API_KEY", "INFERENCE_API_KEY"],
    requiresKey: true,
    modelEnv: "CEREBRAS_MODEL",
    executorEnv: "CEREBRAS_EXECUTOR_MODEL",
    baseEnv: "CEREBRAS_BASE_URL",
  },
  together: {
    main: "MiniMaxAI/MiniMax-M3",
    executor: "zai-org/GLM-5.3-Flash",
    summary: "zai-org/GLM-5.3-Flash",
    baseURL: "https://api.together.ai/v1",
    wire: "chat",
    keyEnv: ["TOGETHER_API_KEY", "INFERENCE_API_KEY"],
    requiresKey: true,
    modelEnv: "TOGETHER_MODEL",
    executorEnv: "TOGETHER_EXECUTOR_MODEL",
    baseEnv: "TOGETHER_BASE_URL",
  },
  fireworks: {
    main: "accounts/fireworks/models/llama-v3p3-70b-instruct",
    executor: "accounts/fireworks/models/deepseek-v4p1-flash",
    summary: "accounts/fireworks/models/deepseek-v4p1-flash",
    baseURL: "https://api.fireworks.ai/inference/v1",
    wire: "chat",
    keyEnv: ["FIREWORKS_API_KEY", "INFERENCE_API_KEY"],
    requiresKey: true,
    modelEnv: "FIREWORKS_MODEL",
    executorEnv: "FIREWORKS_EXECUTOR_MODEL",
    baseEnv: "FIREWORKS_BASE_URL",
  },
  mock: {
    main: "mock",
    executor: "mock",
    summary: "mock",
    wire: "mock",
    keyEnv: [],
    requiresKey: false,
    modelEnv: "MOCK_MODEL",
    baseEnv: "MOCK_BASE_URL",
  },
  "colab-fast": {
    main: "RadixArk/Qwen4-35B-A3B-NVFP4",
    executor: "RadixArk/Qwen4-35B-A3B-NVFP4",
    summary: "RadixArk/Qwen4-35B-A3B-NVFP4",
    wire: "chat",
    keyEnv: ["COLAB_FAST_API_KEY"],
    requiresKey: true,
    modelEnv: "COLAB_FAST_MODEL",
    executorEnv: "COLAB_FAST_MODEL",
    baseEnv: "COLAB_FAST_BASE_URL",
  },
};

export function canonicalProviderId(name: string): string | null {
  const trimmed = name.trim().toLowerCase();
  if (!trimmed) return null;
  const mapped = ALIASES[trimmed] ?? trimmed;
  return mapped in DEFAULTS ? mapped : null;
}

export function configuredProviderNames(env: Env = process.env): string[] {
  const raw = env.INFERENCE_PROVIDERS?.trim() || env.INFERENCE_PROVIDER?.trim() || "xai";
  return raw
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
}

const DISCOVERABLE_PROVIDERS = [
  "xai",
  "openai",
  "anthropic",
  "google",
  "nvidia",
  "groq",
  "deepseek",
  "cerebras",
  "together",
  "fireworks",
  "openrouter",
  "openai-compatible",
  "ollama",
] as const;

function providerSpecificKey(id: string, env: Env): string {
  const defaults = DEFAULTS[id];
  if (!defaults) return "";
  const specific = defaults.keyEnv.filter((name) => name !== "INFERENCE_API_KEY");
  return firstSet(env, specific);
}

/** True when this provider can run from its own key, a local URL, or an explicit Ollama setting. */
export function providerIsAvailable(name: string, env: Env = process.env): boolean {
  const id = canonicalProviderId(name);
  if (!id || id === "mock") return false;
  if (id === "ollama") {
    return Boolean(read(env, "OLLAMA_BASE_URL") || read(env, "OLLAMA_MODEL"));
  }
  if (id === "openai-compatible") {
    return Boolean(read(env, "OPENAI_COMPATIBLE_BASE_URL") || read(env, "INFERENCE_BASE_URL"));
  }
  if (id === "colab-fast") {
    return Boolean(read(env, "COLAB_FAST_BASE_URL") && read(env, "COLAB_FAST_API_KEY"));
  }
  return Boolean(providerSpecificKey(id, env));
}

export function autoRouteEnabled(env: Env = process.env): boolean {
  return read(env, "AGENTOS_AUTO_ROUTE") !== "0";
}

/**
 * Configured chain plus any extra providers that have their own keys.
 * Single-provider installs stay on the listed chain. Set AGENTOS_AUTO_ROUTE=0
 * to keep INFERENCE_PROVIDERS exclusive.
 */
export function resolvedProviderNames(env: Env = process.env): string[] {
  const configured = configuredProviderNames(env);
  if (!autoRouteEnabled(env) || read(env, "INFERENCE_MOCK") === "1") return configured;
  const names = [...configured];
  const seen = new Set(
    configured.map((name) => canonicalProviderId(name) ?? name.trim().toLowerCase()),
  );
  for (const id of DISCOVERABLE_PROVIDERS) {
    if (seen.has(id) || !providerIsAvailable(id, env)) continue;
    names.push(id);
    seen.add(id);
  }
  return names;
}

function read(env: Env, name: string): string {
  return env[name]?.replaceAll("\r", "").trim() ?? "";
}

function firstSet(env: Env, names: string[]): string {
  for (const name of names) {
    const value = read(env, name);
    if (value) return value;
  }
  return "";
}

export function isLoopbackBaseUrl(baseURL: string): boolean {
  try {
    const url = new URL(baseURL);
    const host = url.hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "0.0.0.0" ||
      host === "host.docker.internal" ||
      host.endsWith(".local")
    );
  } catch {
    return false;
  }
}

function withV1(baseURL: string): string {
  const trimmed = baseURL.replace(/\/$/, "");
  if (/\/v1$/i.test(trimmed)) return trimmed;
  return `${trimmed}/v1`;
}

/** Keep offline preflight and the wire session on the same capability rules. */
export function defaultVision(id: string, model: string, env: Env): boolean {
  if (read(env, "INFERENCE_VISION") === "0") return false;
  if (read(env, "INFERENCE_VISION") === "1") return true;
  if (id === "mock") return false;
  if (id === "ollama") return /llava|vision|moondream|bakllava|gemma3/i.test(model);
  if (id === "groq" || id === "cerebras") {
    return /vision|llava|scout|maverick|qwen.*vl|gemini/i.test(model);
  }
  return true;
}

function readOptionalInt(env: Env, names: string[], fallback?: number): number | undefined {
  const raw = firstSet(env, names);
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readReasoningEffort(
  env: Env,
  names: string[],
  fallback?: ReasoningEffort,
): ReasoningEffort | undefined {
  const raw = firstSet(env, names).toLowerCase();
  if (raw === "off") return "none";
  if (raw === "none" || raw === "low" || raw === "medium" || raw === "high" || raw === "xhigh") {
    return raw;
  }
  return fallback;
}

export function resolveProviderSpec(
  name: string,
  env: Env = process.env,
  options?: { purpose?: InferencePurpose; model?: string; baseURL?: string },
): ProviderSpec {
  const id = canonicalProviderId(name);
  if (!id) {
    throw new ProviderConfigError(
      `Unknown inference provider "${name}". Known providers: ${Object.keys(DEFAULTS).join(", ")}.`,
    );
  }
  const defaults = DEFAULTS[id];
  if (!defaults) {
    throw new ProviderConfigError(`Unknown inference provider "${name}".`);
  }
  const purpose = options?.purpose ?? "main";
  const model =
    purpose === "executor"
      ? options?.model?.trim() ||
        (defaults.executorEnv ? read(env, defaults.executorEnv) : "") ||
        read(env, "INFERENCE_EXECUTOR_MODEL") ||
        defaults.executor
      : options?.model?.trim() ||
        read(env, defaults.modelEnv) ||
        (purpose === "summarization" ? defaults.summary : defaults.main);
  let baseURL = options?.baseURL?.trim() || read(env, defaults.baseEnv) || defaults.baseURL;
  if ((id === "ollama" || id === "colab-fast") && baseURL) baseURL = withV1(baseURL);
  if (id === "colab-fast" && !baseURL) {
    throw new ProviderConfigError(
      'Provider "colab-fast" needs the session base URL from the Colab notebook. Set COLAB_FAST_BASE_URL.',
    );
  }
  if (id === "openai-compatible" && !baseURL) {
    throw new ProviderConfigError(
      'Provider "openai-compatible" needs a base URL. Set OPENAI_COMPATIBLE_BASE_URL or INFERENCE_BASE_URL, for example http://127.0.0.1:11434/v1 (Ollama) or http://127.0.0.1:1234/v1 (LM Studio).',
    );
  }
  const apiKey = firstSet(env, defaults.keyEnv);
  const local = id !== "colab-fast" && Boolean(baseURL && isLoopbackBaseUrl(baseURL));
  const requiresKey = defaults.requiresKey && !local;
  if (requiresKey && !apiKey) throw new MissingApiKeyError(id, defaults.keyEnv);
  const prefix = id.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  const maxTokens = readOptionalInt(
    env,
    [`${prefix}_MAX_TOKENS`, "INFERENCE_MAX_TOKENS"],
    id === "nvidia" ? 16384 : undefined,
  );
  const seed = readOptionalInt(
    env,
    [`${prefix}_SEED`, "INFERENCE_SEED"],
    id === "nvidia" ? 0 : undefined,
  );
  const lowerModel = model.toLowerCase();
  const supportsReasoningEffort =
    !lowerModel.includes("non-reasoning") && !/^grok-4\.20\b/.test(lowerModel);
  // grok-4.7 rejects reasoning_effort "none" with HTTP 400. Omitting the field is accepted.
  const rejectsReasoningNone = id === "xai" && /^grok-4\.7\b/.test(lowerModel);
  const cheapXai = id === "xai" && (purpose === "executor" || purpose === "summarization");
  const requestedEffort = !supportsReasoningEffort
    ? undefined
    : id === "colab-fast"
      ? readReasoningEffort(env, ["COLAB_FAST_REASONING_EFFORT"], "none")
      : readReasoningEffort(
          env,
          [`${prefix}_REASONING_EFFORT`, "INFERENCE_REASONING_EFFORT"],
          id === "nvidia" ? "low" : cheapXai ? "none" : undefined,
        );
  const reasoningEffort =
    rejectsReasoningNone && requestedEffort === "none" ? undefined : requestedEffort;
  const headers =
    id === "openrouter"
      ? { "HTTP-Referer": "https://agentos.local", "X-Title": "AgentOS" }
      : undefined;
  return {
    id,
    model,
    purpose,
    ...(baseURL ? { baseURL } : {}),
    ...(apiKey ? { apiKey } : local ? { apiKey: "local" } : {}),
    wire: defaults.wire,
    capabilities: {
      tools: read(env, "INFERENCE_TOOLS") !== "0",
      vision: defaultVision(id, model, env),
      streaming: true,
    },
    requiresKey,
    keyEnv: defaults.keyEnv,
    ...(headers ? { headers } : {}),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    ...(seed !== undefined ? { seed } : {}),
    ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
  };
}

/** Startup checks. A keyless provider is allowed when another configured provider can run. */
export function providerConfigErrors(env: Env = process.env, production = false): string[] {
  if (read(env, "INFERENCE_MOCK") === "1") return [];
  const names = resolvedProviderNames(env);
  if (names.length === 0) return ["INFERENCE_PROVIDERS must contain at least one provider"];
  const errors: string[] = [];
  let usable = 0;
  for (const name of names) {
    const id = canonicalProviderId(name);
    if (!id) {
      errors.push(
        `unknown inference provider: ${name}. Known providers: ${Object.keys(DEFAULTS).join(", ")}`,
      );
      continue;
    }
    if (production && id === "mock") {
      errors.push("mock cannot be selected in INFERENCE_PROVIDERS in production");
      continue;
    }
    try {
      resolveProviderSpec(id, env, { purpose: "main" });
      usable += 1;
    } catch (err) {
      if (err instanceof MissingApiKeyError || err instanceof ProviderConfigError) {
        errors.push(err.message);
      } else {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
  }
  if (usable > 0) {
    return errors.filter(
      (error) => error.startsWith("unknown") || error.includes("cannot be selected"),
    );
  }
  if (usable === 0 && errors.length === 0) {
    return ["INFERENCE_PROVIDERS must contain at least one provider"];
  }
  return errors;
}

const IMAGE_NOTE =
  "\n[Screenshot omitted: this model does not accept images. Use the element list.]";

/** Drop images for models that cannot see, and say so in the text the model does receive. */
export function prepareProviderMessages(messages: ModelMessage[], vision: boolean): ModelMessage[] {
  if (vision) return messages;
  return messages.map((message) => {
    if (!message.images?.length) return message;
    const note = message.content.includes(IMAGE_NOTE.trim()) ? "" : IMAGE_NOTE;
    return { ...message, images: undefined, content: `${message.content}${note}` };
  });
}
