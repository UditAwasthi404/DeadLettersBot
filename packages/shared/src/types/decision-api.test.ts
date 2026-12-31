import { describe, expect, test } from "bun:test";
import {
  type ActionResult,
  DECISION_API_VERSION,
  type Decision,
  type DecisionApiParseResult,
  type DecisionApiTask,
  type DlbTraceDecisionApiStep,
  type HostComputerProgressFrame,
  type HostComputerRequestFrame,
  type HostComputerResultFrame,
  type Observation,
  type PolicyVerdict,
  type Route,
  type RouteSession,
  isPolicyDecisionKind,
  parseActionResult,
  parseDecision,
  parseDecisionApiTask,
  parseObservation,
  parsePolicyVerdict,
  parseRoute,
} from "./index.ts";

const task: DecisionApiTask = {
  version: DECISION_API_VERSION,
  taskId: "task-1",
  runId: "run-1",
  originalRequest: "On this PC, find INV-084 in the open invoices tab.",
  revision: 2,
  destination: { kind: "host", machineId: "pc-1" },
  allowedScope: { apps: ["chrome", "notepad"], domains: [], actions: ["click"], tools: [] },
  successConditions: ["INV-085 line is in the draft"],
  forbiddenActions: ["save"],
  corrections: [
    {
      revision: 2,
      text: "Actually, use INV-085.",
      rejectedTargets: ["INV-084"],
      replacement: "INV-085",
    },
  ],
  budgets: { remainingTimeMs: 60_000, remainingSteps: 20, remainingCostUsd: 0.5 },
};

const observation: Observation = {
  version: DECISION_API_VERSION,
  observationId: "obs-1",
  runId: "run-1",
  surface: "host",
  machine: { kind: "machine", id: "pc-1" },
  display: { id: "display-2", scaleFactor: 1.5 },
  window: { id: "win-1", title: "Invoices", app: "chrome" },
  document: { kind: "tab", id: "tab-1", revision: "3" },
  captureId: "cap-1",
  capturedAt: 1_700_000_000_000,
  geometry: {
    bounds: { x: -1920, y: 0, width: 1920, height: 1080 },
    captureWidth: 1920,
    captureHeight: 1080,
    scaleX: 1,
    scaleY: 1,
  },
  focusedControl: { id: "c-1", role: "table", name: "Invoices" },
  redactedBlocks: [
    {
      id: "b-1",
      text: "7",
      source: "dom",
      bounds: { x: 10, y: 20, width: 8, height: 16 },
      readingOrder: 0,
      relation: "row:INV-085",
    },
  ],
  coverage: { status: "partially_read", continuation: "row-12" },
  sensitivity: { level: "redacted", reasons: ["password"], maskVersion: "m1" },
};

const decision: Decision = {
  version: DECISION_API_VERSION,
  decisionId: "dec-1",
  stepId: "step-1",
  revision: 2,
  operation: { kind: "act", action: "click", args: { button: "left" } },
  target: { observationId: "obs-1", kind: "control", ref: "view-85", parentRef: "row-85" },
  observationId: "obs-1",
  reasonCode: "unique_row_match",
  expectedResult: "INV-085 detail view is open",
  deadline: 1_700_000_005_000,
  recovery: "reread",
};

const verdict: PolicyVerdict = {
  version: DECISION_API_VERSION,
  verdict: "allow",
  reason: "Within allowed scope",
  scope: { decisionId: "dec-1", revision: 2, observationId: "obs-1" },
  expiresAt: 1_700_000_005_000,
  tier: 1,
};

const result: ActionResult = {
  version: DECISION_API_VERSION,
  actionId: "act-1",
  decisionId: "dec-1",
  inputIssued: true,
  observedEffect: { status: "verified", detail: "INV-085 detail view" },
  beforeEvidence: "obs-1",
  afterEvidence: "obs-2",
  failureClass: "none",
  timing: { startedAt: 1_000, endedAt: 1_250, durationMs: 250 },
  controlOwner: "bot",
};

const primary: RouteSession = { sessionId: "s-1", providerId: "xai", model: "model-a" };
const fallback: RouteSession = { sessionId: "s-2", providerId: "xai", model: "model-b" };

const route: Route = {
  version: DECISION_API_VERSION,
  decisionId: "dec-1",
  stepId: "step-1",
  session: primary,
  skipped: [{ session: { sessionId: "s-3", providerId: "local", model: "m" }, reason: "vision" }],
  attempted: [primary, fallback],
  responder: fallback,
  latencyMs: 820,
  usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120, costUsd: 0.001 },
};

function without(record: object, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
}

function expectRejected(parsed: DecisionApiParseResult<unknown>, fragment: string): void {
  expect(parsed.ok).toBe(false);
  if (!parsed.ok) expect(parsed.error).toContain(fragment);
}

const cases: Array<{
  name: string;
  parse: (input: unknown) => DecisionApiParseResult<object>;
  valid: object;
  optional?: string[];
}> = [
  { name: "task", parse: parseDecisionApiTask, valid: task },
  { name: "observation", parse: parseObservation, valid: observation },
  { name: "decision", parse: parseDecision, valid: decision },
  { name: "policy verdict", parse: parsePolicyVerdict, valid: verdict, optional: ["tier"] },
  { name: "action result", parse: parseActionResult, valid: result, optional: ["decisionId"] },
  { name: "route", parse: parseRoute, valid: route, optional: ["stepId"] },
];

describe("Decision API v2", () => {
  test("version is 2", () => {
    expect(DECISION_API_VERSION).toBe(2);
  });

  for (const { name, parse, valid, optional = [] } of cases) {
    test(`accepts a valid ${name}`, () => {
      expect(parse(valid)).toEqual({ ok: true, value: valid });
    });

    test(`rejects an incomplete ${name}`, () => {
      for (const key of Object.keys(valid)) {
        if (optional.includes(key)) continue;
        expectRejected(parse(without(valid, key)), `.${key}: is required`);
      }
    });

    test(`rejects malformed ${name} input without throwing`, () => {
      for (const input of [undefined, null, "record", 2, []]) {
        expectRejected(parse(input), "expected an object");
      }
      expectRejected(parse({ ...valid, version: 1 }), "version: expected 2");
      const hostile = Object.defineProperty({}, "version", {
        get() {
          throw new Error("boom");
        },
      });
      expectRejected(parse(hostile), "could not be read");
    });
  }

  test("task requires a machine for this PC and ordered corrections", () => {
    expect(parseDecisionApiTask({ ...task, destination: { kind: "chat" } }).ok).toBe(true);
    expect(parseDecisionApiTask({ ...task, destination: { kind: "vm" } }).ok).toBe(true);
    expectRejected(
      parseDecisionApiTask({ ...task, destination: { kind: "host" } }),
      "destination.machineId",
    );
    expectRejected(parseDecisionApiTask({ ...task, revision: 1 }), "corrections[0].revision");
    expectRejected(
      parseDecisionApiTask({ ...task, budgets: without(task.budgets, "remainingCostUsd") }),
      "budgets.remainingCostUsd",
    );
  });

  test("observation keeps surface and machine consistent", () => {
    expect(
      parseObservation({
        ...observation,
        surface: "vm",
        machine: { kind: "vm", id: "vm-1" },
        window: null,
        document: null,
        focusedControl: null,
      }).ok,
    ).toBe(true);
    expectRejected(parseObservation({ ...observation, surface: "vm" }), "machine.kind");
    expectRejected(
      parseObservation({
        ...observation,
        sensitivity: { ...observation.sensitivity, level: "withheld" },
      }),
      "redactedBlocks",
    );
  });

  test("decision carries one operation bound to its observation", () => {
    expectRejected(
      parseDecision({ ...decision, operation: [decision.operation, decision.operation] }),
      "operation: expected an object",
    );
    expectRejected(parseDecision({ ...decision, target: null }), "target");
    expectRejected(parseDecision({ ...decision, observationId: "obs-0" }), "target.observationId");
    expect(parseDecision({ ...decision, operation: { kind: "replan" }, target: null }).ok).toBe(
      true,
    );
  });

  test("decision drops fields it is not allowed to carry", () => {
    const parsed = parseDecision({ ...decision, verdict: "allow" });
    expect(parsed.ok && "verdict" in parsed.value).toBe(false);
  });

  test("policy verdict accepts the four outcomes", () => {
    for (const kind of ["allow", "confirm", "pause", "deny"]) {
      expect(isPolicyDecisionKind(kind)).toBe(true);
      expect(parsePolicyVerdict({ ...verdict, verdict: kind }).ok).toBe(true);
    }
    expect(isPolicyDecisionKind("maybe")).toBe(false);
    expectRejected(parsePolicyVerdict({ ...verdict, verdict: "maybe" }), "verdict");
  });

  test("verified results need after evidence", () => {
    expectRejected(parseActionResult({ ...result, afterEvidence: null }), "afterEvidence");
    expect(
      parseActionResult({
        ...result,
        inputIssued: false,
        observedEffect: { status: "unknown", detail: "" },
        beforeEvidence: null,
        afterEvidence: null,
        failureClass: "timeout",
        controlOwner: "user",
      }).ok,
    ).toBe(true);
  });

  test("route records an empty result and an exact responder", () => {
    expect(
      parseRoute({
        ...route,
        session: null,
        attempted: [],
        responder: null,
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      }).ok,
    ).toBe(true);
    expectRejected(parseRoute({ ...route, attempted: [primary] }), "responder");
    expectRejected(parseRoute({ ...route, session: without(primary, "model") }), "session.model");
  });

  test("protocol frames stay compatible with and without Decision API fields", () => {
    const legacy: HostComputerRequestFrame = {
      type: "hostComputerRequest",
      agentId: "agent-1",
      runId: "run-1",
      actionId: "act-1",
      machineId: "pc-1",
      args: {},
    };
    const bound: HostComputerRequestFrame = {
      ...legacy,
      protocolVersion: DECISION_API_VERSION,
      observationId: "obs-1",
      taskRevision: 2,
      decision,
    };
    const reply: HostComputerResultFrame = {
      type: "hostComputerResult",
      runId: "run-1",
      actionId: "act-1",
      ok: true,
      result: {},
      observation,
      actionResult: result,
    };
    const progress: HostComputerProgressFrame = {
      type: "hostComputerProgress",
      agentId: "agent-1",
      runId: "run-1",
      actionId: "act-1",
      label: "Reading",
    };
    const trace: DlbTraceDecisionApiStep = {
      observation,
      decision,
      policyVerdict: verdict,
      result,
      route,
    };
    expect(legacy.protocolVersion).toBeUndefined();
    expect(bound.taskRevision).toBe(2);
    expect(reply.actionResult?.actionId).toBe(progress.actionId);
    expect(trace.route?.decisionId).toBe(decision.decisionId);
  });
});
