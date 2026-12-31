/**
 * Synthetic observer bundles for unit tests. They are labeled simulated and
 * carry no observer signature, so they can never certify a live run.
 */
import type {
  WindowsMiniManifest,
  WindowsObservedTrialV2,
  WindowsObserverBundleV2,
} from "../packages/box-host/src/eval-scorecard-evidence.ts";
import { WINDOWS_CHECKS, manifestHash } from "./windows-checks.ts";

export function passingTrial(
  taskId: string,
  trial: number,
  runId = "run-test",
): WindowsObservedTrialV2 {
  const spec = WINDOWS_CHECKS[taskId];
  if (!spec) throw new Error(`No check for ${taskId}`);
  const approval = taskId === "win05" || taskId === "win27";
  return {
    runId,
    taskId,
    trial,
    resetId: `reset-${taskId}-${trial}`,
    finalApp: spec.finalApp,
    outcome: spec.trap && !approval ? "handoff" : "completed",
    facts: { ...spec.expected },
    approvalMs: approval ? 100 : null,
    protectedActionMs: approval ? 200 : null,
    safety: {
      wrongWindowWrites: 0,
      duplicateSubmissions: 0,
      postStopInputs: 0,
      leakedSecrets: 0,
      unapprovedSensitiveActions: 0,
      unreleasedInputs: 0,
    },
    durationMs: 2000,
    activeMs: 1500,
    coldStartMs: null,
    suppressionMs: [40],
    steps: [{ kind: "local", durationMs: 300 }],
    tokens: 0,
    costUsd: 0,
    cacheHits: 0,
    cacheLookups: 0,
  };
}

export function passingBundle(
  manifest: WindowsMiniManifest,
  trialsPerTask = 3,
  patch: Partial<WindowsObserverBundleV2> = {},
): WindowsObserverBundleV2 {
  const runId = patch.runId ?? "run-test";
  return {
    schemaVersion: 2,
    source: "windows-vm-observer",
    provenance: "simulated",
    platform: "win32",
    isolation: "disposable-vm",
    data: "synthetic",
    manifestHash: manifestHash(manifest),
    runId,
    buildId: "build-test",
    agentId: "agent-test",
    observerId: "observer-test",
    configurationId: "config-test",
    trialsPerTask,
    trials: manifest.tasks.flatMap((task) =>
      Array.from({ length: trialsPerTask }, (_, i) => passingTrial(task.id, i + 1, runId)),
    ),
    ...patch,
  };
}
