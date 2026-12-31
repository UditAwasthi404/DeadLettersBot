import { describe, expect, test } from "bun:test";
import { compileRunToSkill } from "@agentos/tools";
import { runSkillOnFastLane } from "./skill-runner.ts";

describe("runSkillOnFastLane", () => {
  test("replays substituted steps and stops when the Go button disappears", async () => {
    const skill = compileRunToSkill(
      {
        outcome: "pass",
        verified: true,
        prompt: "Search notes",
        steps: [
          {
            action: "type",
            element: "Search",
            text: "quarterly report",
            args: { action: "type", element: "Search", text: "quarterly report" },
            ok: true,
          },
          {
            action: "click",
            element: "Go",
            args: { action: "click", element: "Go" },
            ok: true,
          },
        ],
      },
      { name: "Search notes" },
    );

    let typed = "";
    let step = 0;
    const result = await runSkillOnFastLane(
      skill,
      { query: "budget 2027" },
      {
        observe: () => {
          step += 1;
          return {
            windowTitle: "Notes",
            screenText: step === 1 ? "Search Go" : `Search ${typed}`,
            controls: step === 1 ? [{ name: "Search" }, { name: "Go" }] : [{ name: "Search" }],
          };
        },
        execute: async (args) => {
          if (typeof args.text === "string") typed = args.text;
          return { ok: true };
        },
        fallbackToAgent: async ({ reason }) => ({
          ok: true,
          status: "fallback",
          completed: 1,
          error: reason,
          fallback: true,
        }),
      },
      {
        executionMode: "protected_pc",
        hostControlEnabled: true,
        localMachineAccess: "always_allow",
      },
    );
    expect(typed).toBe("budget 2027");
    expect(result.fallback).toBeUndefined();
    expect(result.ok).toBe(false);
    expect(result.completed).toBe(1);
    expect(result.stop?.kind).toBe("changed_target");
  });
});
