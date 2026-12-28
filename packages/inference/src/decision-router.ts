/**
 * Pre-flight inference Decision API.
 * Ranks a live provider chain for one request using estimated tokens, vision/tools,
 * catalog limits, learned caps, and cooldown health — before any network call.
 */
import type { ModelMessage } from "@agentos/shared";
import { z } from "zod";
import { type Env, type ProviderCapabilities, canonicalProviderId } from "./provider-spec.ts";
import type { InferencePurpose, InferenceSession, InferenceTool } from "./session.ts";

export type InferenceErrorKind =
  | "payload_limit"
  | "rate_limit"
  | "auth_billing"
  | "timeout"
  | "transient"
  | "rejected"
  | "fatal";

export type CostTier = "free" | "cheap" | "standard" | "frontier";
export type SpeedTier = "fast" | "standard";

export interface ProviderLimitProfile {
  providerId: string;
  contextWindow: number;
  /** Conservative per-request / free-tier TPM cap. Undefined means no TPM cap. */
  tpmLimit?: number;
  vision: boolean;
  tools: boolean;
  costTier: CostTier;
  speedTier: SpeedTier;
}

export interface DecisionCandidate {
  providerId: string;
  model?: string;
  purpose?: InferencePurpose | string;
  vision?: boolean;
  tools?: boolean;
}

export interface InferenceRouteRequest {
  role?: string;
  purpose?: InferencePurpose | string;
  messages: ModelMessage[];
  tools?: InferenceTool[];
}

export interface TokenEstimate {
  total: number;
  messageTokens: number;
  toolTokens: number;
  imageTokens: number;
  imageCount: number;
  needsVision: boolean;
  needsTools: boolean;
}

export interface DecisionReason {
  providerId: string;
  model?: string;
  disposition: "selected" | "eligible" | "skipped" | "demoted" | "restored";
  code:
    | "ok"
    | "token_cap"
    | "vision"
    | "tools"
    | "cooldown"
    | "learned_cap"
    | "all_filtered"
    | "all_cooled";
  detail: string;
}

export interface InferenceRouteDecision {
  estimatedTokens: number;
  needsVision: boolean;
  needsTools: boolean;
  rankedProviderIds: string[];
  selectedProviderId: string | null;
  reasons: DecisionReason[];
  restoredBecauseFiltered: boolean;
}

export interface ClassifiedInferenceError {
  kind: InferenceErrorKind;
  retryable: boolean;
  status?: number;
  retryAfterMs?: number;
  learnedLimit?: number;
  message: string;
}

export type InferenceDecisionEvent =
  | {
      type: "route";
      purpose?: string;
      decision: InferenceRouteDecision;
    }
  | {
      type: "switch";
      from: string;
      to?: string;
      kind: InferenceErrorKind;
      status?: number;
      message: string;
      learnedLimit?: number;
      cooldownMs?: number;
    }
  | {
      type: "answered";
      providerId: string;
      attempted: string[];
      fallback: boolean;
      estimatedTokens: number;
    };

interface ProviderHealth {
  cooldownUntil: number;
  consecutiveFailures: number;
  lastKind?: InferenceErrorKind;
}

const IMAGE_TOKENS = 1_600;
const CHARS_PER_TOKEN = 4;
const DEFAULT_CONTEXT_WINDOW = 128_000;
const DEFAULT_GROQ_TPM = 8_000;
const RATE_LIMIT_COOLDOWN_MS = 15_000;
const RATE_LIMIT_COOLDOWN_MAX_MS = 60_000;
const AUTH_COOLDOWN_MS = 5 * 60_000;
const AUTH_COOLDOWN_MAX_MS = 30 * 60_000;

const healthByProvider = new Map<string, ProviderHealth>();
const learnedCaps = new Map<string, number>();
const listeners = new Set<(event: InferenceDecisionEvent) => void>();
let clock = () => Date.now();

const CATALOG: Record<string, Omit<ProviderLimitProfile, "providerId">> = {
  groq: {
    contextWindow: 131_072,
    tpmLimit: DEFAULT_GROQ_TPM,
    vision: false,
    tools: true,
    costTier: "free",
    speedTier: "fast",
  },
  cerebras: {
    contextWindow: 131_072,
    vision: false,
    tools: true,
    costTier: "free",
    speedTier: "fast",
  },
  nvidia: {
    contextWindow: 128_000,
    vision: true,
    tools: true,
    costTier: "cheap",
    speedTier: "fast",
  },
  google: {
    contextWindow: 1_000_000,
    vision: true,
    tools: true,
    costTier: "cheap",
    speedTier: "fast",
  },
  deepseek: {
    contextWindow: 128_000,
    vision: true,
    tools: true,
    costTier: "cheap",
    speedTier: "fast",
  },
  together: {
    contextWindow: 128_000,
    vision: true,
    tools: true,
    costTier: "cheap",
    speedTier: "standard",
  },
  fireworks: {
    contextWindow: 128_000,
    vision: true,
    tools: true,
    costTier: "cheap",
    speedTier: "fast",
  },
  ollama: {
    contextWindow: 32_768,
    vision: false,
    tools: true,
    costTier: "free",
    speedTier: "standard",
  },
  openrouter: {
    contextWindow: 128_000,
    vision: true,
    tools: true,
    costTier: "standard",
    speedTier: "standard",
  },
  openai: {
    contextWindow: 128_000,
    vision: true,
    tools: true,
    costTier: "frontier",
    speedTier: "standard",
  },
  anthropic: {
    contextWindow: 200_000,
    vision: true,
    tools: true,
    costTier: "frontier",
    speedTier: "standard",
  },
  xai: {
    contextWindow: 256_000,
    vision: true,
    tools: true,
    costTier: "frontier",
    speedTier: "fast",
  },
  "openai-compatible": {
    contextWindow: 128_000,
    vision: true,
    tools: true,
    costTier: "standard",
    speedTier: "standard",
  },
  mock: {
    contextWindow: 128_000,
    vision: false,
    tools: true,
    costTier: "free",
    speedTier: "fast",
  },
};

export function setInferenceDecisionClock(now?: () => number): void {
  clock = now ?? (() => Date.now());
}

export function inferenceDecisionNow(): number {
  return clock();
}

export function resetDecisionState(): void {
  healthByProvider.clear();
  learnedCaps.clear();
}

export function subscribeInferenceDecisions(
  listener: (event: InferenceDecisionEvent) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitInferenceDecision(event: InferenceDecisionEvent): void {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // Diagnostics must never break inference.
    }
  }
}

function read(env: Env, name: string): string {
  return env[name]?.replaceAll("\r", "").trim() ?? "";
}

function readInt(env: Env, name: string): number | undefined {
  const raw = read(env, name);
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function envPrefix(providerId: string): string {
  return providerId.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
}

function capKey(providerId: string, model?: string): string {
  return model ? `${providerId}:${model}` : providerId;
}

function canonicalId(providerId: string): string {
  return canonicalProviderId(providerId) ?? providerId.trim().toLowerCase();
}

function freeTierCapsDisabled(env: Env): boolean {
  return read(env, "INFERENCE_DISABLE_FREE_TIER_CAPS") === "1";
}

/** Resolve catalog defaults plus env overrides for one provider/model. */
export function resolveProviderLimits(
  providerId: string,
  model?: string,
  env: Env = process.env,
  capabilities?: Partial<ProviderCapabilities>,
): ProviderLimitProfile {
  const id = canonicalId(providerId);
  const catalog = CATALOG[id];
  const prefix = envPrefix(id);
  const contextOverride = readInt(env, `${prefix}_CONTEXT_WINDOW`);
  const tpmOverride = readInt(env, `${prefix}_TPM_LIMIT`);
  const globalMax = readInt(env, "INFERENCE_PROVIDER_MAX_TOKENS");
  let tpmLimit = catalog?.tpmLimit;
  if (freeTierCapsDisabled(env)) tpmLimit = undefined;
  if (tpmOverride !== undefined) tpmLimit = tpmOverride > 0 ? tpmOverride : undefined;
  if (globalMax !== undefined && globalMax > 0) {
    tpmLimit = tpmLimit === undefined ? globalMax : Math.min(tpmLimit, globalMax);
  }
  const vision =
    capabilities?.vision ??
    (id === "groq" || id === "cerebras"
      ? /vision|llava|scout|maverick|qwen.*vl|gemini/i.test(model ?? "")
      : (catalog?.vision ?? true));
  return {
    providerId: id,
    contextWindow:
      contextOverride && contextOverride > 0
        ? contextOverride
        : (catalog?.contextWindow ?? DEFAULT_CONTEXT_WINDOW),
    ...(tpmLimit !== undefined ? { tpmLimit } : {}),
    vision,
    tools: capabilities?.tools ?? catalog?.tools ?? true,
    costTier: catalog?.costTier ?? "standard",
    speedTier: catalog?.speedTier ?? "standard",
  };
}

export function learnedTokenCap(providerId: string, model?: string): number | undefined {
  const id = canonicalId(providerId);
  return learnedCaps.get(capKey(id, model)) ?? learnedCaps.get(id);
}

export function recordLearnedTokenCap(providerId: string, limit: number, model?: string): void {
  if (!Number.isFinite(limit) || limit <= 0) return;
  const id = canonicalId(providerId);
  const keys = model ? [capKey(id, model), id] : [id];
  for (const key of keys) {
    const previous = learnedCaps.get(key);
    learnedCaps.set(key, previous === undefined ? limit : Math.min(previous, limit));
  }
}

function serializeTool(tool: InferenceTool): string {
  let parameters = "";
  try {
    parameters = JSON.stringify(z.toJSONSchema(tool.parameters));
  } catch {
    parameters = tool.parameters?.description ?? "";
  }
  return `${tool.name}\n${tool.description}\n${parameters}`;
}

function withoutImages(message: ModelMessage): Omit<ModelMessage, "images"> {
  const { images: _images, ...rest } = message;
  return rest;
}

/** Estimate request tokens from messages, tool schemas, and attached images. */
export function estimateInferenceRequestTokens(
  messages: ModelMessage[],
  tools?: InferenceTool[],
): TokenEstimate {
  const imageCount = messages.reduce((count, message) => count + (message.images?.length ?? 0), 0);
  const lean = imageCount ? messages.map((message) => withoutImages(message)) : messages;
  const messageTokens = Math.ceil(JSON.stringify(lean).length / CHARS_PER_TOKEN);
  const toolTokens = tools?.length
    ? Math.ceil(tools.map((tool) => serializeTool(tool)).join("\n").length / CHARS_PER_TOKEN)
    : 0;
  const imageTokens = imageCount * IMAGE_TOKENS;
  return {
    total: messageTokens + toolTokens + imageTokens,
    messageTokens,
    toolTokens,
    imageTokens,
    imageCount,
    needsVision: imageCount > 0,
    needsTools: Boolean(tools?.length),
  };
}

export function candidateFromSession(session: InferenceSession): DecisionCandidate {
  const spec = (
    session as InferenceSession & {
      spec?: { model?: string; capabilities?: ProviderCapabilities };
      modelId?: string;
    }
  ).spec;
  const modelId = (session as InferenceSession & { modelId?: string }).modelId;
  return {
    providerId: session.providerId,
    purpose: session.purpose,
    ...(spec?.model || modelId ? { model: spec?.model ?? modelId } : {}),
    ...(spec?.capabilities
      ? { vision: spec.capabilities.vision, tools: spec.capabilities.tools }
      : {}),
  };
}

function effectiveTokenCap(
  candidate: DecisionCandidate,
  env: Env,
): { cap: number; source: "learned" | "tpm" | "context" } {
  const limits = resolveProviderLimits(candidate.providerId, candidate.model, env, {
    vision: candidate.vision,
    tools: candidate.tools,
  });
  const learned = learnedTokenCap(candidate.providerId, candidate.model);
  const tpm = limits.tpmLimit;
  let cap = limits.contextWindow;
  let source: "learned" | "tpm" | "context" = "context";
  if (tpm !== undefined && tpm < cap) {
    cap = tpm;
    source = "tpm";
  }
  if (learned !== undefined && learned < cap) {
    cap = learned;
    source = "learned";
  }
  return { cap, source };
}

function healthOf(providerId: string): ProviderHealth {
  const id = canonicalId(providerId);
  const existing = healthByProvider.get(id);
  if (existing) return existing;
  const created = { cooldownUntil: 0, consecutiveFailures: 0 };
  healthByProvider.set(id, created);
  return created;
}

export function providerCooldownUntil(providerId: string): number {
  return healthOf(providerId).cooldownUntil;
}

export function isProviderCoolingDown(providerId: string, now = inferenceDecisionNow()): boolean {
  return providerCooldownUntil(providerId) > now;
}

/**
 * Rank candidates for one live request. Skips providers that cannot fit the
 * estimated tokens or lack required vision/tools, and demotes cooled-down ones.
 * If every candidate is filtered, the original chain is restored so a
 * single-provider install still attempts the call.
 */
export function decideInferenceRoute(
  request: InferenceRouteRequest,
  candidates: DecisionCandidate[],
  env: Env = process.env,
  now = inferenceDecisionNow(),
): InferenceRouteDecision {
  const estimate = estimateInferenceRequestTokens(request.messages, request.tools);
  const reasons: DecisionReason[] = [];
  const eligible: DecisionCandidate[] = [];
  const demoted: DecisionCandidate[] = [];

  for (const candidate of candidates) {
    const limits = resolveProviderLimits(candidate.providerId, candidate.model, env, {
      vision: candidate.vision,
      tools: candidate.tools,
    });
    const vision = candidate.vision ?? limits.vision;
    const tools = candidate.tools ?? limits.tools;
    const { cap, source } = effectiveTokenCap(candidate, env);

    if (estimate.needsVision && !vision) {
      reasons.push({
        providerId: candidate.providerId,
        model: candidate.model,
        disposition: "skipped",
        code: "vision",
        detail: `${candidate.providerId} cannot accept images on this turn`,
      });
      continue;
    }
    if (estimate.needsTools && !tools) {
      reasons.push({
        providerId: candidate.providerId,
        model: candidate.model,
        disposition: "skipped",
        code: "tools",
        detail: `${candidate.providerId} does not support tool calling`,
      });
      continue;
    }
    if (estimate.total > cap) {
      reasons.push({
        providerId: candidate.providerId,
        model: candidate.model,
        disposition: "skipped",
        code: source === "learned" ? "learned_cap" : "token_cap",
        detail: `${candidate.providerId} cap ${cap} is below estimated ${estimate.total} tokens`,
      });
      continue;
    }
    if (isProviderCoolingDown(candidate.providerId, now)) {
      demoted.push(candidate);
      reasons.push({
        providerId: candidate.providerId,
        model: candidate.model,
        disposition: "demoted",
        code: "cooldown",
        detail: `${candidate.providerId} is cooling down until ${providerCooldownUntil(candidate.providerId)}`,
      });
      continue;
    }
    eligible.push(candidate);
    reasons.push({
      providerId: candidate.providerId,
      model: candidate.model,
      disposition: "eligible",
      code: "ok",
      detail: `${candidate.providerId} can take ~${estimate.total} tokens`,
    });
  }

  let ranked = [...eligible, ...demoted];
  let restoredBecauseFiltered = false;
  if (ranked.length === 0 && candidates.length > 0) {
    ranked = [...candidates];
    restoredBecauseFiltered = true;
    for (const candidate of candidates) {
      reasons.push({
        providerId: candidate.providerId,
        model: candidate.model,
        disposition: "restored",
        code: "all_filtered",
        detail: `every candidate was filtered; trying ${candidate.providerId} as best available`,
      });
    }
  } else if (eligible.length === 0 && demoted.length > 0) {
    for (const candidate of demoted) {
      reasons.push({
        providerId: candidate.providerId,
        model: candidate.model,
        disposition: "restored",
        code: "all_cooled",
        detail: `every remaining candidate is cooling down; still trying ${candidate.providerId}`,
      });
    }
  }

  const selected = ranked[0];
  if (selected) {
    const existing = reasons.find(
      (reason) => reason.providerId === selected.providerId && reason.disposition !== "restored",
    );
    if (existing) existing.disposition = "selected";
  }

  return {
    estimatedTokens: estimate.total,
    needsVision: estimate.needsVision,
    needsTools: estimate.needsTools,
    rankedProviderIds: ranked.map((candidate) => candidate.providerId),
    selectedProviderId: selected?.providerId ?? null,
    reasons,
    restoredBecauseFiltered,
  };
}

export class DecisionRouter {
  constructor(private readonly env: Env = process.env) {}

  decide(request: InferenceRouteRequest, candidates: DecisionCandidate[]): InferenceRouteDecision {
    return decideInferenceRoute(request, candidates, this.env);
  }

  learnFromError(providerId: string, err: unknown, model?: string): number | undefined {
    const classified = classifyInferenceError(err);
    if (classified.learnedLimit) {
      recordLearnedTokenCap(providerId, classified.learnedLimit, model);
    }
    return classified.learnedLimit;
  }
}

function collectErrorText(err: unknown, depth = 0): string {
  if (err == null || depth > 3) return "";
  if (typeof err === "string") return err;
  if (typeof err !== "object") return String(err);
  const e = err as {
    message?: unknown;
    responseBody?: unknown;
    data?: unknown;
    cause?: unknown;
    error?: unknown;
  };
  const parts = [
    typeof e.message === "string" ? e.message : "",
    typeof e.responseBody === "string" ? e.responseBody : "",
    e.data !== undefined ? safeJson(e.data) : "",
    e.error !== undefined ? collectErrorText(e.error, depth + 1) : "",
    e.cause !== undefined ? collectErrorText(e.cause, depth + 1) : "",
  ];
  return parts.filter(Boolean).join(" ");
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function errorStatus(err: unknown, depth = 0): number | undefined {
  if (!err || typeof err !== "object" || depth > 3) return undefined;
  const e = err as { statusCode?: unknown; status?: unknown; cause?: unknown };
  const status = e.statusCode ?? e.status;
  if (typeof status === "number" && Number.isFinite(status)) return status;
  return errorStatus(e.cause, depth + 1);
}

function headerValue(headers: unknown, name: string): string | undefined {
  if (!headers) return undefined;
  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    return headers.get(name) ?? undefined;
  }
  if (typeof headers === "object") {
    const record = headers as Record<string, unknown>;
    const direct = record[name] ?? record[name.toLowerCase()] ?? record["Retry-After"];
    if (typeof direct === "string") return direct;
    if (typeof direct === "number") return String(direct);
  }
  return undefined;
}

function retryAfterMs(err: unknown): number | undefined {
  if (!err || typeof err !== "object") return undefined;
  const e = err as {
    responseHeaders?: unknown;
    headers?: unknown;
    retryAfter?: unknown;
    cause?: unknown;
  };
  if (typeof e.retryAfter === "number" && e.retryAfter > 0) {
    return e.retryAfter < 1_000 ? e.retryAfter * 1_000 : e.retryAfter;
  }
  const raw =
    headerValue(e.responseHeaders, "retry-after") ?? headerValue(e.headers, "retry-after");
  if (raw) {
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1_000);
    const date = Date.parse(raw);
    if (Number.isFinite(date)) return Math.max(0, date - inferenceDecisionNow());
  }
  return e.cause ? retryAfterMs(e.cause) : undefined;
}

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw.replaceAll(",", ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/** Pull a concrete token/TPM/context cap out of a provider error message. */
export function parseLearnedTokenLimit(err: unknown): number | undefined {
  const text = collectErrorText(err);
  if (!text) return undefined;
  const patterns = [
    /limit\s*[:=]?\s*([\d,]+)/i,
    /tokens per min(?:ute)?(?:\s*\(tpm\))?[^\d]{0,48}([\d,]+)/i,
    /maximum context length(?: is)?\s*([\d,]+)/i,
    /context(?: window)?(?: length)?(?: of| is|:)?\s*([\d,]+)\s*tokens/i,
    /max(?:imum)?(?:_|\s+)?tokens?\s*[:=]?\s*([\d,]+)/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    const value = parsePositiveInt(match?.[1]);
    if (value) return value;
  }
  return undefined;
}

function messageLooksLike(text: string, needles: string[]): boolean {
  return needles.some((needle) => text.includes(needle));
}

export function classifyInferenceError(err: unknown): ClassifiedInferenceError {
  if (!err || typeof err !== "object") {
    return { kind: "transient", retryable: true, message: String(err ?? "") };
  }
  const named = err as { name?: string };
  if (named.name === "AbortError") {
    return { kind: "fatal", retryable: false, message: collectErrorText(err) };
  }
  const status = errorStatus(err);
  const message = collectErrorText(err);
  const text = message.toLowerCase();
  const retryAfter = retryAfterMs(err);
  const learnedLimit = parseLearnedTokenLimit(err);

  const payloadNeedles = [
    "context_length_exceeded",
    "maximum context length",
    "tokens per minute",
    "tokens per min",
    "request too large",
    "too many tokens",
    "token limit",
    "prompt is too long",
    "context window",
  ];
  if (
    status === 413 ||
    ((status === 400 || status === undefined) && messageLooksLike(text, payloadNeedles)) ||
    messageLooksLike(text, payloadNeedles)
  ) {
    return {
      kind: "payload_limit",
      retryable: true,
      ...(status !== undefined ? { status } : {}),
      ...(learnedLimit !== undefined ? { learnedLimit } : {}),
      message,
    };
  }

  if (
    status === 401 ||
    status === 402 ||
    status === 403 ||
    status === 404 ||
    messageLooksLike(text, [
      "insufficient_quota",
      "credit balance",
      "decommissioned",
      "model_not_found",
      "model not found",
      "unauthorized",
      "invalid api key",
      "payment required",
    ])
  ) {
    return {
      kind: "auth_billing",
      retryable: true,
      ...(status !== undefined ? { status } : {}),
      message,
    };
  }

  if (
    status === 408 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    status === 529 ||
    messageLooksLike(text, [
      "rate limit",
      "quota",
      "overloaded",
      "timeout",
      "econnreset",
      "etimedout",
      "fetch failed",
      "network",
    ])
  ) {
    const timeout = messageLooksLike(text, ["timeout", "etimedout"]) || status === 408;
    return {
      kind: timeout
        ? "timeout"
        : status === 429 || text.includes("rate limit")
          ? "rate_limit"
          : "transient",
      retryable: true,
      ...(status !== undefined ? { status } : {}),
      ...(retryAfter !== undefined ? { retryAfterMs: retryAfter } : {}),
      message,
    };
  }

  // Providers differ in the request shapes they accept, so another one may still answer.
  if (status !== undefined && status >= 400 && status < 500) {
    return { kind: "rejected", retryable: true, status, message };
  }

  return {
    kind: "transient",
    retryable: true,
    ...(status !== undefined ? { status } : {}),
    message,
  };
}

export function isRetryableInferenceError(err: unknown): boolean {
  return classifyInferenceError(err).retryable;
}

function cooldownFor(kind: InferenceErrorKind, failures: number, retryAfterMs?: number): number {
  if (kind === "payload_limit" || kind === "fatal") return 0;
  if (kind === "auth_billing") {
    const grown = Math.min(AUTH_COOLDOWN_MAX_MS, AUTH_COOLDOWN_MS * 2 ** Math.max(0, failures - 1));
    return retryAfterMs && retryAfterMs > 0 ? Math.max(grown, retryAfterMs) : grown;
  }
  const grown = Math.min(
    RATE_LIMIT_COOLDOWN_MAX_MS,
    RATE_LIMIT_COOLDOWN_MS * 2 ** Math.max(0, failures - 1),
  );
  return retryAfterMs && retryAfterMs > 0 ? Math.max(grown, retryAfterMs) : grown;
}

export function recordProviderSuccess(providerId: string): void {
  const health = healthOf(providerId);
  health.cooldownUntil = 0;
  health.consecutiveFailures = 0;
  health.lastKind = undefined;
}

export function recordProviderFailure(
  providerId: string,
  err: unknown,
  model?: string,
): ClassifiedInferenceError {
  const classified = classifyInferenceError(err);
  if (classified.learnedLimit) {
    recordLearnedTokenCap(providerId, classified.learnedLimit, model);
  }
  if (classified.kind === "payload_limit") {
    return classified;
  }
  const health = healthOf(providerId);
  health.consecutiveFailures += 1;
  health.lastKind = classified.kind;
  const wait = cooldownFor(classified.kind, health.consecutiveFailures, classified.retryAfterMs);
  if (wait > 0) health.cooldownUntil = inferenceDecisionNow() + wait;
  return classified;
}

export function benchProvider(providerId: string, ms: number): void {
  if (ms <= 0) return;
  const health = healthOf(providerId);
  health.cooldownUntil = Math.max(health.cooldownUntil, inferenceDecisionNow() + ms);
  health.lastKind = "timeout";
}

export function clearProviderCooldown(providerId: string): void {
  const health = healthOf(providerId);
  health.cooldownUntil = 0;
}
