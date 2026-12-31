/**
 * Provider readiness without printing secrets.
 * A strict pin reports the missing key and does not name a substitute.
 */

export interface ProviderReadinessInput {
  providerId: string;
  model: string;
  keyPresent: boolean;
  vision: boolean;
  strict: boolean;
}

export interface ProviderReadiness {
  providerId: string;
  model: string;
  ready: boolean;
  vision: boolean;
  reason: string;
}

export function providerReadiness(input: ProviderReadinessInput): ProviderReadiness {
  if (!input.keyPresent) {
    return {
      providerId: input.providerId,
      model: input.model,
      ready: false,
      vision: input.vision,
      reason: input.strict ? "pinned provider key is missing" : "provider key is missing",
    };
  }
  if (!input.vision) {
    return {
      providerId: input.providerId,
      model: input.model,
      ready: false,
      vision: false,
      reason: "model has no vision",
    };
  }
  return {
    providerId: input.providerId,
    model: input.model,
    ready: true,
    vision: true,
    reason: "",
  };
}
