/**
 * Per-role provider + model routing.
 * Cheap roles prefer free/fast specialists; planner and verifier prefer frontier vision models.
 * A single configured provider still serves every role.
 */

import {
  type Env,
  canonicalProviderId,
  configuredProviderNames,
  resolveProviderSpec,
  resolvedProviderNames,
} from "./provider-spec.ts";
import type { InferencePurpose, ProviderFactory } from "./session.ts";

export type InferenceRole =
  | "intent"
  | "summarization"
  | "executor"
  | "main"
  | "planner"
  | "verifier";

export type RoleTier = "cheap" | "executor" | "frontier";

export interface RoleRoute {
  role: InferenceRole;
  purpose: InferencePurpose;
  tier: RoleTier;
  providerIds: string[];
  models: Partial<Record<string, string>>;
  /** Strict bot pin: the chain contains only the requested provider and model. */
  exclusive?: boolean;
  requestedProviderId?: string;
  requestedModel?: string;
}

export interface RoleRouteOptions {
  pinnedProviderId?: string;
  pinnedModel?: string;
}

const CHEAP_ORDER = [
  "nvidia",
  "google",
  "groq",
  "cerebras",
  "deepseek",
  "together",
  "fireworks",
  "ollama",
  "openrouter",
  "openai",
  "anthropic",
  "xai",
  "openai-compatible",
] as const;

const EXECUTOR_ORDER = [
  "nvidia",
  "deepseek",
  "groq",
  "cerebras",
  "google",
  "together",
  "fireworks",
  "ollama",
  "openrouter",
  "openai",
  "anthropic",
  "xai",
  "openai-compatible",
] as const;

const FRONTIER_ORDER = [
  "nvidia",
  "xai",
  "google",
  "anthropic",
  "openai",
  "deepseek",
  "openrouter",
  "together",
  "fireworks",
  "groq",
  "cerebras",
  "ollama",
  "openai-compatible",
] as const;

const VISION_PREFERRED = new Set([
  "nvidia",
  "xai",
  "google",
  "anthropic",
  "openai",
  "deepseek",
  "openrouter",
  "together",
  "fireworks",
]);

function read(env: Env, name: string): string {
  return env[name]?.replaceAll("\r", "").trim() ?? "";
}

export function roleTier(role: InferenceRole): RoleTier {
  if (role === "executor") return "executor";
  if (role === "intent" || role === "summarization") return "cheap";
  return "frontier";
}

export function purposeForRole(role: InferenceRole): InferencePurpose {
  if (role === "executor") return "executor";
  if (role === "intent" || role === "summarization") return "summarization";
  return "main";
}

function preferenceOrder(role: InferenceRole): readonly string[] {
  const tier = roleTier(role);
  if (tier === "cheap") return CHEAP_ORDER;
  if (tier === "executor") return EXECUTOR_ORDER;
  return FRONTIER_ORDER;
}

function envRolePrefix(role: InferenceRole): string {
  if (role === "planner") return "PLANNER";
  if (role === "summarization") return "SUMMARIZATION";
  return role.toUpperCase();
}

function firstEnv(env: Env, names: string[]): string {
  for (const name of names) {
    const value = read(env, name);
    if (value) return value;
  }
  return "";
}

function explicitProvider(role: InferenceRole, env: Env): string {
  const prefix = envRolePrefix(role);
  const names = [`AGENTOS_${prefix}_PROVIDER`];
  if (role === "summarization") names.push("AGENTOS_SUMMARY_PROVIDER");
  if (role === "verifier") names.push("AGENTOS_VERIFY_PROVIDER");
  if (role === "planner" || role === "main") names.push("AGENTOS_FRONTIER_PROVIDER");
  if (role === "intent" || role === "summarization" || role === "executor") {
    names.push("AGENTOS_CHEAP_PROVIDER");
  }
  const raw = firstEnv(env, names);
  return raw ? (canonicalProviderId(raw) ?? raw) : "";
}

function explicitModel(role: InferenceRole, env: Env, providerId: string, primary: boolean): string {
  const prefix = envRolePrefix(role);
  const names = [`AGENTOS_${prefix}_MODEL`];
  if (role === "summarization") names.push("AGENTOS_SUMMARY_MODEL");
  if (role === "verifier") names.push("AGENTOS_VERIFY_MODEL");
  // A role's model name belongs to its preferred provider. Sending that same
  // name to a different API makes an otherwise viable fallback fail.
  const roleModel = primary ? firstEnv(env, names) : "";
  if (roleModel) return roleModel;
  const tier = roleTier(role) === "frontier" ? "FRONTIER" : "CHEAP";
  const owner = read(env, `AGENTOS_${tier}_PROVIDER`);
  if (owner ? (canonicalProviderId(owner) ?? owner) === providerId : primary) {
    const tierModel = read(env, `AGENTOS_${tier}_MODEL`);
    if (tierModel) return tierModel;
  }
  if (providerId === "xai") {
    if (role === "intent") return read(env, "AGENTOS_INTENT_XAI_MODEL");
    if (role === "summarization") return read(env, "XAI_SUMMARY_MODEL");
    if (role === "verifier") {
      return read(env, "AGENTOS_VERIFY_XAI_MODEL") || read(env, "XAI_MODEL");
    }
    if (role === "executor") return read(env, "XAI_EXECUTOR_MODEL");
  }
  return "";
}

function defaultModelForRole(role: InferenceRole, providerId: string, env: Env): string {
  const purpose = purposeForRole(role);
  try {
    return resolveProviderSpec(providerId, env, { purpose }).model;
  } catch {
    try {
      return resolveProviderSpec(
        providerId,
        { ...env, INFERENCE_API_KEY: "placeholder" },
        { purpose },
      ).model;
    } catch {
      return "";
    }
  }
}

function unique(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    const canonical = canonicalProviderId(id) ?? id;
    if (!canonical || seen.has(canonical)) continue;
    seen.add(canonical);
    out.push(canonical);
  }
  return out;
}

function availableProviderIds(env: Env, pool: ProviderFactory[] | undefined): string[] {
  if (pool?.length) {
    return unique(pool.map((provider) => provider.id));
  }
  return unique(resolvedProviderNames(env));
}

function orderForRole(role: InferenceRole, available: string[], env: Env): string[] {
  if (available.length <= 1) return available;
  const preferred = preferenceOrder(role);
  const ranked = [
    ...preferred.filter((id) => available.includes(id)),
    ...available.filter((id) => !preferred.includes(id as (typeof preferred)[number])),
  ];
  if (role !== "verifier") return ranked;
  const seeing = ranked.filter((id) => VISION_PREFERRED.has(id) || id === "openai-compatible");
  const rest = ranked.filter((id) => !seeing.includes(id));
  return [...seeing, ...rest];
}

/**
 * Resolve the provider chain and per-provider models for one task role.
 * Explicit env overrides win; otherwise free-first / cost-aware defaults apply
 * when more than one provider is available.
 */
export function resolveRoleRoute(
  role: InferenceRole,
  env: Env = process.env,
  options?: RoleRouteOptions,
  pool?: ProviderFactory[],
): RoleRoute {
  const purpose = purposeForRole(role);
  const tier = roleTier(role);
  const available = availableProviderIds(env, pool);
  const pinned = options?.pinnedProviderId
    ? (canonicalProviderId(options.pinnedProviderId) ?? options.pinnedProviderId)
    : "";
  const pinnedModel = options?.pinnedModel?.trim() ?? "";
  const actionRole = role === "main" || role === "executor" || role === "planner" || role === "verifier";
  // A saved provider+model pair is a strict pin for computer-control decisions.
  // Auxiliary roles keep their own cheap/frontier settings.
  const strictPin = Boolean(pinned && pinnedModel && actionRole);
  const overrideProvider = explicitProvider(role, env);

  let providerIds = orderForRole(role, available, env);
  if (strictPin) {
    providerIds = [pinned];
  } else if (overrideProvider) {
    providerIds = unique([
      overrideProvider,
      ...providerIds.filter((id) => id !== overrideProvider),
    ]);
  } else if (pinned && (tier === "frontier" || available.length === 1)) {
    providerIds = unique([pinned, ...providerIds.filter((id) => id !== pinned)]);
  }

  if (providerIds.length === 0 && pinned) providerIds = [pinned];
  if (providerIds.length === 0) providerIds = unique(resolvedProviderNames(env));

  const configured = configuredProviderNames(env)[0];
  const firstProvider = configured && canonicalProviderId(configured);
  const fallbackEnv = purpose === "executor" && env.INFERENCE_EXECUTOR_MODEL
    ? { ...env, INFERENCE_EXECUTOR_MODEL: undefined }
    : env;
  const models: Partial<Record<string, string>> = {};
  for (const id of providerIds) {
    const primary = id === providerIds[0];
    const override = explicitModel(role, env, id, primary);
    const pinnedForRole =
      pinned && id === pinned && pinnedModel && (strictPin || tier === "frontier")
        ? pinnedModel
        : "";
    const configuredModel = id === firstProvider && purpose === "main" ? read(env, "INFERENCE_MODEL") : "";
    const model =
      pinnedForRole || override || configuredModel || defaultModelForRole(role, id, primary ? env : fallbackEnv);
    if (model) models[id] = model;
  }

  return {
    role,
    purpose,
    tier,
    providerIds,
    models,
    ...(strictPin
      ? { exclusive: true, requestedProviderId: pinned, requestedModel: pinnedModel }
      : {}),
  };
}

/** Reorder factories to match a role route, keeping unknown extras at the end. */
export function providersForRole(
  providers: ProviderFactory[],
  route: RoleRoute,
): ProviderFactory[] {
  const byId = new Map<string, ProviderFactory>();
  for (const provider of providers) {
    const id = canonicalProviderId(provider.id) ?? provider.id;
    if (!byId.has(id)) byId.set(id, provider);
    if (!byId.has(provider.id)) byId.set(provider.id, provider);
  }
  const ordered: ProviderFactory[] = [];
  const used = new Set<ProviderFactory>();
  for (const id of route.providerIds) {
    const provider = byId.get(id);
    if (!provider || used.has(provider)) continue;
    ordered.push(provider);
    used.add(provider);
  }
  if (!route.exclusive) {
    for (const provider of providers) {
      if (!used.has(provider)) ordered.push(provider);
    }
  }
  return ordered;
}
