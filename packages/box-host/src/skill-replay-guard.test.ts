import { describe, expect, test } from "bun:test";
import { compileRunToSkill } from "@agentos/tools";
import { controlObservation } from "./control-observation.ts";
import { type TurnDestination, resolveTurnDestination } from "./decision-shadow.ts";
import {
  SkillReplayGuard,
  bindSkillStep,
  cachedSkillTargets,
  destinationRefusal,
  isComputerSkillStep,
  replayVerifiedSkill,
  withoutCachedTargets,
} from "./skill-replay-guard.ts";

const host: TurnDestination = { kind: "host", source: "explicit", hostSurface: "host", hostComputerAllowed: true };
const vm: TurnDestination = { kind: "vm", source: "explicit", hostSurface: "neither", hostComputerAllowed: false };
const chat: TurnDestination = { kind: "chat", source: "explicit", hostSurface: "neither", hostComputerAllowed: false };

const hostShot = (id: string, names: string[], text = names.join(" "), frontWindow = "Notes - Editor") => ({
  ok: true,
  observationId: id,
  frontWindow,
  screenText: text,
  marks: names.map((name, index) => ({ id: index + 10, name })),
});

const vmShot = (id: string, body: string, url = "https://app.example.com/") => ({
  ok: true,
  action: "snapshot",
  snapshotId: id,
  url,
  outline: `[text] snapshot ${id} page 1/1\n${body}`,
});

function hostGuard(instruction = "Click Save") {
  const guard = new SkillReplayGuard({ steps: [{ instruction }], destination: host });
  guard.record({ tool: "HostComputer", args: { action: "screenshot" }, result: hostShot("o1", ["Save", "Name"]), index: 0 });
  return guard;
}

function act(guard: SkillReplayGuard, args: Record<string, unknown>, result: unknown, tool = "HostComputer") {
  const surface = tool === "HostComputer" ? "host" : "vm";
  const binding = guard.bind({ tool, args, index: 0, decisionRevision: guard.revision, observedId: guard.view(surface)?.id ?? "" });
  if (binding.kind !== "bound") throw new Error(`not bound: ${binding.kind}`);
  return guard.record({ tool, args: binding.step.args, result, index: 0 });
}

describe("skill replay binding", () => {
  test("replaces a cached mark with the control on the current screen", () => {
    const guard = hostGuard();
    const binding = guard.bind({
      tool: "HostComputer",
      args: { action: "click", element: "Save", mark: 3, x: 40, y: 50 },
      index: 0,
      decisionRevision: 1,
      observedId: "o1",
    });
    expect(binding.kind).toBe("bound");
    if (binding.kind !== "bound") return;
    expect(binding.step.args).toEqual({ action: "click", element: "Save", mark: 10, expectWindow: "Notes - Editor" });
    expect(binding.step.observationId).toBe("o1");
    expect(binding.step.revision).toBe(1);
  });

  test("requires a current observation of the current revision", () => {
    const guard = new SkillReplayGuard({ steps: [{ instruction: "Click Save" }], destination: host });
    const args = { action: "click", element: "Save" };
    expect(guard.bind({ tool: "HostComputer", args, index: 0, decisionRevision: 1, observedId: "" }).kind).toBe("observe");
    guard.record({ tool: "HostComputer", args: { action: "screenshot" }, result: hostShot("o1", ["Save"]), index: 0 });
    expect(guard.bind({ tool: "HostComputer", args, index: 0, decisionRevision: 1, observedId: "o0" }).kind).toBe("observe");
    guard.correct(2, { rejected: [], note: "" });
    expect(guard.view("host")).toBeNull();
    expect(guard.nextInspection()).toEqual({ name: "HostComputer", args: { action: "screenshot" } });
    guard.record({ tool: "HostComputer", args: { action: "screenshot" }, result: hostShot("o2", ["Save"]), index: 0 });
    expect(guard.bind({ tool: "HostComputer", args, index: 0, decisionRevision: 1, observedId: "o2" }).kind).toBe("observe");
    const fresh = guard.bind({ tool: "HostComputer", args, index: 0, decisionRevision: 2, observedId: "o2" });
    expect(fresh.kind === "bound" && fresh.step.revision).toBe(2);
  });

  test("stops on a saved coordinate, a saved mark, a missing or an ambiguous target", () => {
    const stopFor = (args: Record<string, unknown>, instruction = "Click Save", names = ["Save", "Name"]) => {
      const guard = new SkillReplayGuard({ steps: [{ instruction }], destination: host });
      guard.record({ tool: "HostComputer", args: { action: "screenshot" }, result: hostShot("o1", names), index: 0 });
      const binding = guard.bind({ tool: "HostComputer", args, index: 0, decisionRevision: 1, observedId: "o1" });
      return binding.kind === "stop" ? binding.stop.kind : binding.kind;
    };
    expect(stopFor({ action: "click", x: 10, y: 20 })).toBe("changed_target");
    expect(stopFor({ action: "click", mark: 10 }, "Click mark 10")).toBe("changed_target");
    expect(stopFor({ action: "click", element: "Delete" })).toBe("changed_target");
    expect(stopFor({ action: "click", element: "Save" }, "Click Save", ["Save", "Save"])).toBe("changed_target");
    expect(stopFor({ action: "click", element: "Save", expectWindow: "Inbox - Mail" })).toBe("changed_target");
  });

  test("binds a VM control to the current snapshot ref", () => {
    const view = controlObservation("Computer", vmShot("sabc", '@e7 button "Next"\n@e8 heading "Next"'), { revision: 1, fallbackId: "1" });
    const binding = bindSkillStep({
      tool: "Computer",
      args: { action: "click", query: "Next", ref: "@e2" },
      view,
      revision: 1,
      decisionRevision: 1,
      stored: true,
    });
    expect(binding.kind === "bound" && binding.step.args.ref).toBe("@sabc:e7");
  });

  test("strips saved coordinates and marks from instructions", () => {
    const instruction = "Click mark 4 at (120, 340) then @e9";
    expect(cachedSkillTargets(instruction)).toEqual({ marks: [4], refs: ["@e9"], points: [[120, 340]] });
    const cleaned = withoutCachedTargets(instruction);
    expect(cleaned).not.toContain("120");
    expect(cleaned).not.toContain("@e9");
    expect(cleaned).not.toMatch(/mark 4/);
    expect(withoutCachedTargets("Say one")).toBe("Say one");
    expect(isComputerSkillStep("Say one")).toBe(false);
  });
});

describe("skill replay verification", () => {
  test("advances only after the intended effect is visible", () => {
    const guard = hostGuard('Type hello into Name and verify "Saved"');
    expect(guard.completion(0)).toContain("no verified");
    expect(act(guard, { action: "type", element: "Name", text: "hello" }, hostShot("o2", ["Save", "Name"], "Save Name hello Saved"))).toBeNull();
    expect(guard.completion(0)).toBeNull();
  });

  test("stops when the step ran without its effect", () => {
    expect(act(hostGuard(), { action: "click", element: "Save" }, hostShot("o2", ["Save", "Name"]))?.kind).toBe("unmet_expectation");
    expect(act(hostGuard(), { action: "type", element: "Name", text: "hello" }, hostShot("o2", ["Save", "Name"], "Save Name other"))?.kind).toBe("unmet_expectation");
    expect(act(hostGuard('Click Save and expect "Done"'), { action: "click", element: "Save" }, hostShot("o2", ["Save", "Name"], "changed"))?.kind).toBe("unmet_expectation");
  });

  test("stops on unexpected navigation", () => {
    expect(act(hostGuard(), { action: "click", element: "Save" }, hostShot("o2", ["Inbox"], "Inbox", "Inbox - Mail"))?.kind).toBe("unexpected_navigation");
    const guard = new SkillReplayGuard({ steps: [{ instruction: "Click Next" }], destination: vm });
    guard.record({ tool: "Computer", args: { action: "snapshot" }, result: vmShot("s1", '@e1 button "Next"'), index: 0 });
    const stopped = act(guard, { action: "click", query: "Next" }, { ...vmShot("s2", '@e1 link "Ads"', "https://ads.test/"), action: "click", verified: true }, "Computer");
    expect(stopped?.kind).toBe("unexpected_navigation");
  });

  test("stops on a pending confirmation", () => {
    expect(act(hostGuard(), { action: "click", element: "Save" }, { ok: false, needsConfirmation: true, inputIssued: false, summary: "Confirm" })?.kind).toBe("pending_confirmation");
    const guard = new SkillReplayGuard({ steps: [{ instruction: "Click Next" }], destination: vm });
    guard.record({ tool: "Computer", args: { action: "snapshot" }, result: vmShot("s1", '@e1 button "Next"'), index: 0 });
    expect(act(guard, { action: "click", query: "Next" }, { ok: true, pendingDialog: { type: "confirm", message: "Sure?" } }, "Computer")?.kind).toBe("pending_confirmation");
  });

  test("takes a full observation before judging a partial result", () => {
    const guard = new SkillReplayGuard({ steps: [{ instruction: "Click Next" }], destination: vm });
    guard.record({ tool: "Computer", args: { action: "snapshot" }, result: vmShot("s1", '@e1 button "Next"'), index: 0 });
    expect(act(guard, { action: "click", query: "Next" }, { ok: true, action: "click", outline: "[ax-diff s1->s2]\n+ x", outlineMode: "diff", verified: true, changed: true }, "Computer")).toBeNull();
    expect(guard.completion(0)).toContain("not been verified");
    expect(guard.nextInspection()).toEqual({ name: "Computer", args: { action: "snapshot" } });
    expect(guard.record({ tool: "Computer", args: { action: "snapshot" }, result: vmShot("s3", '@e1 button "Finish"'), index: 0 })).toBeNull();
    expect(guard.completion(0)).toBeNull();
  });

  test("a disconnect keeps the step pending until a fresh observation confirms it", () => {
    const guard = hostGuard();
    expect(act(guard, { action: "click", element: "Save" }, { ok: false, disconnected: true, error: "gone" })).toBeNull();
    expect(guard.stop).toBeNull();
    expect(guard.view("host")).toBeNull();
    expect(guard.record({ tool: "HostComputer", args: { action: "screenshot" }, result: hostShot("o2", ["Save", "Name"]), index: 0 })?.kind).toBe("unmet_expectation");
  });

  test("chat skills without screen actions still complete", () => {
    const guard = new SkillReplayGuard({ steps: [{ instruction: "Say one" }], destination: chat });
    expect(guard.completion(0)).toBeNull();
  });
});

describe("skill replay destinations", () => {
  test("chat sends no computer input and explicit destinations stay in force", () => {
    for (const tool of ["HostComputer", "Computer", "BrowserClick", "RequestLocalExec", "SecureHandoff"]) {
      expect(destinationRefusal(chat, tool)).toBeTruthy();
    }
    expect(destinationRefusal(chat, "SearchWeb")).toBeNull();
    expect(destinationRefusal(vm, "HostComputer")).toBeTruthy();
    expect(destinationRefusal(vm, "Computer")).toBeNull();
    expect(destinationRefusal(host, "Computer")).toBeTruthy();
    expect(destinationRefusal(host, "HostComputer")).toBeNull();
    const guard = new SkillReplayGuard({ steps: [{ instruction: "Click Save" }], destination: chat });
    const binding = guard.bind({ tool: "HostComputer", args: { action: "screenshot" }, index: 0, decisionRevision: 1 });
    expect(binding.kind === "stop" && binding.stop.kind).toBe("destination");
  });

  test("legacy auto-routing does not escalate to the PC", () => {
    const legacy = resolveTurnDestination({
      prompt: "Summarize my notes",
      routed: "neither",
      hostReady: true,
      brief: { kind: "task", surface: "host", onScreen: true },
    });
    expect(legacy.hostComputerAllowed).toBe(false);
    expect(destinationRefusal(legacy, "HostComputer")).toBeTruthy();
    expect(destinationRefusal(legacy, "RequestLocalExec")).toBeTruthy();
  });
});

describe("replayVerifiedSkill", () => {
  const policy = { executionMode: "protected_pc" as const, hostControlEnabled: true, localMachineAccess: "always_allow" as const };
  const skill = (args: Record<string, unknown>, element?: string) =>
    compileRunToSkill(
      { outcome: "pass", verified: true, prompt: "Open notes", steps: [{ action: String(args.action), ...(element ? { element } : {}), args, ok: true }] },
      { name: "Notes" },
    );

  test("rebinds a stored step and verifies its effect", async () => {
    let opened = false;
    const calls: Array<{ args: Record<string, unknown>; binding?: { observationId: string; revision: number } }> = [];
    const result = await replayVerifiedSkill(
      skill({ action: "click", element: "Open", mark: 2, x: 5, y: 6 }, "Open"),
      {},
      {
        observe: () => ({
          observationId: opened ? "o2" : "o1",
          windowTitle: "Notes",
          screenText: opened ? "Opened note" : "Open",
          controls: opened ? [{ name: "Close", mark: 1 }] : [{ name: "Open", mark: 9 }],
        }),
        execute: (args, _observation, binding) => {
          calls.push({ args, binding });
          opened = true;
          return { ok: true };
        },
        revision: () => 4,
      },
      { policy, destination: host },
    );
    expect(result.ok).toBe(true);
    expect(calls[0]?.args.mark).toBe(9);
    expect(calls[0]?.args.x).toBeUndefined();
    expect(calls[0]?.binding).toEqual({ observationId: "o1", revision: 4 });
  });

  test("refuses a stored coordinate-only step and a chat destination", async () => {
    const runner = {
      observe: () => ({ windowTitle: "Notes", screenText: "Open", controls: [{ name: "Open" }] }),
      execute: () => {
        throw new Error("should not run");
      },
    };
    const stored = skill({ action: "click", x: 10, y: 20 });
    expect((await replayVerifiedSkill(stored, {}, runner, { policy, destination: host })).stop?.kind).toBe("changed_target");
    expect((await replayVerifiedSkill(stored, {}, runner, { policy, destination: chat })).stop?.kind).toBe("destination");
  });

  test("stops when the stored step has no visible effect", async () => {
    const result = await replayVerifiedSkill(
      skill({ action: "click", element: "Open" }, "Open"),
      {},
      {
        observe: () => ({ windowTitle: "Notes", screenText: "Open", controls: [{ name: "Open" }] }),
        execute: () => ({ ok: true }),
      },
      { policy, destination: host },
    );
    expect(result.stop?.kind).toBe("unmet_expectation");
  });
});
