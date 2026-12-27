export {
  applyStepUsage,
  buildCompactionRequest,
  buildSummaryCarrier,
  compactionStyleForProvider,
} from "./compaction.ts";
export type { CompactionStyle } from "./compaction.ts";
export {
  DecisionRouter,
  candidateFromSession,
  classifyInferenceError,
  decideInferenceRoute,
  estimateInferenceRequestTokens,
  learnedTokenCap,
  parseLearnedTokenLimit,
  recordLearnedTokenCap,
  resetDecisionState,
  resolveProviderLimits,
  subscribeInferenceDecisions,
} from "./decision-router.ts";
export type {
  ClassifiedInferenceError,
  DecisionCandidate,
  DecisionReason,
  InferenceDecisionEvent,
  InferenceErrorKind,
  InferenceRouteDecision,
  InferenceRouteRequest,
  ProviderLimitProfile,
  TokenEstimate,
} from "./decision-router.ts";
export {
  createFallbackSession,
  createRoleFallbackSession,
  FallbackSession,
  isRetryableInferenceError,
} from "./fallback.ts";
export { anthropicProvider, AnthropicSession } from "./providers/anthropic.ts";
export {
  compatibleAliasProvider,
  compatibleProvider,
  customProvider,
  CompatibleSession,
} from "./providers/compatible.ts";
export { geminiProvider, googleProvider, GoogleSession } from "./providers/google.ts";
export { mockProvider, MockSession } from "./providers/mock.ts";
export { nvidiaProvider, NvidiaSession } from "./providers/nvidia.ts";
export { ollamaProvider, OllamaSession } from "./providers/ollama.ts";
export { openaiProvider, OpenAISession } from "./providers/openai.ts";
export { openrouterProvider, OpenRouterSession } from "./providers/openrouter.ts";
export { xaiProvider, XaiSession } from "./providers/xai.ts";
export { ChatCompatSession, chatCompatProvider } from "./providers/chat-compat.ts";
export {
  cerebrasProvider,
  deepseekProvider,
  fireworksProvider,
  groqProvider,
  togetherProvider,
} from "./providers/specialists.ts";
export {
  MissingApiKeyError,
  PROVIDER_IDS,
  ProviderConfigError,
  autoRouteEnabled,
  canonicalProviderId,
  configuredProviderNames,
  prepareProviderMessages,
  providerConfigErrors,
  providerIsAvailable,
  resolveProviderSpec,
  resolvedProviderNames,
} from "./provider-spec.ts";
export type { ProviderCapabilities, ProviderSpec } from "./provider-spec.ts";
export {
  providersForRole,
  purposeForRole,
  resolveRoleRoute,
  roleTier,
} from "./role-router.ts";
export type { InferenceRole, RoleRoute, RoleRouteOptions, RoleTier } from "./role-router.ts";
export { InferenceNotReadyError, inferenceReady } from "./ready.ts";
export type {
  InferencePurpose,
  InferenceSession,
  InferenceStreamEvent,
  InferenceTool,
  ProviderFactory,
} from "./session.ts";
export { observeInferenceStream } from "./session.ts";
