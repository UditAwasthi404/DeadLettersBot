import { describe, expect, test } from "bun:test";
import {
  applyObservationMode,
  formatChangeObservation,
  formatMutationStatus,
  hasGraphqlOrRpcError,
  isTelemetryOrBeaconUrl,
  parseObservationMode,
  summarizeMutations,
} from "./change-observation.ts";
import { COMPUTER_BATCH_LIMIT, normalizeComputerRequest } from "./computer-use.ts";
import { classifyError, policyFor } from "./error-taxonomy.ts";
import { type HostActuator, waitForHostSettle } from "./host-computer.ts";
import { scanIdempotency, shouldGuardResubmit } from "./idempotency.ts";
import {
  applyValidator,
  assignNext,
  checklistFrames,
  createManager,
  managerAfterWorker,
  workerFocus,
} from "./manager-worker.ts";
import { isCheapKind, routeModel, routerConfigFromInference } from "./model-router.ts";
import { validateSubgoal } from "./validator.ts";

describe("A1 changeObservation", () => {
  test("formats url/mutation/network delta", () => {
    const line = formatChangeObservation({
      urlBefore: "https://ex.com/a",
      urlAfter: "https://ex.com/b",
      mutations: summarizeMutations({ childList: 2, attributes: 1 }),
      networkFinished: 3,
      networkFailed: 0,
      outlineChanged: true,
    });
    expect(line).toContain("url→");
    expect(line).toContain("+2 nodes");
    expect(line).toContain("a11y changed");
  });

  test("filters 204/beacons/analytics and detects GraphQL/JSON-RPC errors on HTTP 200", () => {
    expect(isTelemetryOrBeaconUrl("https://www.google-analytics.com/g/collect", "xhr", 200)).toBe(
      true,
    );
    expect(isTelemetryOrBeaconUrl("https://api.example.com/events", "beacon", 200)).toBe(true);
    expect(isTelemetryOrBeaconUrl("https://api.example.com/orders", "fetch", 204)).toBe(true);
    expect(isTelemetryOrBeaconUrl("https://api.example.com/orders", "fetch", 201)).toBe(false);

    expect(hasGraphqlOrRpcError('{"data":null,"errors":[{"message":"Unauthorized"}]}')).toBe(true);
    expect(hasGraphqlOrRpcError('{"jsonrpc":"2.0","error":{"code":-32600,"message":"Bad"}}')).toBe(
      true,
    );
    expect(hasGraphqlOrRpcError('{"data":{"order":{"id":"123"}}}')).toBe(false);

    const obs = formatChangeObservation({
      urlBefore: "https://shop.example.com/checkout",
      urlAfter: "https://shop.example.com/checkout",
      lastMutationStatus: {
        method: "POST",
        host: "api.shop.example.com",
        path: "/graphql",
        status: 200,
        ok: false,
        graphqlError: true,
        recordedAt: Date.now(),
      },
    });
    expect(obs).toContain("mut POST api.shop.example.com/graphql -> 200 (graphql/rpc error)");
    expect(formatMutationStatus(null)).toBe("no mutation response recorded");
  });

  test("waitForHostSettle exits early when frontWindow switches", async () => {
    let waitedMs = 0;
    let calls = 0;
    const mockActuator = {
      async frontWindow() {
        calls += 1;
        return calls >= 2 ? "OBS 33.0.1" : "Program Manager";
      },
      async wait(ms: number) {
        waitedMs += ms;
      },
    } as unknown as HostActuator;

    const settled = await waitForHostSettle(mockActuator, "Program Manager", 450, {
      expectWindowChange: true,
    });
    expect(settled).toBe("OBS 33.0.1");
    expect(waitedMs).toBeLessThanOrEqual(120);
  });
});

describe("A2 observation modes", () => {
  test("parses and filters", () => {
    expect(parseObservationMode("inputs_only")).toBe("inputs_only");
    expect(parseObservationMode("nope")).toBeUndefined();
    const outline = "button Submit @e1\ntextbox Name @e2\nheading Hello";
    expect(applyObservationMode("inputs_only", { outline }).outline).toContain("textbox");
    expect(applyObservationMode("inputs_only", { outline }).outline).not.toContain("heading");
    expect(applyObservationMode("screenshot_only", { outline }).screenshotOnly).toBe(true);
    expect(applyObservationMode("text_only", { outline }).outline).toBeUndefined();
  });

  test("Computer schema accepts observationMode", () => {
    const n = normalizeComputerRequest({
      action: "snapshot",
      observationMode: "inputs_only",
      scope: "#main",
    });
    expect(n.ok).toBe(true);
    if (n.ok) {
      expect(n.request.observationMode).toBe("inputs_only");
      expect(n.request.scope).toBe("#main");
    }
  });
});

describe("B1/B2 Manager + Validator", () => {
  test("checklist only advances on DONE", () => {
    let state = assignNext(createManager("Fill form", ["Open form", "Type name", "Submit"]));
    expect(workerFocus(state)).toBe("Open form");
    expect(checklistFrames(state)[0]?.state).toBe("running");

    const notDone = validateSubgoal({
      subgoal: "Open form",
      beforeOutline: "a",
      afterOutline: "a",
    });
    expect(notDone.tickChecklist).toBe(false);
    state = applyValidator(state, notDone);
    expect(checklistFrames(state)[0]?.state).toBe("running");

    const done = validateSubgoal({
      subgoal: "Open form",
      beforeOutline: "blank",
      afterOutline: "heading Contact form button Submit",
      urlBefore: "https://a/x",
      urlAfter: "https://a/form",
      expect: "Contact",
    });
    expect(done.verdict).toBe("DONE");
    state = applyValidator(state, done);
    expect(checklistFrames(state).find((i) => i.title === "Open form")?.state).toBe("completed");
    expect(workerFocus(state)).toBe("Type name");
  });

  test("managerAfterWorker blocks on askUser", () => {
    const state = assignNext(createManager("Login", ["Sign in"]));
    const { state: next, validation } = managerAfterWorker(state, {
      beforeOutline: "",
      afterOutline: "password",
      askUser: true,
    });
    expect(validation.verdict).toBe("BLOCKED");
    expect(checklistFrames(next)[0]?.state).toBe("failed");
  });
});

describe("B6 micro-batches", () => {
  test("batch limit stays 5", () => {
    expect(COMPUTER_BATCH_LIMIT).toBe(5);
  });
});

describe("E2 model router", () => {
  test("routes validate cheap and plan frontier", () => {
    expect(isCheapKind("validate")).toBe(true);
    expect(isCheapKind("plan")).toBe(false);
    const cfg = routerConfigFromInference({
      providerId: "frontier",
      model: "big",
      cheapProviderId: "cheap",
      cheapModel: "small",
    });
    expect(routeModel("validate", cfg)).toEqual({
      kind: "validate",
      tier: "cheap",
      providerId: "cheap",
      model: "small",
    });
    expect(routeModel("plan", cfg).tier).toBe("frontier");
  });
});

describe("C1 error taxonomy", () => {
  test("classifies and maps recovery", () => {
    expect(classifyError("STALE_REF: take a new snapshot")).toBe("stale_ref");
    expect(policyFor("OCCLUDED by modal").recovery).toBe("dismiss_or_scroll");
    expect(policyFor("auth_required").recovery).toBe("handoff");
  });
});

describe("C4 idempotency", () => {
  test("skips re-submit when confirmation present", () => {
    const scan = scanIdempotency("Thanks for your response. Submission received.", {
      action: "click",
      targetName: "Submit",
    });
    expect(scan.skipResubmit).toBe(true);
    expect(shouldGuardResubmit("timeout", "click")).toBe(true);
    expect(
      scanIdempotency("Still on the form", { action: "click", targetName: "Submit" }).skipResubmit,
    ).toBe(false);
  });
});
