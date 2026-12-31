import { describe, expect, test } from "bun:test";
import {
  HostWriteLedger,
  applyTaskCorrection,
  createDecisionTask,
  explicitTurnDestination,
  finishProbeIsFresh,
  hostPermissionChanged,
  pendingInterruption,
  resolveTurnDestination,
  shadowDecisionFromToolCall,
  verifiedActionResult,
} from "./decision-shadow.ts";

describe("decision shadow evaluation", () => {
  test("an object-shaped finish probe without evidence is not fresh", () => {
    expect(finishProbeIsFresh({ ok: true })).toBe(false);
    expect(finishProbeIsFresh({})).toBe(false);
    expect(finishProbeIsFresh({ ok: false, screenText: "INV-085" })).toBe(false);
    expect(finishProbeIsFresh({ blocker: "Save dialog", screenText: "draft" })).toBe(false);
    expect(finishProbeIsFresh({ timedOut: true, frontWindow: "Notepad" })).toBe(false);
    expect(finishProbeIsFresh({ ok: true, screenText: "INV-085 · $7 due 9 May" })).toBe(true);
    expect(finishProbeIsFresh({ ok: true, observationId: "run:1:1:abcd" })).toBe(false);
    expect(finishProbeIsFresh({ ok: true, frontWindow: "Calculator" })).toBe(false);
    expect(finishProbeIsFresh({ ok: true, observationId: "old", screenText: "stale" }, false, "old")).toBe(false);
  });

  test("a correction creates a new task revision and keeps rejected targets", () => {
    const task = createDecisionTask({
      taskId: "task-1",
      runId: "run-1",
      originalRequest: "Find INV-084",
      revision: 1,
      destination: { kind: "host", machineId: "pc-1" },
      remainingTimeMs: 60_000,
      remainingSteps: 20,
    });
    const next = applyTaskCorrection(task, "Actually, use INV-085.", ["INV-084"], "INV-085");
    expect(next.revision).toBe(2);
    expect(next.corrections).toHaveLength(1);
    expect(next.corrections[0]?.rejectedTargets).toEqual(["INV-084"]);
  });

  test("shadow decisions bind a HostComputer proposal to the current observation", () => {
    const decision = shadowDecisionFromToolCall({
      decisionId: "dec-1",
      stepId: "step-3",
      revision: 2,
      observationId: "run-1:4:1:abcd",
      toolName: "HostComputer",
      args: { action: "click", mark: 7, element: "View" },
      deadline: 1_700_000_000_000,
    });
    expect(decision?.observationId).toBe("run-1:4:1:abcd");
    expect(decision?.revision).toBe(2);
    expect(decision?.target?.kind).toBe("mark");
    expect(
      shadowDecisionFromToolCall({
        decisionId: "dec-2",
        stepId: "step-3",
        revision: 2,
        observationId: "run-1:4:1:abcd",
        toolName: "SearchWeb",
        args: { query: "invoice" },
        deadline: 1,
      }),
    ).toBeNull();
  });

  test("verified results distinguish issued input from an observed effect", () => {
    const verified = verifiedActionResult({
      actionId: "act-1",
      inputIssued: true,
      verified: true,
      beforeEvidence: "obs-1",
      afterEvidence: "obs-2",
      startedAt: 10,
      endedAt: 40,
    });
    expect(verified?.observedEffect.status).toBe("verified");
    const unknown = verifiedActionResult({
      actionId: "act-2",
      inputIssued: true,
      verified: undefined,
      beforeEvidence: "obs-1",
      afterEvidence: null,
      startedAt: 10,
      endedAt: 20,
    });
    expect(unknown?.observedEffect.status).toBe("unknown");
  });

  test("stale, paused or blocked probes cannot validate a finish", () => {
    expect(finishProbeIsFresh({ ok: true, stale: true, screenText: "draft" })).toBe(false);
    expect(finishProbeIsFresh({ paused: true, frontWindow: "Notepad" })).toBe(false);
    expect(
      finishProbeIsFresh({
        ok: true,
        screenText: "draft",
        observation: { coverage: { status: "blocked" } },
      }),
    ).toBe(false);
  });
});

describe("turn destination", () => {
  test("an explicit chat destination never controls the PC", () => {
    const explicit = explicitTurnDestination({ destination: "chat" });
    const resolved = resolveTurnDestination({
      prompt: "On this PC, open Notepad",
      explicit,
      routed: "host",
      hostReady: true,
    });
    expect(resolved).toMatchObject({ kind: "chat", hostComputerAllowed: false });
  });

  test("explicit host and vm surfaces still work", () => {
    expect(
      resolveTurnDestination({
        prompt: "hello",
        explicit: explicitTurnDestination({ surface: "host" }),
        routed: "neither",
        hostReady: true,
      }).hostSurface,
    ).toBe("host");
    expect(
      resolveTurnDestination({
        prompt: "On this PC, open Notepad",
        explicit: explicitTurnDestination({ surface: "vm" }),
        routed: "host",
        hostReady: true,
      }),
    ).toMatchObject({ kind: "vm", hostComputerAllowed: false });
  });

  test("legacy auto-routing does not let a brief move a chat turn to the PC", () => {
    const chat = resolveTurnDestination({
      prompt: "What should I cook tonight?",
      routed: "neither",
      hostReady: true,
      brief: { kind: "question", surface: "host", onScreen: true },
    });
    expect(chat).toMatchObject({
      kind: "chat",
      source: "legacy_auto",
      hostComputerAllowed: false,
    });
    const legacy = resolveTurnDestination({
      prompt: "On this PC, open Notepad",
      routed: "host",
      hostReady: true,
    });
    expect(legacy).toMatchObject({ kind: "host", source: "legacy_auto" });
    const task = createDecisionTask({
      taskId: "t",
      runId: "r",
      originalRequest: "chat",
      revision: 1,
      destination: { kind: "chat" },
      destinationSource: "legacy_auto",
      remainingTimeMs: 1,
      remainingSteps: 1,
    });
    expect(task.allowedScope.tools).not.toContain("HostComputer");
    expect(applyTaskCorrection(task, "Actually, wait.", []).destinationSource).toBe("legacy_auto");
  });
});

describe("interruptions", () => {
  test("stop, takeover, permission, sensitive fields and corrections supersede decisions", () => {
    const all = {
      stopped: true,
      takeover: true,
      permissionChanged: true,
      sensitiveField: true,
      correctionPending: true,
    };
    expect(pendingInterruption(all)?.kind).toBe("stop");
    expect(pendingInterruption({ ...all, stopped: false })?.kind).toBe("takeover");
    expect(pendingInterruption({ permissionChanged: true, correctionPending: true })?.kind).toBe(
      "permission_change",
    );
    expect(pendingInterruption({ sensitiveField: true }, { action: "type" })?.kind).toBe(
      "sensitive_field",
    );
    expect(pendingInterruption({ correctionPending: true })?.kind).toBe("correction");
    expect(pendingInterruption({ decisionRevision: 1, taskRevision: 2 })?.kind).toBe(
      "stale_revision",
    );
    expect(
      hostPermissionChanged(
        { enabled: true, machineId: "pc" },
        { enabled: false, machineId: "pc" },
      ),
    ).toBe(true);
  });

  test("an uncertain write requires inspection before further input", () => {
    const ledger = new HostWriteLedger();
    ledger.observe({ action: "type", text: "x" }, { ok: false, timedOut: true });
    expect(ledger.needsInspection).toBe(true);
    const state = { uncertainWrite: ledger.needsInspection };
    expect(pendingInterruption(state, { action: "type", text: "x" })?.kind).toBe("uncertain_write");
    expect(pendingInterruption(state, { action: "screenshot" })).toBeNull();
    ledger.observe({ action: "screenshot" }, { ok: false, error: "no capture" });
    expect(ledger.needsInspection).toBe(true);
    ledger.observe({ action: "screenshot" }, { ok: true, screenText: "x" });
    expect(ledger.needsInspection).toBe(false);
  });
});
