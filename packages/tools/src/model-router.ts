/**
 * E2 — Model router: validation/extraction/summary → cheap; planning/recovery → frontier.
 * Config via bot inferenceSettings + env.
 */

export type RouteKind =
  | "validate"
  | "extract"
  | "summary"
  | "plan"
  | "recover"
  | "act"
  | "ground";

export interface RouteTarget {
  kind: RouteKind;
  tier: "cheap" | "frontier";
  providerId?: string;
  model?: string;
}

export interface RouterConfig {
  cheapProviderId?: string;
  cheapModel?: string;
  frontierProviderId?: string;
  frontierModel?: string;
}

const CHEAP: ReadonlySet<RouteKind> = new Set(["validate", "extract", "summary"]);

export function defaultRouterConfig(): RouterConfig {
  return {
    cheapProviderId: process.env.AGENTOS_CHEAP_PROVIDER?.trim() || undefined,
    cheapModel: process.env.AGENTOS_CHEAP_MODEL?.trim() || undefined,
    frontierProviderId: process.env.AGENTOS_FRONTIER_PROVIDER?.trim() || undefined,
    frontierModel: process.env.AGENTOS_FRONTIER_MODEL?.trim() || undefined,
  };
}

/** Merge bot.inferenceSettings-style fields with env defaults. */
export function routerConfigFromInference(
  settings?: { providerId?: string; model?: string; cheapProviderId?: string; cheapModel?: string },
): RouterConfig {
  const base = defaultRouterConfig();
  return {
    cheapProviderId: settings?.cheapProviderId ?? base.cheapProviderId,
    cheapModel: settings?.cheapModel ?? base.cheapModel,
    frontierProviderId: settings?.providerId ?? base.frontierProviderId,
    frontierModel: settings?.model ?? base.frontierModel,
  };
}

export function routeModel(kind: RouteKind, config: RouterConfig = defaultRouterConfig()): RouteTarget {
  const tier = CHEAP.has(kind) ? "cheap" : "frontier";
  if (tier === "cheap") {
    return {
      kind,
      tier,
      providerId: config.cheapProviderId ?? config.frontierProviderId,
      model: config.cheapModel ?? config.frontierModel,
    };
  }
  return {
    kind,
    tier,
    providerId: config.frontierProviderId ?? config.cheapProviderId,
    model: config.frontierModel ?? config.cheapModel,
  };
}

export function isCheapKind(kind: RouteKind): boolean {
  return CHEAP.has(kind);
}
