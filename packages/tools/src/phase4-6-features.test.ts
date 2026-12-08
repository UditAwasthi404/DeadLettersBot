import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  preferredPattern,
  desktopMarkBoxes,
  placeDesktopMarks,
  pickAppAdapter,
} from "./uia-patterns.ts";
import { createTimeline, appendFrame, writeTimeline, ffmpegConcatList, scrubHint } from "./run-replay.ts";
import { mixtureOfGrounding, localOcrPlan, ocrEnabled } from "./mixture-grounding.ts";
import {
  TeachRecorder,
  lookaheadCritic,
  runScriptSandbox,
  bonBudget,
  pickBestOfN,
} from "./teach-repeat.ts";
import {
  petMoodFor,
  waitlistCopy,
  LocalScheduler,
  byokMode,
  videoWatermarkMeta,
  exportRecipe,
  importRecipe,
  pipDesktopStub,
  rustUiaStub,
} from "./product-surface.ts";
import {
  publishWebVoyagerPatch,
  WINDOWS_MINI_TASKS,
  writeWindowsMiniManifest,
  MIND2WEB_SAMPLE,
  webJudgePrompt,
  A5_GAPS,
  evalReadmeBlock,
} from "./eval-suites.ts";

describe("Phase 4 UIA + replay", () => {
  test("H1 patterns, H4 marks, H2 adapters", () => {
    expect(preferredPattern("ControlType.Button")).toBe("Invoke");
    expect(preferredPattern("ControlType.Edit")).toBe("Value");
    const nodes = [
      { name: "OK", controlType: "ControlType.Button", automationId: "ok", x: 10, y: 10, width: 40, height: 20 },
      { name: "Name", controlType: "ControlType.Edit", automationId: "n", x: 10, y: 40, width: 100, height: 24 },
    ];
    const marks = desktopMarkBoxes(nodes);
    expect(marks[0]?.ref).toBe("@d1");
    expect(placeDesktopMarks(nodes).length).toBe(2);
    expect(pickAppAdapter("Excel").kind).toBe("excel");
    expect(pickAppAdapter("Painter").kind).toBe("gui");
  });

  test("G3 timeline + ffmpeg list", () => {
    const dir = join(tmpdir(), `kitty-tl-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    try {
      const tl = createTimeline("run1");
      appendFrame(tl, { action: "click", validator: "DONE" });
      appendFrame(tl, { action: "type" });
      const path = writeTimeline(tl, dir);
      expect(path).toContain("run1");
      expect(scrubHint(tl, 0)).toContain("DONE");
      expect(ffmpegConcatList(tl)).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Phase 5 MoG + teach + evals", () => {
  test("A3 MoG router and A6 OCR plan", () => {
    expect(mixtureOfGrounding({ query: "OK", hasA11yRef: true, a11yPoor: false }).channel).toBe(
      "a11y",
    );
    expect(
      mixtureOfGrounding({ query: "OK", hasA11yRef: false, a11yPoor: true, ocrEnabled: true }).channel,
    ).toBe("ocr");
    expect(
      mixtureOfGrounding({ query: "OK", hasA11yRef: false, a11yPoor: true }).channel,
    ).toBe("human");
    expect(localOcrPlan("win32").engine === "none" || !ocrEnabled()).toBe(true);
    expect(A5_GAPS.length).toBeGreaterThan(0);
  });

  test("D3 teach-repeat, B3 lookahead, B5 sandbox, B4 BoN", () => {
    const rec = new TeachRecorder();
    rec.start("ex.com", "Fill Name on contact");
    rec.record({ action: "set_field", label: "Name", value: "Ada" });
    rec.record({ action: "click", label: "Submit" });
    const recipe = rec.toRecipe();
    expect(recipe?.domain).toBe("ex.com");
    expect(recipe?.steps.length).toBe(2);

    const ranked = lookaheadCritic(
      [
        { action: "click", detail: "Submit" },
        { action: "click", detail: "Cancel" },
        { action: "type", detail: "Name" },
      ],
      { subgoal: "Type Name", outline: "textbox Name button Submit" },
    );
    expect(ranked).toHaveLength(3);
    expect(ranked[0]!.score).toBeGreaterThanOrEqual(ranked[2]!.score);

    const ok = runScriptSandbox(`const result = input.csv.split("\\n").length;`, {
      csv: "a\nb\n",
    });
    expect(ok.ok).toBe(true);
    expect(runScriptSandbox(`require("fs")`, {}).ok).toBe(false);

    const bon = bonBudget({ AGENTOS_BON: "1", AGENTOS_BON_N: "3" } as NodeJS.ProcessEnv);
    expect(bon.enabled).toBe(true);
    expect(pickBestOfN([{ score: 0.2 }, { score: 0.9 }])?.score).toBe(0.9);
  });

  test("I1–I3 eval manifests", () => {
    const dir = join(tmpdir(), `kitty-eval-${Date.now()}`);
    process.env.AGENTOS_TELEMETRY_DIR = dir;
    try {
      mkdirSync(dir, { recursive: true });
      expect(publishWebVoyagerPatch(dir)).toContain("webvoyager-full.patch.json");
      expect(WINDOWS_MINI_TASKS).toHaveLength(30);
      expect(writeWindowsMiniManifest(dir)).toContain("windows-mini-suite.json");
      expect(MIND2WEB_SAMPLE.length).toBeGreaterThan(0);
      expect(webJudgePrompt(MIND2WEB_SAMPLE[0]!, "x", "https://a")).toContain("WebJudge");
      expect(evalReadmeBlock({ webVoyagerPassAt1: "dry subset" })).toContain("WebVoyager");
    } finally {
      delete process.env.AGENTOS_TELEMETRY_DIR;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Phase 6 product", () => {
  test("J1–J6 and parked H3/H5", () => {
    expect(petMoodFor("stuck")).toBe("stuck");
    expect(petMoodFor("awaiting_approval")).toBe("approval");
    expect(waitlistCopy("pro")).toMatch(/waitlist/i);
    const sched = new LocalScheduler();
    sched.upsert({ id: "1", cron: "hourly", task: "brief", enabled: true });
    expect(sched.due(new Date(), {}).length).toBe(1);
    expect(byokMode({ local: true }).mode).toBe("local");
    expect(videoWatermarkMeta("abc123").watermark).toBe("nimbus-kitty");
    const json = exportRecipe({
      id: "r1",
      domain: "ex.com",
      sentence: "Fill form",
      steps: [],
    });
    expect(importRecipe(json)?.domain).toBe("ex.com");
    expect(pipDesktopStub().status).toBe("parked");
    expect(rustUiaStub().issue).toBe("H5-rust-uia");
  });
});
