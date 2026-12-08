import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createRunTelemetry,
  recordStep,
  recordHandoff,
  finishRun,
  writeRunTelemetry,
  readRunTelemetry,
  baselineTable,
  digestA11y,
  loopKey,
} from "./run-telemetry.ts";
import {
  placeMarksNonOverlapping,
  badgesNonOverlapping,
  colorForRole,
} from "./mark-placement.ts";
import { noteLoop, emptyLoop, loopForceHint } from "./loop-detect.ts";
import { noteStuck } from "./computer-use.ts";
import {
  webVoyagerSubset,
  WEBVOYAGER_SUBSET_TASKS,
  buildSubsetPatch,
  runSubsetBaselineDry,
  writeSubsetPatch,
  SUBSET_SITES,
} from "./webvoyager-subset.ts";

describe("I4 run telemetry", () => {
  test("records steps, handoffs, and writes JSON", () => {
    const dir = join(tmpdir(), `kitty-telem-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    try {
      const run = createRunTelemetry("t1", { task: "demo", site: "Example" });
      recordStep(run, {
        action: "click",
        ok: true,
        grounding: "a11y",
        validator: "DONE",
        tokensIn: 10,
        tokensOut: 5,
        costUsd: 0.001,
        ms: 40,
      });
      recordHandoff(run, "auth wall");
      finishRun(run, true);
      const path = writeRunTelemetry(run, dir);
      const loaded = readRunTelemetry(path);
      expect(loaded.totals.steps).toBe(1);
      expect(loaded.totals.handoffs).toBe(1);
      expect(loaded.totals.validatorDone).toBe(1);
      expect(loaded.pass).toBe(true);
      expect(baselineTable([loaded])).toContain("t1");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("digest and loop key are stable", () => {
    expect(digestA11y("a  b")).toBe(digestA11y("a b"));
    expect(loopKey("https://a", "d1", "click|@e1")).toHaveLength(24);
  });
});

describe("C5 loop / noteStuck harden", () => {
  test("noteLoop forces replan at 3 and handoff at 5", () => {
    let state = emptyLoop();
    const input = { url: "https://ex.com", a11yOutline: "button Submit", actionSig: "click|@e1" };
    for (let i = 0; i < 3; i++) {
      const v = noteLoop(state, input);
      state = v.state;
    }
    expect(state.repeats).toBe(2);
    const third = noteLoop(state, input);
    expect(third.force).toBe("replan");
    expect(loopForceHint("replan")).toMatch(/Replan/);
    state = third.state;
    noteLoop(state, input);
    state = noteLoop(state, input).state;
    const fifth = noteLoop(state, input);
    // repeats: after 3rd force replan (repeats=3), continue to 5
    expect(fifth.state.repeats).toBeGreaterThanOrEqual(3);
    let s = emptyLoop();
    let force = "none" as string;
    for (let i = 0; i < 6; i++) {
      const v = noteLoop(s, input);
      s = v.state;
      force = v.force;
    }
    expect(force).toBe("handoff");
  });

  test("noteStuck sets forceReplan at repeats>=3", () => {
    let state = { signature: "", fingerprint: "", repeats: 0 };
    for (let i = 0; i < 3; i++) {
      const r = noteStuck(state, "click|@e1", "fp");
      state = r.state;
    }
    const fourth = noteStuck(state, "click|@e1", "fp");
    // after 3 increments from 0: repeats become 1,2,3 on 1st/2nd/3rd same; 4th call has repeats=3 already then +1=4
    expect(fourth.forceReplan || noteStuck(state, "click|@e1", "fp").forceReplan).toBe(true);
    let s = { signature: "", fingerprint: "", repeats: 0 };
    let forceReplan = false;
    let forceHandoff = false;
    for (let i = 0; i < 6; i++) {
      const r = noteStuck(s, "click|x", "f");
      s = r.state;
      forceReplan = r.forceReplan;
      forceHandoff = r.forceHandoff;
    }
    expect(forceReplan).toBe(true);
    expect(forceHandoff).toBe(true);
  });
});

describe("A4 mark placement", () => {
  test("places non-overlapping badges and colors by role", () => {
    expect(colorForRole("link")).toBe("#007aff");
    expect(colorForRole("textbox")).toBe("#34c759");
    const stacked = Array.from({ length: 8 }, (_, i) => ({
      ref: `@e${i + 1}`,
      x: 10,
      y: 10,
      width: 40,
      height: 20,
      role: i % 2 === 0 ? "button" : "link",
    }));
    const placed = placeMarksNonOverlapping(stacked, { width: 800, height: 600 });
    expect(placed.length).toBe(8);
    expect(badgesNonOverlapping(placed)).toBe(true);
    expect(placed[0]!.color).toBe("#ff3b30");
    expect(placed[1]!.color).toBe("#007aff");
  });
});

describe("I1 WebVoyager subset", () => {
  test("selects 5 sites × 2 tasks and writes dry baseline", () => {
    expect(SUBSET_SITES).toHaveLength(5);
    expect(WEBVOYAGER_SUBSET_TASKS.length).toBe(10);
    expect(webVoyagerSubset().map((t) => t.site)).toEqual([
      "Wikipedia",
      "Wikipedia",
      "arXiv",
      "arXiv",
      "GitHub",
      "GitHub",
      "BBC",
      "BBC",
      "MDN",
      "MDN",
    ]);
    const prev = process.env.AGENTOS_TELEMETRY_DIR;
    const dir = join(tmpdir(), `kitty-wv-${Date.now()}`);
    process.env.AGENTOS_TELEMETRY_DIR = dir;
    try {
      mkdirSync(dir, { recursive: true });
      writeSubsetPatch();
      const { rows, tablePath, patchPath } = runSubsetBaselineDry();
      expect(rows).toHaveLength(10);
      expect(rows.every((r) => typeof r.pass === "boolean")).toBe(true);
      expect(tablePath).toContain("baseline.md");
      expect(patchPath).toContain("webvoyager-subset.patch.json");
      expect(buildSubsetPatch()).toHaveLength(10);
    } finally {
      if (prev === undefined) delete process.env.AGENTOS_TELEMETRY_DIR;
      else process.env.AGENTOS_TELEMETRY_DIR = prev;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
