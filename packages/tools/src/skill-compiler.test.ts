import { describe, expect, test } from "bun:test";
import {
  SkillCompileError,
  compileRunToSkill,
  compileTeachSessionToSkill,
  substituteSkillParams,
} from "./skill-compiler.ts";
import { replayCompiledSkill, runSkill } from "./skill-replay.ts";
import { SqliteSkillStore } from "./skill-store.ts";
import { TeachRecorder } from "./teach-repeat.ts";

const verifiedSearch = {
  runId: "run-search-1",
  prompt: "Search for quarterly report",
  outcome: "pass",
  verified: true,
  steps: [
    {
      action: "launch",
      args: { action: "launch", target: "Notepad" },
      ok: true,
    },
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
};

describe("compileRunToSkill", () => {
  test("compiles a verified run into a parameterized skill", () => {
    const skill = compileRunToSkill(verifiedSearch, { name: "Search notes" });
    expect(skill.verified).toBe(true);
    expect(skill.steps).toHaveLength(3);
    expect(skill.parameters.some((param) => param.name === "query")).toBe(true);
    expect(skill.steps[1]?.args.text).toBe("{{query}}");
    expect(skill.steps[1]?.selector.uia).toBe("Search");
    expect(skill.steps[1]?.selector.fallbackHints).toContain("Search");
    expect(skill.steps[2]?.safetyTier).toBeGreaterThanOrEqual(1);
  });

  test("refuses a run that types into a password field", () => {
    expect(() =>
      compileRunToSkill({
        outcome: "pass",
        verified: true,
        steps: [
          {
            action: "type",
            element: "Password",
            text: "hunter2",
            isPassword: true,
            args: { action: "type", element: "Password", text: "hunter2" },
            ok: true,
          },
        ],
      }),
    ).toThrow(SkillCompileError);
  });

  test("strips password steps when asked and keeps the safe remainder", () => {
    const skill = compileRunToSkill(
      {
        outcome: "pass",
        verified: true,
        prompt: "Sign in and open inbox",
        steps: [
          {
            action: "type",
            element: "Password",
            text: "hunter2",
            isPassword: true,
            windowTitle: "Sign in",
            ok: true,
          },
          {
            action: "click",
            element: "Inbox",
            args: { action: "click", element: "Inbox" },
            ok: true,
          },
        ],
      },
      { sensitivePolicy: "strip", name: "Open inbox" },
    );
    expect(skill.steps).toHaveLength(1);
    expect(skill.steps[0]?.selector.uia).toBe("Inbox");
    expect(JSON.stringify(skill)).not.toContain("hunter2");
  });

  test("refuses a failed or interrupted run", () => {
    expect(() =>
      compileRunToSkill({ ...verifiedSearch, outcome: "fail", verified: false }),
    ).toThrow(/verified successful run/);
    expect(() => compileRunToSkill({ ...verifiedSearch, interrupted: true })).toThrow(
      /verified successful run/,
    );
  });

  test("compiles a teach session through TeachRecorder", () => {
    const recorder = new TeachRecorder();
    recorder.start("example.com", "Fill Name on contact");
    recorder.record({ action: "set_field", label: "Name", value: "Ada Lovelace" });
    recorder.record({ action: "click", label: "Submit" });
    const skill = compileTeachSessionToSkill(recorder, { name: "Fill contact" });
    expect(skill.steps.length).toBe(2);
    expect(skill.steps[0]?.args.text).toBe("{{query}}");
  });
});

describe("skill store and replay", () => {
  test("substitutes parameters and falls back on UI drift", async () => {
    const store = new SqliteSkillStore(":memory:");
    const compiled = compileRunToSkill(verifiedSearch, { name: "Search notes" });
    const saved = store.create(compiled);
    const substituted = substituteSkillParams(saved, { query: "budget 2027" });
    expect(substituted.steps[1]?.args.text).toBe("budget 2027");
    expect(substituted.steps[1]?.args.text).toBe("budget 2027");

    let drifted = false;
    const replay = await runSkill(
      store,
      saved.id,
      { query: "budget 2027" },
      {
        observe: () => ({
          windowTitle: "Notes",
          screenText: drifted ? "Search" : "Search Go",
          controls: drifted ? [{ name: "Search" }] : [{ name: "Search" }, { name: "Go" }],
        }),
        execute: async (args) => {
          if (args.action === "type") drifted = true;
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
    );
    expect(replay.ok).toBe(true);
    expect(replay.fallback).toBe(true);
    store.close();
  });

  test("pauses replay when the policy gateway sees a password field", async () => {
    const skill = compileRunToSkill(
      {
        outcome: "pass",
        verified: true,
        steps: [
          {
            action: "type",
            element: "Account",
            text: "ada",
            args: { action: "type", element: "Account", text: "ada" },
            ok: true,
          },
        ],
      },
      { parameters: { query: "ada" } },
    );
    const result = await replayCompiledSkill(
      skill,
      { query: "ada" },
      {
        observe: () => ({
          windowTitle: "Sign in",
          controls: [{ name: "Account", isPassword: true }],
        }),
        execute: async () => ({ ok: true }),
      },
      {
        executionMode: "protected_pc",
        hostControlEnabled: true,
        localMachineAccess: "always_allow",
      },
    );
    expect(result.status).toBe("paused");
    expect(result.ok).toBe(false);
  });
});
