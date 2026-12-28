import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ActionCache, digestScopedOutline } from "./action-cache.ts";
import { RecipeBook } from "./agent-harness.ts";
import { compactOlderComputerResults } from "./computer-use.ts";
import { GUI_EVAL_TASKS, liveGuiEvalEnabled, scoreGuiFinal, scoreGuiSubgoals } from "./gui-eval.ts";
import { cacheReplayAllowed, loadHarnessSnapshot, saveHarnessSnapshot } from "./harness-store.ts";
import {
  type HostActuator,
  type HostDisplay,
  type HostExecState,
  diffHostControls,
  executeHostRequest,
  formatHostA11yDiff,
  frameSample,
  hostBatchStopReason,
} from "./host-computer.ts";
import { emptyOscillation, noteOscillation } from "./loop-detect.ts";
import { WorkflowMemory, induceRecipe } from "./workflow-memory.ts";

const primary: HostDisplay = {
  id: "primary",
  index: 0,
  primary: true,
  dipX: 0,
  dipY: 0,
  dipWidth: 1280,
  dipHeight: 720,
  scaleFactor: 1,
  physicalX: 0,
  physicalY: 0,
};

function readyState(patch: Partial<HostExecState> = {}): HostExecState {
  return {
    optedIn: true,
    master: true,
    phase: "controlling",
    mouseSpeed: "instant",
    pointerSpace: "dip",
    confirmCategories: [],
    approved: false,
    displays: [primary],
    frame: {
      displayId: "primary",
      displayIndex: 0,
      imageWidth: 1280,
      imageHeight: 720,
      dipX: 0,
      dipY: 0,
      dipWidth: 1280,
      dipHeight: 720,
      scaleFactor: 1,
      physicalX: 0,
      physicalY: 0,
    },
    hash: "abc",
    halted: () => false,
    pollUser: () => null,
    ...patch,
  };
}

function fakeActuator(patch: Partial<HostActuator> = {}): HostActuator {
  return {
    capture: async (display) => ({
      jpegBase64: "ZmFrZQ==",
      width: display.dipWidth,
      height: display.dipHeight,
      hash: "hash-next",
      generation: 2,
      rawElements: [
        {
          name: "Stop Recording",
          role: "Button",
          scope: "window",
          x: 10,
          y: 10,
          w: 80,
          h: 20,
          enabled: true,
        },
      ],
    }),
    pointer: async () => ({ x: 0, y: 0, dipX: 0, dipY: 0 }),
    move: async () => undefined,
    button: async () => undefined,
    drag: async () => undefined,
    scroll: async () => undefined,
    typeText: async () => undefined,
    key: async () => undefined,
    windows: async () => [],
    frontWindow: async () => "OBS Studio",
    focusWindow: async () => undefined,
    launchApp: async () => undefined,
    runCommand: async () => ({ exitCode: 0, output: "", timedOut: false }),
    elements: async () => [
      {
        name: "Start Recording",
        role: "Button",
        scope: "window",
        x: 10,
        y: 10,
        w: 80,
        h: 20,
        enabled: true,
      },
    ],
    ...patch,
  };
}

describe("HostComputer compaction and mark dedupe", () => {
  test("compacts older HostComputer results and drops Marks legends", () => {
    const messages = [
      {
        role: "tool",
        name: "HostComputer",
        content: JSON.stringify({
          summary: 'Clicked "Start". Marks: 1 Start; 2 Stop.',
          marks: [{ id: 1, name: "Start" }],
          elements: [{ name: "Start" }],
          verified: true,
          frontWindow: "OBS Studio",
        }),
      },
      {
        role: "tool",
        name: "HostComputer",
        content: JSON.stringify({
          summary: "Latest",
          marks: [{ id: 2, name: "Stop" }],
          verified: false,
          frontWindow: "OBS Studio",
        }),
      },
    ];
    compactOlderComputerResults(messages);
    expect(messages[0]?.content).toContain("marksOmitted");
    expect(messages[0]?.content).not.toContain("Marks:");
    expect(messages[0]?.content).toContain("verified");
    expect(messages[0]?.content).toContain("OBS Studio");
    expect(messages[1]?.content).toContain("Stop");
  });

  test("newest host screenshot lists marks once without a Marks legend", async () => {
    const result = await executeHostRequest(
      { action: "screenshot" },
      readyState({
        marks: { list: [{ id: 1, name: "Start Recording", source: "uia", x: 10, y: 10 }] },
      }),
      fakeActuator({
        capture: async (display) => ({
          jpegBase64: "ZmFrZQ==",
          width: display.dipWidth,
          height: display.dipHeight,
          hash: "shot",
          generation: 1,
          marks: [{ id: 1, name: "Start Recording", source: "uia", x: 10, y: 10 }],
        }),
      }),
    );
    expect(result.summary).not.toContain("Marks:");
    expect(result.marks).toEqual([{ id: 1, name: "Start Recording" }]);
  });
});

describe("oscillation detection", () => {
  test("A-B-A-B cycles force a replan", () => {
    const state = emptyOscillation();
    const samples = [
      { fingerprint: "A", action: "click-start" },
      { fingerprint: "B", action: "click-stop" },
      { fingerprint: "A", action: "click-start" },
      { fingerprint: "B", action: "click-stop" },
    ];
    const first = samples[0];
    if (!first) throw new Error("missing sample");
    let verdict = noteOscillation(state, first);
    for (const sample of samples.slice(1)) {
      verdict = noteOscillation(verdict.state, sample);
    }
    expect(verdict.oscillating).toBe(true);
    expect(verdict.force).toBe("replan");
  });

  test("returning to a prior screen counts as no net progress", () => {
    let state = emptyOscillation();
    state = noteOscillation(state, { fingerprint: "home", action: "open" }).state;
    state = noteOscillation(state, { fingerprint: "dialog", action: "click" }).state;
    const verdict = noteOscillation(state, { fingerprint: "home", action: "back" });
    expect(verdict.noProgress).toBe(true);
    expect(verdict.force).toBe("replan");
  });

  test("staying on the screen just reached is not a return", () => {
    let state = emptyOscillation();
    state = noteOscillation(state, { fingerprint: "home", action: "run" }).state;
    state = noteOscillation(state, { fingerprint: "wiki", action: "screenshot" }).state;
    const verdict = noteOscillation(state, { fingerprint: "wiki", action: "click" });
    expect(verdict.noProgress).toBe(false);
    expect(verdict.force).toBe("none");
  });

  test("fingerprints of different kinds are not compared", () => {
    let state = emptyOscillation();
    state = noteOscillation(state, { fingerprint: "Edge", action: "run", kind: "frontWindow" }).state;
    state = noteOscillation(state, { fingerprint: "ab12", action: "screenshot", kind: "hash" }).state;
    const verdict = noteOscillation(state, {
      fingerprint: "Edge",
      action: "click",
      kind: "frontWindow",
    });
    expect(verdict.force).toBe("none");
  });
});

describe("ActionCache WorkflowMemory RecipeBook persistence", () => {
  test("round-trips per account and domain and replays only on matching digest", () => {
    const root = mkdtempSync(join(tmpdir(), "harness-"));
    const recipes = new RecipeBook();
    recipes.remember({
      domain: "ex.com",
      intent: "Fill Name on this page.",
      healed: 0,
      steps: [{ action: "set_field", label: "Name", value: "Ada" }],
    });
    const cache = new ActionCache();
    const digest = digestScopedOutline("textbox Name");
    const entry = cache.put({
      instruction: "Fill Name on this page.",
      urlHost: "ex.com",
      urlPath: "/form",
      a11yDigest: digest,
      steps: [{ action: "type", query: "Name", text: "Ada" }],
      healed: 0,
    });
    const memory = new WorkflowMemory();
    memory.rememberInduced(
      induceRecipe({
        domain: "ex.com",
        goal: "Fill Name on this page.",
        steps: [{ action: "set_field", label: "Name", value: "Ada" }],
        labels: ["Name"],
      }),
    );
    saveHarnessSnapshot(
      {
        accountId: "acct-1",
        domain: "ex.com",
        recipes: recipes.entries(),
        cache: cache.entries(),
        induced: memory.inducedEntries(),
        cards: memory.siteCards(),
        updatedAt: new Date().toISOString(),
      },
      root,
    );
    const loaded = loadHarnessSnapshot("acct-1", "ex.com", root);
    expect(loaded.recipes[0]?.intent).toContain("Fill Name");
    expect(loaded.cache[0]?.key).toBe(entry.key);
    expect(loaded.induced).toHaveLength(1);
    expect(cacheReplayAllowed(entry, "https://ex.com/form", digest)).toBe(true);
    expect(cacheReplayAllowed(entry, "https://ex.com/other", digest)).toBe(false);
    expect(cacheReplayAllowed(entry, "https://ex.com/form", "ffff")).toBe(false);
  });
});

describe("host diffs, stale marks, batch stop, perceptual hash", () => {
  test("renames Start Recording to Stop Recording", () => {
    const diff = diffHostControls(
      [
        {
          name: "Start Recording",
          role: "Button",
          scope: "window",
          x: 10,
          y: 10,
          w: 8,
          h: 8,
          enabled: true,
        },
      ],
      [
        {
          name: "Stop Recording",
          role: "Button",
          scope: "window",
          x: 12,
          y: 11,
          w: 8,
          h: 8,
          enabled: true,
        },
      ],
    );
    expect(diff.renamed).toEqual(["Start Recording -> Stop Recording"]);
    expect(formatHostA11yDiff(diff)).toContain("Start Recording -> Stop Recording");
  });

  test("rejects a mark from a stale capture generation", async () => {
    const result = await executeHostRequest(
      { action: "click", mark: 1, element: "Start Recording" },
      readyState({
        captureGeneration: 4,
        marks: {
          generation: 2,
          list: [{ id: 1, name: "Start Recording", source: "uia", x: 40, y: 40 }],
        },
      }),
      fakeActuator(),
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain("fresh screenshot");
  });

  test("aborts remaining host batch steps when the screen does not change", async () => {
    let captures = 0;
    const result = await executeHostRequest(
      {
        actions: [
          { action: "click", x: 40, y: 40 },
          { action: "type", text: "hello" },
          { action: "key", key: "enter" },
        ],
      },
      readyState({
        hash: "same",
        marks: { list: [], generation: 1 },
        captureGeneration: 1,
      }),
      fakeActuator({
        capture: async (display) => {
          captures += 1;
          return {
            jpegBase64: "ZmFrZQ==",
            width: display.dipWidth,
            height: display.dipHeight,
            hash: "same",
            generation: 1 + captures,
          };
        },
        frontWindow: async () => "OBS Studio",
        elements: async () => [
          {
            name: "Start Recording",
            role: "Button",
            scope: "window",
            x: 10,
            y: 10,
            w: 80,
            h: 20,
            enabled: true,
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.completed).toHaveLength(1);
    expect(result.batchStopped?.step).toBe(0);
    expect(result.batchStopped?.reason).toContain("unchanged");
  });

  test("stops a host batch when a toggle does not flip", () => {
    expect(
      hostBatchStopReason(
        { action: "click" },
        {
          ok: true,
          verified: false,
          summary: 'The control still reads "Start Recording" — the toggle did NOT change state.',
        },
      ),
    ).toBe("toggle did not flip");
    expect(
      hostBatchStopReason({ action: "click" }, { ok: true, verified: false, unchanged: true }),
    ).toBe("screen unchanged with no window or control change");
  });

  test("perceptual hash is stable for the same bitmap and changes with pixels", () => {
    const a = new Uint8Array(8 * 8 * 4).fill(10);
    const b = new Uint8Array(8 * 8 * 4).fill(10);
    const c = new Uint8Array(8 * 8 * 4).fill(200);
    const size = { width: 8, height: 8, channels: 4 };
    expect(frameSample(a, size)).toBe(frameSample(b, size));
    expect(frameSample(a, size)).not.toBe(frameSample(c, size));
  });
});

describe("live GUI eval scaffolding", () => {
  test("stays off unless the env flag is set and scores subgoals", () => {
    expect(liveGuiEvalEnabled({}, [])).toBe(false);
    expect(liveGuiEvalEnabled({ AGENTOS_LIVE_GUI_EVAL: "1" }, [])).toBe(true);
    const task = GUI_EVAL_TASKS[0];
    if (!task) throw new Error("missing GUI eval task");
    const scored = scoreGuiSubgoals(task, "Opened example.com and saw Example Domain");
    expect(scored.score).toBe(1);
    expect(scoreGuiFinal(task, "Example Domain")).toBe(true);
  });
});
