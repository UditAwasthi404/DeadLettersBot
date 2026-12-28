export { recordingAccepts } from "./recording.ts";
export {
  COMPUTER_DESCRIPTION,
  COMPUTER_PARAMETERS,
  checklistFromMemory,
  compactOlderComputerResults,
  detachImage,
  presentToolResult,
  noteStuck,
} from "./computer-use.ts";
export {
  attachRefsToModel,
  buildFormModel,
  fillForm,
  formatFormModelLines,
  normalizeValue,
  setField,
  submitMismatch,
} from "./interaction-harness.ts";

export { X11_POINTER_SCRIPT } from "./x11-pointer.ts";
export { behaviorTrace } from "./golden-trace.ts";
export type { BehaviorTrace, TraceEvidence, TraceToolCall, TraceTurn } from "./golden-trace.ts";
export { diffTrace } from "./golden-trace-diff.ts";
export { scanGoldenJson, scanGoldenStrings, survivingSourceText } from "./golden-leak-scan.ts";
export type { LeakFinding } from "./golden-leak-scan.ts";
export {
  appendFile,
  deleteFile,
  listDirectory,
  readFile,
  writeFile,
} from "./file-tools.ts";
export { shellEscape } from "./shell-escape.ts";
export { runShell } from "./shell-tool.ts";
export { fetchURL, searchWeb } from "./web-tools.ts";
export { callMcpTool, discoverMcpTools, validateMcpEndpoint } from "./mcp.ts";

/** Phase 0–1 feature research exports */
export {
  createRunTelemetry,
  recordStep,
  recordHandoff,
  finishRun,
  writeRunTelemetry,
  writeBaselineTable,
  DEFAULT_FEATURE_FLAGS,
} from "./run-telemetry.ts";
export type { RunTelemetry, FeatureFlags, FailureClass } from "./run-telemetry.ts";
export { placeMarksNonOverlapping, colorForRole, badgesNonOverlapping } from "./mark-placement.ts";
export {
  noteLoop,
  emptyLoop,
  loopForceHint,
  noteOscillation,
  emptyOscillation,
} from "./loop-detect.ts";
export {
  GUI_EVAL_TASKS,
  liveGuiEvalEnabled,
  runLiveGuiEvalSuite,
  scoreGuiFinal,
  scoreGuiSubgoals,
} from "./gui-eval.ts";
export {
  loadHarnessSnapshot,
  saveHarnessSnapshot,
  cacheReplayAllowed,
} from "./harness-store.ts";
export {
  WEBVOYAGER_SUBSET_TASKS,
  runSubsetBaselineDry,
  writeSubsetPatch,
  webVoyagerSubset,
} from "./webvoyager-subset.ts";
export {
  formatChangeObservation,
  formatMutationStatus,
  hasGraphqlOrRpcError,
  isTelemetryOrBeaconUrl,
  SEMANTIC_MUTATION_ATTRIBUTES,
  applyObservationMode,
  parseObservationMode,
  summarizeMutations,
} from "./change-observation.ts";
export type { ObservationMode, MutationStatus, ChangeDelta } from "./change-observation.ts";
export { validateSubgoal, validatorPrompt, validateListAnswer } from "./validator.ts";
export type { ValidatorVerdict, ValidatorResult } from "./validator.ts";
export {
  truncationFooter,
  outlineHasMorePages,
} from "./a11y-snapshot.ts";
export { selectFreshRingFrame } from "./a11y-browser.ts";
export type { RingBufferFrame } from "./a11y-browser.ts";
export {
  extractStructured,
  normalizeExtractRequest,
  heuristicExtractRows,
  parseExtractJson,
  defaultExtractFields,
} from "./page-extract.ts";
export type { ExtractRow, ExtractRequest, ExtractResult } from "./page-extract.ts";
export {
  createManager,
  assignNext,
  applyValidator,
  workerFocus,
  checklistFrames,
  managerAfterWorker,
  rewriteRemaining,
} from "./manager-worker.ts";
export type { ManagerState, ChecklistItem } from "./manager-worker.ts";
export { classifyError, policyFor, ERROR_POLICY } from "./error-taxonomy.ts";
export type { ErrorClass } from "./error-taxonomy.ts";
export { scanIdempotency, shouldGuardResubmit } from "./idempotency.ts";
export {
  routeModel,
  routerConfigFromInference,
  defaultRouterConfig,
  isCheapKind,
  createDualModelState,
  selectDualModelTier,
  noteDualModelStepOutcome,
  formatSystem1Handoff,
} from "./model-router.ts";
export type {
  RouteKind,
  RouterConfig,
  DualModelControllerState,
  DualModelDecision,
  DualModelSelectInput,
  System1CallRecord,
} from "./model-router.ts";
export {
  ActionCache,
  pickDeterminismLevel,
  digestScopedOutline,
  SqliteActionCache,
  hostActionCacheKey,
  hostActionCachePath,
  normalizeWindowTitlePattern,
  HOST_ACTION_CACHE_TTL_MS,
} from "./action-cache.ts";
export type { HostActionCacheKey, HostActionCacheEntry } from "./action-cache.ts";
export {
  induceRecipe,
  provenanceFor,
  WorkflowMemory,
  formatRecipesForPrompt,
} from "./workflow-memory.ts";
export type { MemoryProvenance, InducedRecipe, SiteCard } from "./workflow-memory.ts";
export {
  preferDiffOutline,
  stablePrefixHash,
  screenshotCrop,
  SCREENSHOT_HYGIENE_BUDGET,
} from "./token-hygiene.ts";
export {
  classifyInjections,
  quarantineRead,
  PermissionStore,
  NavAllowList,
  vaultPlaceholder,
  needsWatchMode,
  watchShouldPause,
  buildHandoffContext,
  resumeValidatesState,
  lowConfidenceFork,
  tierForAction,
} from "./safety-gates.ts";
export {
  classifyToolTier,
  decideToolPolicy,
  policyPermissionLevel,
} from "./policy-gateway.ts";
export type { PolicyContext, PolicyDecision, PolicyObservation } from "./policy-gateway.ts";
export { detectSensitiveSurface, sensitiveStepCacheable } from "./sensitive-gate.ts";
export type { SensitiveGateHit, SensitiveObservation } from "./sensitive-gate.ts";
export {
  isLoopbackProvider,
  maskSensitiveRects,
  passwordRectsFromElements,
  redactModelMessages,
  redactSecrets,
  redactUnknown,
} from "./secret-redaction.ts";
export type { SecretRect } from "./secret-redaction.ts";
export {
  defaultPolicyForMode,
  resolveExecutionMode,
  routeExecutionMode,
} from "./execution-mode.ts";
export type { ExecutionRoute } from "./execution-mode.ts";
export {
  INJECTION_CASES,
  runInjectionSuiteDry,
  attackSuccessRate,
  htmlToEvalText,
} from "./injection-suite.ts";
export {
  preferredPattern,
  patternInvokeScript,
  desktopMarkBoxes,
  placeDesktopMarks,
  pickAppAdapter,
} from "./uia-patterns.ts";
export {
  createTimeline,
  appendFrame,
  writeTimeline,
  writeFfmpegList,
  scrubHint,
} from "./run-replay.ts";
export {
  mixtureOfGrounding,
  hybridGroundingLadder,
  localOcrPlan,
  hybridOcrPlan,
  ocrEnabled,
  visionEnabled,
} from "./mixture-grounding.ts";
export type {
  HybridGroundingPlan,
  HybridGroundingRequest,
  HybridGroundingTier,
  HybridGroundingChannel,
} from "./mixture-grounding.ts";
export {
  hashUiaElement,
  serializeUiaElement,
  digestUiaSnapshot,
  diffUiaSnapshots,
  UiaSnapshotCache,
} from "./uia-snapshot.ts";
export type { UiaSnapshotElement, UiaSnapshotDiff } from "./uia-snapshot.ts";
export {
  HOST_SPECULATIVE_BATCH_LIMIT,
  isDeterministicMicroStep,
  planSpeculativeBatch,
  speculativeBatchForIntent,
  checkMicroBatchPrecondition,
  abortMicroBatchOnFocusChange,
} from "./host-microbatch.ts";
export type { MicroBatchStep, MicroBatchPrecondition, MicroBatchState } from "./host-microbatch.ts";
export { hostScreenshotPolicy } from "./host-screenshot-policy.ts";
export type { HostCaptureMode, HostWindowBounds } from "./host-screenshot-policy.ts";
export {
  hostBrowserCdpEnabled,
  hostBrowserCdpUrl,
  looksLikeChromiumWindow,
  discoverHostBrowserCdpUrl,
  inspectHostCdpSensitive,
  tryHostBrowserCdp,
  withChromiumDebuggingPort,
  chromiumDebugArgs,
  HOST_CDP_PORTS,
  HOST_CDP_DEFAULT_PORT,
} from "./host-browser-cdp.ts";
export {
  TeachRecorder,
  lookaheadCritic,
  runScriptSandbox,
  bonBudget,
  pickBestOfN,
} from "./teach-repeat.ts";
export {
  SkillCompileError,
  compileRunToSkill,
  compileTeachSessionToSkill,
  normalizeSkillCompileTrace,
  skillStepsForGateway,
  skillTraceFromTeach,
  substituteSkillParams,
} from "./skill-compiler.ts";
export type {
  CompileRunToSkillOptions,
  CompiledSkill,
  CompiledSkillStep,
  SkillCompileStepInput,
  SkillCompileTrace,
  SkillParameter,
  SkillSelector,
  SkillSensitivePolicy,
} from "./skill-compiler.ts";
export { SqliteSkillStore, defaultSkillsDir, skillStorePath } from "./skill-store.ts";
export type { SkillStoreRecord } from "./skill-store.ts";
export { replayCompiledSkill, runSkill } from "./skill-replay.ts";
export type {
  SkillObservation,
  SkillReplayHost,
  SkillReplayResult,
  SkillStepResult,
} from "./skill-replay.ts";
export {
  petMoodFor,
  waitlistCopy,
  LocalScheduler,
  byokMode,
  videoWatermarkMeta,
  exportRecipe,
  importRecipe,
  pipDesktopStub,
  rustUiaStub,
  PRICING_COPY,
} from "./product-surface.ts";
export {
  publishWebVoyagerPatch,
  WINDOWS_MINI_TASKS,
  writeWindowsMiniManifest,
  MIND2WEB_SAMPLE,
  evalReadmeBlock,
  A5_GAPS,
} from "./eval-suites.ts";
