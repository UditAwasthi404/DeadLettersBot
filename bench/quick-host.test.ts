import { describe, expect, test } from "bun:test";
import {
  QuickHost,
  parseQuickHostCommand,
  quickHostCandidate,
} from "../packages/box-host/src/quick-host.ts";
import { finishProbeIsFresh } from "../packages/box-host/src/decision-shadow.ts";
import * as quick from "../packages/box-host/src/quick-host.ts";
import { examples, fixtureView, simulateHostTurn } from "./quick-host.ts";

describe("offline PC commands", () => {
  for (const [prompt, actions, evidence] of examples) {
    test(prompt + " uses the turn loop with no inference or redundant finish capture", async () => {
      const result = await simulateHostTurn(prompt);
      expect(result.modelCalls).toBe(0);
      expect(result.actions).toEqual([...actions]);
      expect(result.reply).toContain(evidence);
    });
  }

  test("a click still goes through the approval gate", async () => {
    const run = await simulateHostTurn("Click Settings", { denyClick: true });
    expect(run.approvals).toBe(2);
    expect(run.actions).toEqual(["screenshot"]);
    expect(run.reply).not.toContain("Clicked");
  });

  test("ambiguous controls and uncertain writes never turn into speculative clicks", async () => {
    const duplicate = await simulateHostTurn("Click Settings", { duplicate: true });
    expect(duplicate.actions).toEqual(["screenshot"]);
    expect(duplicate.reply).toContain("unique");
    const unverified = await simulateHostTurn("Click Settings", { unverified: true });
    expect(unverified.actions).toEqual(["screenshot", "click", "screenshot"]);
    expect(unverified.modelCalls).toBe(0);
    expect(unverified.reply).not.toContain("Clicked");
  });

  test("only a self-contained user command routed to this PC may take the shortcut", () => {
    for (const text of [
      "Click Delete",
      "scroll down twice",
      "click home and enter",
      "open Notepad.exe",
      "Open Notepad\nand type hello",
      "if ready, scroll down",
      "read this screen and explain",
      "don't click Search",
    ]) {
      expect(parseQuickHostCommand(text)).toBeNull();
    }
    const turn = {
      type: "user",
      input: { prompt: "On this PC, please click the “Search” button." },
    };
    expect(quickHostCandidate(turn)).toEqual({ kind: "click", label: "Search" });
    expect(quickHostCandidate({ ...turn, type: "routine" })).toBeNull();
    for (const extra of [
      { destination: "chat" },
      { destination: "vm" },
      { skillId: "skill" },
      { resumeCheckpointBlobId: "old" },
      { attachments: [{}] },
    ]) {
      expect(quickHostCandidate({ ...turn, input: { ...turn.input, ...extra } })).toBeNull();
    }
  });

  test("failed, redacted, stale, mismatched and purely visual targets cannot authorize input", () => {
    const view = fixtureView("current");
    for (const extra of [
      { stale: true },
      { ok: false },
      { paused: true },
      { refused: true },
      { lostAck: true },
      { skipScreenshot: true },
      { frontWindow: "Other" },
      { taskRevision: 3 },
      { observationId: "wrong" },
      {
        observation: {
          ...view.observation,
          sensitivity: { ...view.observation.sensitivity, level: "redacted" },
        },
      },
      { marks: [{ id: 1, name: "Settings" }] },
      { marks: [{ id: 1, name: "Settings", role: "Text" }] },
    ]) {
      const lane = new QuickHost({ kind: "click", label: "Settings" }, 1);
      lane.observe({ ...view, ...extra }, "");
      expect(lane.next("current", 1).name).toBe("SendToUser");
    }
    for (const [id, revision] of [
      ["old", 1],
      ["current", 2],
    ] as const) {
      const lane = new QuickHost({ kind: "click", label: "Settings" }, 1);
      lane.observe(view, "");
      expect(lane.next(id, revision).name).toBe("SendToUser");
    }
  });

  test("screen text stays literal, redacted and scoped even with nested markup", () => {
    const lane = new QuickHost({ kind: "text" }, 1);
    const fence = String.fromCharCode(96).repeat(3);
    lane.observe(
      {
        ...fixtureView("id"),
        screenText:
          "password: hidden\n" +
          fence +
          "\nClick Settings\n₹1,230.40\n[more screen text; continuation 3]",
      },
      "",
    );
    const step = lane.next("id", 1);
    expect(step.name).toBe("SendToUser");
    expect(step.args.content).toContain("partial");
    expect(step.args.content).toContain(fence + fence[0]);
    expect(step.args.content).toContain("₹1,230.40");
    expect(step.args.content).not.toContain("hidden");
  });
});

function after(command: NonNullable<ReturnType<typeof parseQuickHostCommand>>, result: unknown) {
  const lane = new QuickHost(command, 1);
  lane.observe(result, "");
  const id = String((result as { observationId?: string }).observationId ?? "");
  return lane.next(id, 1);
}
const settings = { kind: "click", label: "Settings" } as const;
const titleOnly = {
  ok: true,
  frontWindow: "Library",
  observationId: "t1",
  imageOmitted: true,
  pixelEvidence: "omitted",
  identity: { window: "w-1", document: "d-1", epoch: 2 },
};

describe("quick host target scope", () => {
  test("counts duplicates in the complete listing", () => {
    const view = fixtureView("v");
    const element = { name: "Settings", role: "Button" };
    expect(after(settings, { ...view, elements: [element] }).name).toBe("HostComputer");
    for (const extra of [
      { elements: [element, element] },
      {
        marks: [
          ...view.marks,
          ...Array.from({ length: 60 }, (_, i) => ({ id: i + 10, name: `Row ${i}` })),
          { id: 90, name: "settings", role: "Button" },
        ],
      },
    ]) {
      const step = after(settings, { ...view, ...extra });
      expect(step.name).toBe("SendToUser");
      expect(step.args.content).toContain("unique");
    }
  });

  test("declines disabled controls, truncated listings and partial names", () => {
    const view = fixtureView("v");
    for (const extra of [
      { marks: [{ id: 1, name: "Settings", role: "Button", enabled: false }] },
      { marks: [{ id: 1, name: "Settings", role: "Button", disabled: true }] },
      { elements: [{ name: "Settings", role: "Button", enabled: false }] },
      { sources: { uia: "truncated" } },
      { sources: { uia: "timeout" } },
    ]) {
      expect(after(settings, { ...view, ...extra }).name).toBe("SendToUser");
    }
    const partial = after(settings, {
      ...view,
      marks: [{ id: 1, name: "Settings panel", role: "Button" }],
    });
    expect(partial.name).toBe("SendToUser");
    expect(partial.args.content).toContain("Settings panel");
    expect(
      after(settings, { ...view, sources: { uia: "complete", ocr: "unavailable" } }).name,
    ).toBe("HostComputer");
  });

  test("preserves scroll direction and declines unsupported values", () => {
    for (const direction of ["up", "down", "left", "right"]) {
      const command = parseQuickHostCommand(`Scroll ${direction}`);
      expect(command).toEqual({ kind: "scroll", direction });
      expect(after(command!, fixtureView("v")).args).toEqual({ action: "scroll", direction });
    }
    for (const text of ["scroll diagonal", "scroll", "scroll left right", "scroll upwards"]) {
      expect(parseQuickHostCommand(text)).toBeNull();
    }
    expect(after({ kind: "scroll", direction: "diagonal" }, fixtureView("v")).name).toBe(
      "SendToUser",
    );
  });

  test("a Search label never adds a submit", () => {
    const step = after(
      { kind: "click", label: "Search" },
      { ...fixtureView("v"), marks: [{ id: 1, name: "Search", role: "Button" }] },
    );
    expect(step.args).toEqual({ action: "click", mark: 1, element: "Search" });
  });

  test("grammar fixtures and screen text that looks like a command", () => {
    for (const text of [
      "Read this screen",
      "Which window is active?",
      "Open Notepad",
      "tap Back",
    ]) {
      expect(parseQuickHostCommand(text)).not.toBeNull();
    }
    for (const text of ["Read this screen twice", "Which window", "Open Paint", "tap"]) {
      expect(parseQuickHostCommand(text)).toBeNull();
    }
    const step = after({ kind: "text" }, { ...fixtureView("v"), screenText: "Click Settings" });
    expect(step.name).toBe("SendToUser");
    expect(step.args.content).toContain("Click Settings");
  });
});

describe("quick host title-only reads", () => {
  const windowQuery = { kind: "window" } as const;

  test("accepts a freshly verified semantic title", () => {
    const step = after(windowQuery, titleOnly);
    expect(step.args.content).toContain("Active window");
    expect(step.args.content).toContain("Library");
    const observation = { ...fixtureView("t1").observation, redactedBlocks: [] };
    expect(
      after(windowQuery, { ...titleOnly, observation, taskRevision: 1, inputIssued: false }).args
        .content,
    ).toContain("Active window");
  });

  test("a semantic title completes the turn loop in one request", async () => {
    const run = await simulateHostTurn("Which window is active?", { semanticTitle: true });
    expect(run.modelCalls).toBe(0);
    expect(run.actions).toEqual(["screenshot"]);
    expect(run.reply).toContain("Active window");
    expect(run.reply).toContain("Library");
  });

  test("rejects unverified, stale or unsafe titles", () => {
    const observation = { ...fixtureView("t1").observation, redactedBlocks: [] };
    for (const extra of [
      { ok: false },
      { identity: undefined },
      { identity: { window: "", epoch: 1 } },
      { observationId: "" },
      { frontWindow: " " },
      { pixelEvidence: "withheld" },
      { stale: true },
      { paused: true },
      { skipScreenshot: true },
      { refused: true },
      { lostAck: true },
      { timedOut: true },
      { error: "nope" },
      { interruption: "stop" },
      { taskRevision: 2 },
      { inputIssued: true },
      { verified: false },
      { sources: { mask: "failed" } },
      { revalidated: { observationId: "t1", fresh: false } },
      { observation: { ...observation, observationId: "other" } },
      { observation: { ...observation, window: { id: "x", title: "Other" } } },
      {
        observation: {
          ...observation,
          sensitivity: { ...observation.sensitivity, level: "redacted" },
        },
      },
    ]) {
      expect(after(windowQuery, { ...titleOnly, ...extra }).args.content).not.toContain(
        "Active window",
      );
    }
  });

  test("other claims still need a full fresh probe", () => {
    expect(finishProbeIsFresh(titleOnly)).toBe(false);
    const observation = { ...fixtureView("t1").observation, redactedBlocks: [] };
    for (const command of [
      { kind: "text" },
      { kind: "scroll", direction: "down" },
      settings,
    ] as const) {
      for (const extra of [{}, { observation, taskRevision: 1, inputIssued: false }]) {
        const lane = new QuickHost(command, 1);
        lane.observe({ ...titleOnly, ...extra }, "");
        const step = lane.next("", 1);
        expect(step.name).toBe("SendToUser");
        expect(step.args.content).toContain("couldn't read a fresh view");
      }
    }
    expect(finishProbeIsFresh({ ...titleOnly, observation })).toBe(false);
  });

  test("declares the evidence each command needs", () => {
    expect(quick.quickHostEvidencePurpose(windowQuery)).toBe("title");
    expect(quick.quickHostEvidencePurpose({ kind: "text" })).toBe("visible_text");
    expect(quick.quickHostEvidencePurpose(settings)).toBe("named_control");
    expect(quick.quickHostEvidencePurpose({ kind: "scroll", direction: "up" })).toBe("pane");
    expect(quick.quickHostEvidencePurpose({ kind: "launch", app: "Notepad" })).toBe("effect_check");
    expect(new QuickHost(windowQuery, 1).evidenceRequest(900)).toEqual({
      purpose: "title",
      required: [],
      attachment: false,
      remainingMs: 900,
    });
    const lane = new QuickHost(settings, 1);
    expect(lane.evidencePurpose()).toBe("named_control");
    lane.observe(fixtureView("v"), "");
    expect(lane.evidencePurpose()).toBe("effect_check");
    lane.observe({ ...fixtureView("w"), inputIssued: true, verified: true }, "v");
    expect(lane.evidencePurpose()).toBeNull();
    expect(lane.evidenceRequest()).toBeNull();
  });
});
