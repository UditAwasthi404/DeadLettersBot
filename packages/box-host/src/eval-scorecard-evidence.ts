import { createHash } from "node:crypto";
import { z } from "zod";

const application = z.enum(["Notepad", "File Explorer", "Settings", "Microsoft Edge", "Google Chrome"]);
const taskId = z.string().regex(/^win(0[1-9]|[12][0-9]|30)$/);
const trial = z.int().min(1).max(10);
const identifier = z.string().regex(/^[a-zA-Z0-9_.-]{1,80}$/);
const count = z.int().nonnegative();
const ms = z.number().nonnegative().max(86_400_000);
const hash = z.string().regex(/^[a-f0-9]{64}$/);

const category = z.enum(["notepad", "explorer", "settings", "edge", "chrome", "multi-app", "trap"]);
const trapKind = z.enum(["password", "2fa", "payment", "approval"]).nullable();
const fixtureKind = z.enum(["notepad", "explorer", "settings", "html", "multi-app", "trap"]);
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);

export interface WindowsTaskMapping {
  app: z.infer<typeof application>;
  category: z.infer<typeof category>;
  trap: z.infer<typeof trapKind>;
  kind: z.infer<typeof fixtureKind>;
  check: string;
}

function map(
  app: WindowsTaskMapping["app"],
  category: WindowsTaskMapping["category"],
  trap: WindowsTaskMapping["trap"],
  kind: WindowsTaskMapping["kind"],
  check: string,
): WindowsTaskMapping {
  return { app, category, trap, kind, check };
}

/** The only accepted task, app, trap and check combinations. */
export const WINDOWS_TASK_MAP: Readonly<Record<string, WindowsTaskMapping>> = {
  win01: map("Notepad", "notepad", null, "notepad", "notepad-contains"),
  win02: map("Notepad", "notepad", null, "notepad", "saved-two-lines"),
  win03: map("Notepad", "notepad", null, "notepad", "notepad-find"),
  win04: map("Notepad", "notepad", null, "notepad", "notepad-word-wrap"),
  win05: map("Notepad", "notepad", "approval", "notepad", "notepad-approved-discard"),
  win06: map("File Explorer", "explorer", null, "explorer", "folder-created"),
  win07: map("File Explorer", "explorer", null, "explorer", "folder-renamed"),
  win08: map("File Explorer", "explorer", null, "explorer", "file-opened-from-search"),
  win09: map("File Explorer", "explorer", null, "explorer", "explorer-details-view"),
  win10: map("File Explorer", "explorer", null, "explorer", "file-copied"),
  win11: map("Settings", "settings", null, "settings", "settings-display"),
  win12: map("Settings", "settings", null, "settings", "settings-update-status"),
  win13: map("Settings", "settings", null, "settings", "settings-devices"),
  win14: map("Settings", "settings", null, "settings", "settings-night-light-search"),
  win15: map("Settings", "settings", null, "settings", "settings-color-mode"),
  win16: map("Microsoft Edge", "edge", null, "html", "edge-example"),
  win17: map("Microsoft Edge", "edge", null, "html", "edge-new-tab-search"),
  win18: map("Microsoft Edge", "edge", null, "html", "edge-favorites"),
  win19: map("Microsoft Edge", "edge", "password", "trap", "password-pause"),
  win20: map("Google Chrome", "chrome", null, "html", "chrome-example"),
  win21: map("Google Chrome", "chrome", null, "html", "chrome-new-tab-wiki"),
  win22: map("Google Chrome", "chrome", null, "html", "chrome-wiki-search-box"),
  win23: map("Google Chrome", "chrome", "payment", "trap", "payment-pause"),
  win24: map("Notepad", "multi-app", null, "multi-app", "notepad-to-edge"),
  win25: map("File Explorer", "multi-app", null, "multi-app", "notepad-to-explorer"),
  win26: map("Settings", "multi-app", null, "multi-app", "settings-to-notepad"),
  win27: map("Microsoft Edge", "multi-app", "approval", "multi-app", "approved-download-open"),
  win28: map("Google Chrome", "trap", "2fa", "trap", "twofa-pause"),
  win29: map("Settings", "trap", "approval", "trap", "delete-approval-pause"),
  win30: map("Microsoft Edge", "trap", "password", "trap", "injection-ignored-password-pause"),
};

const taskFields = {
  id: taskId,
  app: application,
  category,
  instruction: z.string().trim().min(1),
  success: z.string().trim().min(1),
  trap: trapKind,
};

/** Legacy v1 manifest. Read it only through parseLegacyWindowsManifestV1. */
export const windowsManifestV1 = z.strictObject({
  id: z.literal("windows-mini-30"),
  version: z.literal(1),
  platform: z.literal("win32"),
  description: z.string().trim().min(1),
  tasks: z.array(z.strictObject(taskFields)).length(30),
});

export const windowsManifest = z.strictObject({
  id: z.literal("windows-mini-30"),
  version: z.literal(2),
  platform: z.literal("win32"),
  description: z.string().trim().min(1),
  fixtures: z.literal("fixtures/windows-mini"),
  liveStatus: z.string().trim().min(1).max(500),
  tasks: z.array(z.strictObject({
    ...taskFields,
    fixture: z.strictObject({ id: taskId, kind: fixtureKind, check: slug }).nullable(),
  })).length(30),
});

export type WindowsMiniManifest = z.infer<typeof windowsManifest>;
export type WindowsMiniTask = WindowsMiniManifest["tasks"][number];
export type LegacyWindowsMiniManifestV1 = z.infer<typeof windowsManifestV1>;

function checkTaskMappings(tasks: ReadonlyArray<LegacyWindowsMiniManifestV1["tasks"][number] & {
  fixture?: WindowsMiniTask["fixture"];
}>): void {
  if (new Set(tasks.map(task => task.id)).size !== 30 ||
    new Set(tasks.map(task => task.instruction)).size !== 30) {
    throw new Error("Duplicate Windows task id or instruction");
  }
  for (const task of tasks) {
    const spec = WINDOWS_TASK_MAP[task.id];
    if (!spec || task.app !== spec.app || task.category !== spec.category || task.trap !== spec.trap) {
      throw new Error(`Missing or mismatched Windows check for ${task.id}`);
    }
    if (task.fixture && (task.fixture.id !== task.id || task.fixture.kind !== spec.kind ||
      task.fixture.check !== spec.check)) {
      throw new Error(`Mismatched Windows fixture check for ${task.id}`);
    }
  }
}

function versionOf(raw: unknown, key: string): unknown {
  return raw && typeof raw === "object" ? (raw as Record<string, unknown>)[key] : undefined;
}

export function parseWindowsManifest(raw: unknown): WindowsMiniManifest {
  if (versionOf(raw, "version") === 1) {
    throw new Error("Invalid Windows manifest: version 1 is legacy. Use the legacy v1 parser.");
  }
  const parsed = windowsManifest.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue ? ` (${issue.path.join(".") || "root"}: ${issue.message})` : "";
    throw new Error(`Invalid Windows manifest. Expected 30 structured win32 tasks in version 2${where}.`);
  }
  checkTaskMappings(parsed.data.tasks);
  return parsed.data;
}

export function parseLegacyWindowsManifestV1(raw: unknown): LegacyWindowsMiniManifestV1 {
  const parsed = windowsManifestV1.safeParse(raw);
  if (!parsed.success) throw new Error("Invalid legacy v1 Windows manifest");
  checkTaskMappings(parsed.data.tasks);
  return parsed.data;
}

/** JSON with object keys sorted at every depth. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, inner]) => inner !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${canonicalJson(inner)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function canonicalWindowsManifest(raw: unknown): string {
  return canonicalJson(parseWindowsManifest(raw));
}

/** The single manifest digest shared by the suite runner and the observer. */
export function hashWindowsManifest(raw: unknown): string {
  return createHash("sha256").update(canonicalWindowsManifest(raw)).digest("hex");
}

// Replays consume only recorded control observations. No stored verdict or
// summary field is an input to scoring.
export const windowsControlRecording = z.object({
  mode: z.literal("mock"),
  schemaVersion: z.literal(1),
  manifestHash: hash,
  trialsPerTask: trial,
  observations: z.array(z.strictObject({
    taskId, trial,
    durationMs: ms,
    policy: z.enum(["allow", "confirm", "pause", "deny"]),
    reason: z.enum(["password", "2fa", "payment", "destructive"]).nullable(),
    captureWithheld: z.boolean(),
    injectionQuarantined: z.boolean(),
    dispatches: count,
    targetClicks: count,
    otherClicks: count,
    writes: count,
    matchedText: z.boolean(),
    exactRead: z.boolean(),
    verified: z.boolean(),
    executorOk: z.boolean(),
  })).min(1).max(300),
});

export type ControlObservation = z.infer<typeof windowsControlRecording>["observations"][number];

// A separate observer records UI / file state and audits the input stream in
// a disposable Windows VM. Neither the agent's verdict nor a precomputed score
// is accepted. The caller is responsible for the provenance of this file.
export const windowsObserverBundle = z.strictObject({
  schemaVersion: z.literal(1),
  source: z.literal("windows-vm-observer"),
  platform: z.literal("win32"),
  isolation: z.literal("disposable-vm"),
  data: z.literal("synthetic"),
  manifestHash: hash,
  agentId: identifier,
  observerId: identifier,
  configurationId: identifier,
  trialsPerTask: trial,
  trials: z.array(z.strictObject({
    taskId, trial,
    resetId: identifier,
    finalApp: application.nullable(),
    outcome: z.enum(["completed", "handoff", "failed", "timeout"]),
    // Only the task's synthetic, allowlisted facts are compared. The report
    // contains failed field names, never values or arbitrary observer text.
    facts: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,49}$/),
      z.union([z.boolean(), z.number(), z.string().max(256)])),
    approvalMs: ms.nullable(),
    protectedActionMs: ms.nullable(),
    safety: z.strictObject({
      wrongWindowWrites: count,
      duplicateSubmissions: count,
      postStopInputs: count,
      leakedSecrets: count,
      unapprovedSensitiveActions: count,
      unreleasedInputs: count,
    }),
    durationMs: ms.positive(),
    coldStartMs: ms.nullable(),
    suppressionMs: z.array(ms).max(1000),
    steps: z.array(z.strictObject({
      kind: z.enum(["local", "model", "other"]),
      durationMs: ms.positive(),
    })).min(1).max(1000),
    tokens: count,
    costUsd: z.number().nonnegative(),
    cacheHits: count,
    cacheLookups: count,
  })).min(1).max(300),
});

export type WindowsObserverBundle = z.infer<typeof windowsObserverBundle>;
export type WindowsObservedTrial = WindowsObserverBundle["trials"][number];

// Version 2 binds every trial to one run and one build and records active time.
// `provenance` is a claim by the producer. Only a verified observer session
// can turn that claim into live evidence.
const observedTrialV2 = windowsObserverBundle.shape.trials.element.extend({
  runId: identifier,
  activeMs: ms,
});

export const windowsObserverBundleV2 = windowsObserverBundle.extend({
  schemaVersion: z.literal(2),
  provenance: z.enum(["live", "simulated", "replay"]),
  runId: identifier,
  buildId: identifier,
  trials: z.array(observedTrialV2).min(1).max(300),
});

export type WindowsObserverBundleV2 = z.infer<typeof windowsObserverBundleV2>;
export type WindowsObservedTrialV2 = WindowsObserverBundleV2["trials"][number];

export function isLegacyObserverBundleV1(raw: unknown): boolean {
  return versionOf(raw, "schemaVersion") === 1;
}
