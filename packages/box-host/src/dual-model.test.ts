import { describe, expect, test } from "bun:test";
import {
  createDualModelState,
  noteDualModelStepOutcome,
  selectDualModelTier,
} from "@agentos/tools";

describe("System 1 / System 2 dual-model routing, handoff, and 2-strike hysteresis", () => {
  test("routes step 0 to System 2, routine planned steps to System 1, and emits compact handoff on failure", () => {
    const state = createDualModelState();

    // Step 0: always System 2
    const s0 = selectDualModelTier(state, {
      stepIndex: 0,
      hasExecutor: true,
      dualModelEnabled: true,
      hasActivePlan: true,
      activeItemKey: "Open OBS and start recording",
    });
    expect(s0.tier).toBe("system2");
    expect(s0.handoffNote).toBeNull();
    noteDualModelStepOutcome(state, {
      activeItemKey: "Open OBS and start recording",
      calls: [
        { toolName: "HostComputer", actionSummary: "launch OBS Studio", ok: true, verified: true },
      ],
    });

    // Step 1: routine execution on System 1
    const s1 = selectDualModelTier(state, {
      stepIndex: 1,
      hasExecutor: true,
      dualModelEnabled: true,
      hasActivePlan: true,
      activeItemKey: "Open OBS and start recording",
    });
    expect(s1.tier).toBe("system1");
    noteDualModelStepOutcome(state, {
      activeItemKey: "Open OBS and start recording",
      calls: [{ toolName: "HostComputer", actionSummary: "elements", ok: true }],
    });

    // Step 2: System 1 clicks Start Recording but verified=false (strike 1)
    const s2 = selectDualModelTier(state, {
      stepIndex: 2,
      hasExecutor: true,
      dualModelEnabled: true,
      hasActivePlan: true,
      activeItemKey: "Open OBS and start recording",
    });
    expect(s2.tier).toBe("system1");
    noteDualModelStepOutcome(state, {
      activeItemKey: "Open OBS and start recording",
      calls: [
        {
          toolName: "HostComputer",
          actionSummary: "click Start Recording",
          ok: true,
          verified: false,
        },
      ],
    });

    // Step 3: escalates to System 2 with compact [System 1 Handoff]
    const s3 = selectDualModelTier(state, {
      stepIndex: 3,
      hasExecutor: true,
      dualModelEnabled: true,
      hasActivePlan: true,
      activeItemKey: "Open OBS and start recording",
    });
    expect(s3.tier).toBe("system2");
    expect(s3.pinnedItem).toBe(false);
    expect(s3.handoffNote).toContain("[System 1 Handoff]");
    expect(s3.handoffNote).toContain("1. HostComputer elements -> OK");
    expect(s3.handoffNote).toContain("2. HostComputer click Start Recording -> UNVERIFIED");
    expect(s3.handoffNote).toContain("DO NOT repeat verbatim");
  });

  test("locks System 2 after 2 strikes on the same checklist item until Validator advances to next item", () => {
    const state = createDualModelState();

    // Step 0 System 2 healthy
    selectDualModelTier(state, {
      stepIndex: 0,
      hasExecutor: true,
      dualModelEnabled: true,
      hasActivePlan: true,
      activeItemKey: "Item A",
    });
    noteDualModelStepOutcome(state, {
      activeItemKey: "Item A",
      calls: [{ toolName: "Computer", actionSummary: "navigate https://ex.com", ok: true }],
    });

    // Strike 1 on Item A
    expect(
      selectDualModelTier(state, {
        stepIndex: 1,
        hasExecutor: true,
        dualModelEnabled: true,
        hasActivePlan: true,
        activeItemKey: "Item A",
      }).tier,
    ).toBe("system1");
    noteDualModelStepOutcome(state, {
      activeItemKey: "Item A",
      calls: [{ toolName: "Computer", actionSummary: "click @e3", ok: false, error: "STALE_REF" }],
    });

    // System 2 recovers once
    expect(
      selectDualModelTier(state, {
        stepIndex: 2,
        hasExecutor: true,
        dualModelEnabled: true,
        hasActivePlan: true,
        activeItemKey: "Item A",
      }).tier,
    ).toBe("system2");
    noteDualModelStepOutcome(state, {
      activeItemKey: "Item A",
      calls: [{ toolName: "Computer", actionSummary: "snapshot", ok: true }],
    });

    // Strike 2 on Item A
    expect(
      selectDualModelTier(state, {
        stepIndex: 3,
        hasExecutor: true,
        dualModelEnabled: true,
        hasActivePlan: true,
        activeItemKey: "Item A",
      }).tier,
    ).toBe("system1");
    noteDualModelStepOutcome(state, {
      activeItemKey: "Item A",
      calls: [
        { toolName: "Computer", actionSummary: "click @e4", ok: true, blockedSignature: true },
      ],
    });

    // Step 4: System 2 runs recovery
    const rec = selectDualModelTier(state, {
      stepIndex: 4,
      hasExecutor: true,
      dualModelEnabled: true,
      hasActivePlan: true,
      activeItemKey: "Item A",
    });
    expect(rec.tier).toBe("system2");
    expect(rec.pinnedItem).toBe(true);
    noteDualModelStepOutcome(state, {
      activeItemKey: "Item A",
      calls: [{ toolName: "Computer", actionSummary: "scroll down", ok: true }],
    });

    // Step 5: STILL on Item A -> 2-strike hysteresis keeps System 2 locked even after clean step!
    const locked = selectDualModelTier(state, {
      stepIndex: 5,
      hasExecutor: true,
      dualModelEnabled: true,
      hasActivePlan: true,
      activeItemKey: "Item A",
    });
    expect(locked.tier).toBe("system2");
    expect(locked.reason).toContain("2-strike");

    // Step 6: Validator marks Item A DONE and checklist advances to Item B -> System 1 resumes!
    const nextItem = selectDualModelTier(state, {
      stepIndex: 6,
      hasExecutor: true,
      dualModelEnabled: true,
      hasActivePlan: true,
      activeItemKey: "Item B",
    });
    expect(nextItem.tier).toBe("system1");
    expect(nextItem.pinnedItem).toBe(false);
  });

  test("honors dualModelEnabled=false opt-out", () => {
    const state = createDualModelState();
    const decision = selectDualModelTier(state, {
      stepIndex: 2,
      hasExecutor: true,
      dualModelEnabled: false,
      hasActivePlan: true,
      activeItemKey: "Item A",
    });
    expect(decision.tier).toBe("system2");
  });
});
