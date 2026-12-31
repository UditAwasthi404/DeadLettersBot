/** Settings readiness for the selected provider. Never includes a key. */

export interface ProviderSetupInput {
  providerId: string;
  model: string;
  keyDraft: string;
  ollamaDetected: boolean;
  effectiveProviderId?: string;
  effectiveModel?: string;
  fallbackReason?: string;
}

export interface ProviderSetupView {
  requested: string;
  effective: string;
  strict: boolean;
  ready: boolean;
  reason: string;
}

export function providerSetupView(input: ProviderSetupInput): ProviderSetupView {
  const providerId = input.providerId.trim();
  const model = input.model.trim();
  const strict = Boolean(providerId && model);
  const requested = strict ? `${providerId} / ${model}` : providerId || model ? `${providerId || "default"} / ${model || "default"}` : "Auto";
  const effective =
    input.effectiveProviderId && input.effectiveModel
      ? `${input.effectiveProviderId} / ${input.effectiveModel}`
      : "not recorded yet";
  if (input.ollamaDetected && !providerId) {
    return { requested, effective, strict, ready: true, reason: "local Ollama is available" };
  }
  if (strict && !input.keyDraft.trim() && providerId !== "ollama") {
    return {
      requested,
      effective,
      strict,
      ready: false,
      reason: "strict pin stays on this provider; paste a key if none is saved",
    };
  }
  return {
    requested,
    effective,
    strict,
    ready: true,
    reason: input.fallbackReason?.trim() || (strict ? "strict pin" : "Auto may choose another provider"),
  };
}
