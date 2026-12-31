import { describe, expect, test } from "bun:test";
import { classifyHostRecovery, hostRecoveryEnabled, nextRecoveryStep } from "./host-recovery.ts";

describe("host recovery", () => {
  test("stays off unless the flag is exactly 1", () => {
    expect(hostRecoveryEnabled({})).toBe(false);
    expect(hostRecoveryEnabled({ AGENTOS_HOST_RECOVERY: "true" })).toBe(false);
    expect(hostRecoveryEnabled({ AGENTOS_HOST_RECOVERY: "1" })).toBe(true);
  });

  test("a refusal drops the queue and never retries the same input", () => {
    const decision = classifyHostRecovery(
      { action: "click", element: "Save" },
      { ok: false, inputIssued: false, error: "No control named Save" },
    );
    expect(decision.kind).toBe("unmatched");
    expect(decision.invalidateQueue).toBe(true);
    expect(decision.retry).toBe(false);
    expect(decision.refreshOnce).toBe(true);
  });

  test("an unconfirmed write is reconciled before any further input", () => {
    const decision = classifyHostRecovery(
      { action: "type", text: "hello" },
      { ok: false, verified: false, uncertain: true, inputIssued: true },
    );
    expect(decision.kind).toBe("unconfirmed");
    expect(decision.reconcile).toBe(true);
    expect(decision.retry).toBe(false);
  });

  test("a policy denial stops and does not route around the restriction", () => {
    const decision = classifyHostRecovery(
      { action: "click", element: "Delete" },
      { ok: false, policyDenied: true, error: "policy denied" },
    );
    expect(decision.kind).toBe("policy");
    expect(decision.stop).toBe(true);
    expect(decision.retry).toBe(false);
  });

  test("a second miss stops after the one allowed refresh", () => {
    const budget = { used: false };
    const first = nextRecoveryStep(
      classifyHostRecovery({ action: "click" }, { ok: false, stale: true }),
      budget,
    );
    expect(first.stop).toBe(false);
    const second = nextRecoveryStep(
      classifyHostRecovery({ action: "click" }, { ok: false, stale: true }),
      budget,
    );
    expect(second.stop).toBe(true);
  });
});
