/**
 * Decision API v2: versioned internal records shared by the runner, the
 * desktop or VM, the policy gateway, the executor and inference.
 *
 * Timestamps are epoch milliseconds. Parsers return a cleaned copy and drop
 * unknown fields, so a proposal cannot carry permission or proof it was not given.
 */

import type { ControlOwner, PolicyDecisionKind, PolicyTier, SensitiveReason } from "./execution.ts";
import type { TokenUsage } from "./turn.ts";

export const DECISION_API_VERSION = 2 as const;

export type DecisionApiVersion = typeof DECISION_API_VERSION;

export type DecisionApiParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

/** Explicit destination. This PC always names the matching machine. */
export type TaskDestination =
  | { kind: "chat" }
  | { kind: "vm"; vmId?: string }
  | { kind: "host"; machineId: string };

export interface TaskScope {
  apps: string[];
  domains: string[];
  actions: string[];
  tools: string[];
  maxTier?: PolicyTier;
}

export interface TaskCorrection {
  /** Task revision created by this correction. */
  revision: number;
  text: string;
  rejectedTargets: string[];
  replacement?: string;
}

export interface TaskBudgets {
  remainingTimeMs: number;
  remainingSteps: number;
  remainingCostUsd: number;
}

export interface DecisionApiTask {
  version: DecisionApiVersion;
  taskId: string;
  runId: string;
  originalRequest: string;
  revision: number;
  destination: TaskDestination;
  /** "legacy_auto" marks a destination resolved for an older client. */
  destinationSource?: "explicit" | "legacy_auto";
  allowedScope: TaskScope;
  successConditions: string[];
  forbiddenActions: string[];
  corrections: TaskCorrection[];
  budgets: TaskBudgets;
}

export interface DecisionApiRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ObservationSurface = "host" | "vm";

export interface ObservationMachine {
  kind: "machine" | "vm";
  id: string;
}

export interface ObservationDisplay {
  id: string;
  scaleFactor: number;
}

export interface ObservationWindow {
  id: string;
  title: string;
  app?: string;
}

export interface ObservationDocument {
  kind: "tab" | "document";
  id: string;
  title?: string;
  revision?: string;
  url?: string;
}

export interface ObservationGeometry {
  /** Captured region in desktop coordinates. Origins may be negative. */
  bounds: DecisionApiRect;
  captureWidth: number;
  captureHeight: number;
  /** Capture pixels per desktop unit. */
  scaleX: number;
  scaleY: number;
}

export interface ObservationControl {
  id: string;
  role: string;
  name: string;
  bounds?: DecisionApiRect;
}

export type ObservationBlockSource = "dom" | "a11y" | "uia" | "ocr" | "vision";

/** Text block that has already passed redaction. */
export interface ObservationBlock {
  id: string;
  text: string;
  source: ObservationBlockSource;
  bounds: DecisionApiRect;
  readingOrder: number;
  relation?: string;
  uncertainty?: number;
}

export type ObservationCoverageStatus =
  | "visible"
  | "partially_read"
  | "end_reached"
  | "blocked"
  | "unreadable";

export interface ObservationCoverage {
  status: ObservationCoverageStatus;
  detail?: string;
  continuation?: string;
}

export interface ObservationSensitivity {
  level: "none" | "redacted" | "withheld";
  reasons: SensitiveReason[];
  maskVersion: string;
  maskedRegions?: DecisionApiRect[];
}

export interface Observation {
  version: DecisionApiVersion;
  observationId: string;
  runId: string;
  surface: ObservationSurface;
  machine: ObservationMachine;
  display: ObservationDisplay;
  window: ObservationWindow | null;
  /** Active tab or document. */
  document: ObservationDocument | null;
  captureId: string;
  capturedAt: number;
  geometry: ObservationGeometry;
  focusedControl: ObservationControl | null;
  redactedBlocks: ObservationBlock[];
  coverage: ObservationCoverage;
  sensitivity: ObservationSensitivity;
}

export type DecisionOperationKind =
  | "read"
  | "wait"
  | "act"
  | "verify"
  | "replan"
  | "request_approval"
  | "handoff"
  | "answer"
  | "partial_result";

export interface DecisionOperation {
  kind: DecisionOperationKind;
  /** Concrete action such as "click" or "append". Required for "act". */
  action?: string;
  args?: Record<string, unknown>;
}

export interface DecisionTarget {
  /** Observation that produced this reference. */
  observationId: string;
  kind: "control" | "mark" | "region" | "row" | "field" | "window" | "action";
  ref: string;
  parentRef?: string;
}

export type DecisionRecovery =
  | "none"
  | "inspect_region"
  | "ask"
  | "reread"
  | "alternate_method"
  | "replan"
  | "reconcile"
  | "report_partial";

export interface Decision {
  version: DecisionApiVersion;
  decisionId: string;
  stepId: string;
  revision: number;
  operation: DecisionOperation;
  target: DecisionTarget | null;
  /** Supporting observation. */
  observationId: string;
  reasonCode: string;
  expectedResult: string;
  deadline: number;
  recovery: DecisionRecovery;
}

export interface PolicyVerdictScope {
  decisionId: string;
  revision: number;
  observationId?: string;
  actionId?: string;
  app?: string;
  domain?: string;
}

export interface PolicyVerdict {
  version: DecisionApiVersion;
  verdict: PolicyDecisionKind;
  reason: string;
  scope: PolicyVerdictScope;
  expiresAt: number;
  tier?: PolicyTier;
}

export interface ObservedEffect {
  status: "verified" | "none" | "unexpected" | "unknown";
  detail: string;
}

export type ActionFailureClass =
  | "none"
  | "stale_revision"
  | "stale_ref"
  | "ambiguous_target"
  | "occluded"
  | "auth_required"
  | "policy_denied"
  | "loop"
  | "expect_miss"
  | "timeout"
  | "disconnected"
  | "nav_blocked"
  | "injection"
  | "budget"
  | "user_takeover"
  | "cancelled"
  | "duplicate"
  | "unknown";

export interface ActionTiming {
  startedAt: number;
  endedAt: number;
  durationMs: number;
}

export interface ActionResult {
  version: DecisionApiVersion;
  /** Stable across transport retries. */
  actionId: string;
  decisionId?: string;
  inputIssued: boolean;
  observedEffect: ObservedEffect;
  beforeEvidence: string | null;
  afterEvidence: string | null;
  failureClass: ActionFailureClass;
  timing: ActionTiming;
  controlOwner: ControlOwner;
}

/** One exact provider session and model. */
export interface RouteSession {
  sessionId: string;
  providerId: string;
  model: string;
}

export interface RouteSkip {
  session: RouteSession;
  reason: string;
}

export interface RouteUsage extends TokenUsage {
  costUsd?: number;
}

export interface Route {
  version: DecisionApiVersion;
  decisionId: string;
  stepId?: string;
  /** Selected session. Null when no session was eligible. */
  session: RouteSession | null;
  skipped: RouteSkip[];
  /** Sessions in the order they were attempted. */
  attempted: RouteSession[];
  responder: RouteSession | null;
  latencyMs: number;
  usage: RouteUsage;
}

class InvalidRecord extends Error {}

type Check<T> = (value: unknown, path: string) => T;

function fail(path: string, message: string): never {
  throw new InvalidRecord(`${path}: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const text: Check<string> = (value, path) =>
  typeof value === "string" ? value : fail(path, "expected a string");

const id: Check<string> = (value, path) =>
  typeof value === "string" && value.trim() !== ""
    ? value
    : fail(path, "expected a non-empty string");

const bool: Check<boolean> = (value, path) =>
  typeof value === "boolean" ? value : fail(path, "expected a boolean");

const finite: Check<number> = (value, path) =>
  typeof value === "number" && Number.isFinite(value)
    ? value
    : fail(path, "expected a finite number");

const nonNegative: Check<number> = (value, path) => {
  const n = finite(value, path);
  return n >= 0 ? n : fail(path, "expected a non-negative number");
};

const positive: Check<number> = (value, path) => {
  const n = finite(value, path);
  return n > 0 ? n : fail(path, "expected a positive number");
};

const count: Check<number> = (value, path) => {
  const n = nonNegative(value, path);
  return Number.isInteger(n) ? n : fail(path, "expected an integer");
};

const version: Check<DecisionApiVersion> = (value, path) =>
  value === DECISION_API_VERSION ? value : fail(path, `expected ${DECISION_API_VERSION}`);

const args: Check<Record<string, unknown>> = (value, path) =>
  isRecord(value) ? { ...value } : fail(path, "expected an object");

function oneOf<const T extends readonly (string | number)[]>(values: T): Check<T[number]> {
  return (value, path) =>
    values.includes(value as T[number])
      ? (value as T[number])
      : fail(path, `expected one of ${values.join(", ")}`);
}

function list<T>(item: Check<T>): Check<T[]> {
  return (value, path) => {
    if (!Array.isArray(value)) return fail(path, "expected an array");
    return Array.from(value, (entry, index) => item(entry, `${path}[${index}]`));
  };
}

function nullable<T>(item: Check<T>): Check<T | null> {
  return (value, path) => (value === null ? null : item(value, path));
}

type OptionalKeys<T> = { [K in keyof T]-?: object extends Pick<T, K> ? K : never }[keyof T];
type RequiredKeys<T> = Exclude<keyof T, OptionalKeys<T>>;

function object<T extends object>(
  required: { [K in RequiredKeys<T>]: Check<T[K]> },
  optional: { [K in OptionalKeys<T>]: Check<Exclude<T[K], undefined>> },
  refine?: (record: T, path: string) => void,
): Check<T> {
  return (value, path) => {
    if (!isRecord(value)) return fail(path, "expected an object");
    const out: Record<string, unknown> = {};
    for (const [key, check] of Object.entries(required) as [string, Check<unknown>][]) {
      const field = `${path}.${key}`;
      if (!Object.hasOwn(value, key) || value[key] === undefined) fail(field, "is required");
      out[key] = check(value[key], field);
    }
    for (const [key, check] of Object.entries(optional) as [string, Check<unknown>][]) {
      if (Object.hasOwn(value, key) && value[key] !== undefined) {
        out[key] = check(value[key], `${path}.${key}`);
      }
    }
    const record = out as T;
    refine?.(record, path);
    return record;
  };
}

function parser<T>(name: string, check: Check<T>): (input: unknown) => DecisionApiParseResult<T> {
  return (input) => {
    try {
      return { ok: true, value: check(input, name) };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof InvalidRecord ? error.message : `${name}: could not be read`,
      };
    }
  };
}

const tier = oneOf([0, 1, 2, 3] as const);
const ids = list(id);

const chatDestination = object<Extract<TaskDestination, { kind: "chat" }>>(
  { kind: oneOf(["chat"]) },
  {},
);
const vmDestination = object<Extract<TaskDestination, { kind: "vm" }>>(
  { kind: oneOf(["vm"]) },
  { vmId: id },
);
const hostDestination = object<Extract<TaskDestination, { kind: "host" }>>(
  { kind: oneOf(["host"]), machineId: id },
  {},
);

const destination: Check<TaskDestination> = (value, path) => {
  if (!isRecord(value)) return fail(path, "expected an object");
  const kind = oneOf(["chat", "vm", "host"])(value.kind, `${path}.kind`);
  if (kind === "chat") return chatDestination(value, path);
  if (kind === "vm") return vmDestination(value, path);
  return hostDestination(value, path);
};

const task = object<DecisionApiTask>(
  {
    version,
    taskId: id,
    runId: id,
    originalRequest: id,
    revision: count,
    destination,
    allowedScope: object<TaskScope>(
      { apps: ids, domains: ids, actions: ids, tools: ids },
      { maxTier: tier },
    ),
    successConditions: ids,
    forbiddenActions: ids,
    corrections: list(
      object<TaskCorrection>(
        { revision: count, text: id, rejectedTargets: ids },
        { replacement: id },
      ),
    ),
    budgets: object<TaskBudgets>(
      { remainingTimeMs: nonNegative, remainingSteps: count, remainingCostUsd: nonNegative },
      {},
    ),
  },
  { destinationSource: oneOf(["explicit", "legacy_auto"]) },
  (record, path) => {
    let previous = -1;
    record.corrections.forEach((correction, index) => {
      if (correction.revision <= previous || correction.revision > record.revision) {
        fail(
          `${path}.corrections[${index}].revision`,
          "must increase and not exceed the task revision",
        );
      }
      previous = correction.revision;
    });
  },
);

const rect = object<DecisionApiRect>(
  { x: finite, y: finite, width: nonNegative, height: nonNegative },
  {},
);

const observation = object<Observation>(
  {
    version,
    observationId: id,
    runId: id,
    surface: oneOf(["host", "vm"]),
    machine: object<ObservationMachine>({ kind: oneOf(["machine", "vm"]), id }, {}),
    display: object<ObservationDisplay>({ id, scaleFactor: positive }, {}),
    window: nullable(object<ObservationWindow>({ id, title: text }, { app: id })),
    document: nullable(
      object<ObservationDocument>(
        { kind: oneOf(["tab", "document"]), id },
        { title: text, revision: id, url: id },
      ),
    ),
    captureId: id,
    capturedAt: nonNegative,
    geometry: object<ObservationGeometry>(
      {
        bounds: rect,
        captureWidth: nonNegative,
        captureHeight: nonNegative,
        scaleX: positive,
        scaleY: positive,
      },
      {},
    ),
    focusedControl: nullable(
      object<ObservationControl>({ id, role: id, name: text }, { bounds: rect }),
    ),
    redactedBlocks: list(
      object<ObservationBlock>(
        {
          id,
          text,
          source: oneOf(["dom", "a11y", "uia", "ocr", "vision"]),
          bounds: rect,
          readingOrder: count,
        },
        { relation: id, uncertainty: nonNegative },
      ),
    ),
    coverage: object<ObservationCoverage>(
      { status: oneOf(["visible", "partially_read", "end_reached", "blocked", "unreadable"]) },
      { detail: text, continuation: id },
    ),
    sensitivity: object<ObservationSensitivity>(
      {
        level: oneOf(["none", "redacted", "withheld"]),
        reasons: list(oneOf(["password", "2fa", "payment", "destructive"])),
        maskVersion: id,
      },
      { maskedRegions: list(rect) },
    ),
  },
  {},
  (record, path) => {
    const expected = record.surface === "host" ? "machine" : "vm";
    if (record.machine.kind !== expected) {
      fail(`${path}.machine.kind`, `expected ${expected} for a ${record.surface} surface`);
    }
    if (record.sensitivity.level === "withheld" && record.redactedBlocks.length > 0) {
      fail(`${path}.redactedBlocks`, "must be empty when the capture is withheld");
    }
  },
);

const decision = object<Decision>(
  {
    version,
    decisionId: id,
    stepId: id,
    revision: count,
    operation: object<DecisionOperation>(
      {
        kind: oneOf([
          "read",
          "wait",
          "act",
          "verify",
          "replan",
          "request_approval",
          "handoff",
          "answer",
          "partial_result",
        ]),
      },
      { action: id, args },
      (operation, path) => {
        if (operation.kind === "act" && operation.action === undefined) {
          fail(`${path}.action`, "is required for act");
        }
      },
    ),
    target: nullable(
      object<DecisionTarget>(
        {
          observationId: id,
          kind: oneOf(["control", "mark", "region", "row", "field", "window", "action"]),
          ref: id,
        },
        { parentRef: id },
      ),
    ),
    observationId: id,
    reasonCode: id,
    expectedResult: id,
    deadline: nonNegative,
    recovery: oneOf([
      "none",
      "inspect_region",
      "ask",
      "reread",
      "alternate_method",
      "replan",
      "reconcile",
      "report_partial",
    ]),
  },
  {},
  (record, path) => {
    if (record.operation.kind === "act" && record.target === null) {
      fail(`${path}.target`, "is required for act");
    }
    if (record.target && record.target.observationId !== record.observationId) {
      fail(`${path}.target.observationId`, "must match the supporting observation");
    }
  },
);

const policyVerdict = object<PolicyVerdict>(
  {
    version,
    verdict: oneOf(["allow", "confirm", "pause", "deny"]),
    reason: id,
    scope: object<PolicyVerdictScope>(
      { decisionId: id, revision: count },
      { observationId: id, actionId: id, app: id, domain: id },
    ),
    expiresAt: nonNegative,
  },
  { tier },
);

const actionResult = object<ActionResult>(
  {
    version,
    actionId: id,
    inputIssued: bool,
    observedEffect: object<ObservedEffect>(
      { status: oneOf(["verified", "none", "unexpected", "unknown"]), detail: text },
      {},
    ),
    beforeEvidence: nullable(id),
    afterEvidence: nullable(id),
    failureClass: oneOf([
      "none",
      "stale_revision",
      "stale_ref",
      "ambiguous_target",
      "occluded",
      "auth_required",
      "policy_denied",
      "loop",
      "expect_miss",
      "timeout",
      "disconnected",
      "nav_blocked",
      "injection",
      "budget",
      "user_takeover",
      "cancelled",
      "duplicate",
      "unknown",
    ]),
    timing: object<ActionTiming>(
      { startedAt: nonNegative, endedAt: nonNegative, durationMs: nonNegative },
      {},
      (timing, path) => {
        if (timing.endedAt < timing.startedAt) fail(`${path}.endedAt`, "is before startedAt");
      },
    ),
    controlOwner: oneOf(["bot", "user", "handoff", "none"]),
  },
  { decisionId: id },
  (record, path) => {
    if (record.observedEffect.status === "verified" && record.afterEvidence === null) {
      fail(`${path}.afterEvidence`, "is required for a verified effect");
    }
  },
);

const routeSession = object<RouteSession>({ sessionId: id, providerId: id, model: id }, {});

function sameSession(left: RouteSession, right: RouteSession): boolean {
  return (
    left.sessionId === right.sessionId &&
    left.providerId === right.providerId &&
    left.model === right.model
  );
}

const route = object<Route>(
  {
    version,
    decisionId: id,
    session: nullable(routeSession),
    skipped: list(object<RouteSkip>({ session: routeSession, reason: id }, {})),
    attempted: list(routeSession),
    responder: nullable(routeSession),
    latencyMs: nonNegative,
    usage: object<RouteUsage>(
      { promptTokens: nonNegative, completionTokens: nonNegative, totalTokens: nonNegative },
      {
        cachedPromptTokens: nonNegative,
        cacheWritePromptTokens: nonNegative,
        source: oneOf(["provider", "estimate"]),
        costUsd: nonNegative,
      },
    ),
  },
  { stepId: id },
  (record, path) => {
    const responder = record.responder;
    if (responder && !record.attempted.some((session) => sameSession(session, responder))) {
      fail(`${path}.responder`, "must be one of the attempted sessions");
    }
  },
);

export const parseDecisionApiTask = parser("task", task);
export const parseObservation = parser("observation", observation);
export const parseDecision = parser("decision", decision);
export const parsePolicyVerdict = parser("policyVerdict", policyVerdict);
export const parseActionResult = parser("actionResult", actionResult);
export const parseRoute = parser("route", route);
