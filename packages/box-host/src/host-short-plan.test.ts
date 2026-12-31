import { afterEach, describe, expect, test } from "bun:test";
import { parseShortPlan, releaseNextPlanStep, shortPlansEnabled } from "./host-short-plan.ts";

const previous = process.env.AGENTOS_HOST_SHORT_PLANS;

afterEach(() => {
  if (previous === undefined) delete process.env.AGENTOS_HOST_SHORT_PLANS;
  else process.env.AGENTOS_HOST_SHORT_PLANS = previous;
});

describe("short host plans", () => {
  test("stay off by default", () => {
    delete process.env.AGENTOS_HOST_SHORT_PLANS;
    expect(shortPlansEnabled()).toBe(false);
    expect(parseShortPlan({ actions: [{ action: "launch" }, { action: "type", text: "hi" }] })).toBeNull();
  });

  test("accepts up to four low-risk actions and rejects a submit", () => {
    process.env.AGENTOS_HOST_SHORT_PLANS = "1";
    expect(
      parseShortPlan({
        actions: [
          { action: "launch", target: "Notepad" },
          { action: "type", text: "hello", submit: false },
        ],
      }),
    ).toHaveLength(2);
    expect(parseShortPlan({ actions: [{ action: "type", text: "hello", submit: true }, { action: "wait" }] })).toBeNull();
    expect(
      parseShortPlan({
        actions: [
          { action: "click" },
          { action: "click" },
          { action: "click" },
          { action: "click" },
          { action: "click" },
        ],
      }),
    ).toBeNull();
  });

  test("drops the rest of the plan after Stop or an unverified step", () => {
    const queue = [{ action: "type", text: "a" }, { action: "click", element: "Save" }];
    expect(
      releaseNextPlanStep(queue, {
        stopped: true,
        revision: 1,
        expectedRevision: 1,
        targetPresent: true,
        permissionOk: true,
        previousVerified: true,
      }),
    ).toBeNull();
    expect(queue).toEqual([]);
  });

  test("drops the rest of the plan when the task revision changes", () => {
    const queue = [{ action: "type", text: "a" }, { action: "click", element: "Save" }];
    expect(
      releaseNextPlanStep(queue, {
        stopped: false,
        revision: 2,
        expectedRevision: 1,
        targetPresent: true,
        permissionOk: true,
        previousVerified: true,
      }),
    ).toBeNull();
    expect(queue).toEqual([]);
  });
});
