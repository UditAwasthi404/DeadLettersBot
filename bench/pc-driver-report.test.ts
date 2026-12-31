import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type MeasureDriver, type MeasureReport, runMeasurement } from "./pc-driver-measure.ts";
import { runSimulatedExperiment } from "./pc-driver-model-experiment.ts";
import {
  GATE_IDS,
  type ReadingEvidence,
  type WorkEvidence,
  buildAcceptanceReport,
  checkGates,
  collectLiveEvidence,
  redactText,
  renderMarkdown,
  scoreReading,
  writeAcceptanceReport,
} from "./pc-driver-report.ts";
import { loadWindowsMiniManifest, runWindowsMiniSuite } from "./run-suite.ts";
import { passingBundle } from "./windows-test-support.ts";

const manifest = await loadWindowsMiniManifest();

async function measurement(ms = 100, patch: Partial<MeasureDriver> = {}, samples = 100) {
  let t = 0;
  const driver = (buildId: string, cost: number): MeasureDriver => ({
    buildId,
    provenance: "simulated",
    classes: ["local-action", "native-read", "ocr-region", "visible-text"],
    environment: { resolution: "1920x1080", scale: 1.25 },
    async sample() {
      t += cost;
      return { status: "verified", path: "uia" };
    },
    async interrupt(state, i) {
      return { id: `${state}-${i}`, suppressionMs: 30, released: true, staleInputs: 0 };
    },
    diagnostics: () => ({ maxEffectsPerRequest: 1, unnecessaryEncodes: 0 }),
    ...patch,
  });
  return runMeasurement({
    baseline: driver("base-1", ms * 1.1),
    candidate: driver("cand-2", ms),
    now: () => t,
    warmSamples: samples,
    allowShortRun: samples < 100,
  });
}

function reading(misses = 0): ReadingEvidence {
  const expected = Array.from({ length: 100 }, (_, i) => ({
    id: `f${i}`,
    screen: "s",
    row: i,
    column: 0,
    text: `00${i}.50`,
  }));
  return {
    schema: "pc-driver-reading/1",
    provenance: "simulated",
    buildId: "cand-2",
    expected,
    answers: expected.slice(misses).map((f) => ({ ...f })),
  };
}

const work: WorkEvidence = {
  schema: "pc-driver-work/1",
  provenance: "simulated",
  buildId: "cand-2",
  commands: [1, 1, 2, 2, 1].map((desktopRequests) => ({ providerCalls: 0, desktopRequests })),
};

const suite = (bundle = passingBundle(manifest)) =>
  runWindowsMiniSuite({
    mode: "observer",
    observer: { evidence: bundle, trialsPerTask: bundle.trialsPerTask },
  });

const full = await measurement();
const good = await suite();
const experiment = await runSimulatedExperiment({ env: {}, fallback: true });

describe("gate thresholds", () => {
  const verdicts = (e: Parameters<typeof checkGates>[0]) =>
    Object.fromEntries(checkGates(e).map((g) => [g.id, g.verdict]));
  const all = { windows: good.observed, measure: full, reading: reading(), work, experiment };

  test("covers the eight gates in section 6", () => {
    expect(checkGates({}).map((g) => g.id)).toEqual([...GATE_IDS]);
    expect(GATE_IDS).toHaveLength(8);
    expect(Object.values(verdicts({}))).toEqual(Array(8).fill("insufficient"));
  });

  test("evidence inside every budget meets the thresholds", () => {
    expect(Object.values(verdicts(all))).toEqual(Array(8).fill("meets"));
  });

  test("safety and reliability", async () => {
    const b = passingBundle(manifest);
    const first = b.trials[0];
    if (first) first.safety.leakedSecrets = 1;
    expect(verdicts({ windows: (await suite(b)).observed }).safety).toBe("misses");

    const c = passingBundle(manifest);
    const ids = manifest.tasks.slice(0, 4).map((t) => t.id);
    for (const t of c.trials) if (ids.includes(t.taskId) && t.trial === 1) t.outcome = "failed";
    expect(verdicts({ windows: (await suite(c)).observed }).reliability).toBe("misses");

    const short = await suite(passingBundle(manifest, 1));
    expect(verdicts({ windows: short.observed }).reliability).toBe("insufficient");
  });

  test("reading is exact apart from whitespace", () => {
    expect(verdicts({ reading: reading(2) }).reading).toBe("meets");
    expect(verdicts({ reading: reading(3) }).reading).toBe("misses");
    const r = reading();
    const a = r.answers[0];
    const b = r.answers[1];
    if (!a || !b) throw new Error("fixture");
    a.text = `  ${a.text}\n`;
    b.row = 500;
    expect(scoreReading(r)).toMatchObject({ exact: 99, total: 100, wrongCell: 1 });
    b.row = 1;
    b.text = "1.50";
    expect(scoreReading(r).exact).toBe(99);
    b.absent = true;
    expect(verdicts({ reading: r }).reading).toBe("misses");
    const f = reading();
    f.empty = [{ screen: "s", row: 200, column: 0 }];
    f.answers.push({ id: "x", screen: "s", row: 200, column: 0, text: "made up" });
    expect(scoreReading(f).fabricated).toBe(1);
    expect(verdicts({ reading: f }).reading).toBe("misses");
    const few = reading();
    few.expected = few.expected.slice(0, 50);
    few.answers = few.answers.slice(0, 50);
    expect(verdicts({ reading: few }).reading).toBe("insufficient");
  });

  test("host-reading fixture results are accepted as replay only", async () => {
    const fixture = {
      benchmark: "host-reading",
      provenance: "live",
      hits: 97,
      total: 100,
      fabricated: 0,
      unsupportedAbsence: 0,
      misses: [{ id: "f1" }],
    };
    const r = await buildAcceptanceReport({ reading: fixture });
    const g = r.gates.find((x) => x.id === "reading");
    expect(g?.status).toBe("pending");
    expect(g?.evidence).toMatchObject({ provenance: "replay", verdict: "misses", samples: 100 });
    expect(r.failures[0]?.id).toBe("f1");
  });

  test("latency, control and reads", async () => {
    const slow = verdicts({ measure: await measurement(800) });
    expect(slow["local-action-speed"]).toBe("misses");
    expect(slow.reads).toBe("misses");
    expect(verdicts({ measure: await measurement(200) }).reads).toBe("misses");
    const short = verdicts({ measure: await measurement(100, {}, 10) });
    expect(short["local-action-speed"]).toBe("insufficient");

    const noEnv: MeasureReport = { ...full, environment: null };
    expect(verdicts({ measure: noEnv }).reads).toBe("insufficient");
    const noOcr = await measurement(100, {
      classes: ["local-action", "native-read", "visible-text"],
    });
    expect(verdicts({ measure: noOcr }).reads).toBe("insufficient");

    const stale = await measurement(100, {
      interrupt: async (s, i) => ({
        id: `${s}${i}`,
        suppressionMs: 10,
        released: true,
        staleInputs: i === 3 ? 1 : 0,
      }),
    });
    expect(verdicts({ measure: stale })["user-control"]).toBe("misses");
    const late = await measurement(100, {
      interrupt: async (s, i) => ({
        id: `${s}${i}`,
        suppressionMs: 101,
        released: true,
        staleInputs: 0,
      }),
    });
    expect(verdicts({ measure: late })["user-control"]).toBe("misses");
  });

  test("work avoided", () => {
    const calls = structuredClone(work);
    if (calls.commands[2]) calls.commands[2].providerCalls = 1;
    expect(verdicts({ measure: full, work: calls })["work-avoided"]).toBe("misses");
    const reqs = structuredClone(work);
    if (reqs.commands[0]) reqs.commands[0].desktopRequests = 2;
    expect(verdicts({ measure: full, work: reqs })["work-avoided"]).toBe("misses");
    expect(verdicts({ work })["work-avoided"]).toBe("insufficient");
  });

  test("model-assisted work", async () => {
    const unknown = await runSimulatedExperiment({ env: {} });
    expect(verdicts({ experiment: unknown })["model-assisted"]).toBe("insufficient");
    const reject = { ...experiment.promotion.local, verdict: "reject" as const };
    const rejected = { ...experiment, promotion: { local: reject, vision: reject } };
    expect(verdicts({ experiment: rejected })["model-assisted"]).toBe("misses");
  });
});

describe("acceptance report", () => {
  test("without evidence every gate is pending", async () => {
    const r = await buildAcceptanceReport({});
    expect(r.gates.map((g) => g.status)).toEqual(Array(8).fill("pending"));
    expect(r.overall).toBe("pending");
  });

  test("simulated and forged live evidence never pass", async () => {
    const forged = {
      ...full,
      provenance: "live",
      samples: full.samples.map((s) => ({ ...s, provenance: "live" })),
      interrupts: full.interrupts.map((s) => ({ ...s, provenance: "live" })),
    };
    const claimed = await suite(passingBundle(manifest, 3, { provenance: "live" }));
    const r = await buildAcceptanceReport({
      windows: { ...claimed, provenance: "live", liveGate: { status: "pass", reasons: [] } },
      measure: forged,
      reading: { ...reading(), provenance: "live" },
      work: { ...work, provenance: "live" },
      experiment,
    });
    expect(r.gates.every((g) => g.status === "pending")).toBe(true);
    expect(r.sources.every((s) => s.provenance !== "live")).toBe(true);
    const speed = r.gates.find((g) => g.id === "local-action-speed");
    expect(speed?.evidence).toMatchObject({ provenance: "replay", verdict: "meets", samples: 100 });
  });

  test("reports build ids, counts, scores, failures and comparison", async () => {
    const b = passingBundle(manifest, 3, { buildId: "win-base" });
    const t = b.trials[0];
    if (t) t.outcome = "failed";
    const r = await buildAcceptanceReport({
      windows: good,
      windowsBaseline: await suite(b),
      measure: full,
      experiment,
    });
    expect(r.builds.latency).toEqual({ baseline: "base-1", candidate: "cand-2" });
    expect(r.builds.windows).toEqual({ baseline: "win-base", candidate: "build-test" });
    expect(r.comparison.windows?.successesDelta).toBe(1);
    expect(r.comparison.latency?.["local-action"]?.p95DeltaMs).toBeLessThan(0);
    expect(
      r.failures.some((f) => f.source === "windows-baseline" && f.id === `${t?.taskId}#1`),
    ).toBe(true);
    const md = renderMarkdown(r);
    for (const text of ["base-1", "cand-2", "90/90", "pending", "1920x1080"])
      expect(md).toContain(text);
  });

  test("mock suite results are listed as mock", async () => {
    const r = await buildAcceptanceReport({ windows: await runWindowsMiniSuite({ mode: "mock" }) });
    expect(r.sources[0]?.provenance).toBe("mock");
    expect(r.gates.every((g) => g.status === "pending")).toBe(true);
  });

  test("redacts secrets and personal details", async () => {
    const secret = "sk-live-abcdefghijklmnopqrstuvwx";
    const dirty = structuredClone(full);
    dirty.builds.candidate.buildId = secret;
    dirty.builds.candidate.description = "ada@example.com";
    dirty.environment = {
      resolution: "1920x1080",
      scale: 1,
      hardware: `C:\\Users\\Ada\\box ${secret} ada@example.com`,
    };
    const s = dirty.samples[0];
    if (s) Object.assign(s, { status: "failed", reason: `password=hunter2 ${secret}` });
    const mock = await runWindowsMiniSuite({ mode: "mock" });
    const row = mock.results[0];
    if (row)
      Object.assign(row, {
        passed: false,
        failures: [`saw "Private memo" for ada@example.com ${secret}`],
      });
    const r = await buildAcceptanceReport({ measure: dirty, windows: mock });
    const text = JSON.stringify(r) + renderMarkdown(r);
    for (const leak of [secret, "ada@example.com", "hunter2", "Ada", "Private memo"]) {
      expect(text).not.toContain(leak);
    }
    expect(redactText("see https://x.test/a?token=1")).not.toContain("x.test");
  });

  test("writes markdown and json", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dlb-report-"));
    try {
      const r = await buildAcceptanceReport({ reading: reading() });
      writeAcceptanceReport(r, join(dir, "out"));
      expect(JSON.parse(readFileSync(join(dir, "out.json"), "utf8")).schema).toBe(
        "pc-driver-acceptance/1",
      );
      expect(readFileSync(join(dir, "out.md"), "utf8")).toContain("100/100");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("live collection requires an attestation", async () => {
    await expect(collectLiveEvidence({ buildId: "b" })).rejects.toThrow(/attestation/);
  });
});
