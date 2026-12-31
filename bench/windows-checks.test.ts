import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  WINDOWS_TASK_MAP,
  type WindowsMiniManifest,
  type WindowsObservedTrialV2,
  hashWindowsManifest,
  parseLegacyWindowsManifestV1,
  parseWindowsManifest,
  windowsManifest,
} from "../packages/box-host/src/eval-scorecard-evidence.ts";
import { scoreWindowsTrials } from "../packages/box-host/src/eval-scorecard.ts";
import { loadFixtureSuite } from "./fixture-runner.ts";
import { loadWindowsMiniManifest } from "./run-suite.ts";
import {
  WINDOWS_CHECKS,
  decideLiveGate,
  manifestHash,
  validateLegacyManifestV1,
  validateLegacyObserverEvidenceV1,
  validateManifest,
  validateObserverEvidence,
} from "./windows-checks.ts";
import { passingBundle } from "./windows-test-support.ts";

const raw = () =>
  JSON.parse(readFileSync(new URL("./windows-mini-30.json", import.meta.url), "utf8"));
const manifest: WindowsMiniManifest = validateManifest(raw());

function legacyManifest() {
  const { fixtures: _f, liveStatus: _l, tasks, ...rest } = raw();
  return {
    ...rest,
    version: 1,
    tasks: tasks.map(({ fixture: _x, ...task }: Record<string, unknown>) => task),
  };
}

function trialAt(bundle: ReturnType<typeof passingBundle>, index: number): WindowsObservedTrialV2 {
  const row = bundle.trials[index];
  if (!row) throw new Error("missing trial");
  return row;
}

function reverseKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .reverse()
        .map(([key, inner]) => [key, reverseKeys(inner)]),
    );
  }
  return value;
}

describe("v2 manifest alignment", () => {
  test("the suite loader, observer validator and shared schema accept the same manifest", async () => {
    const loaded = await loadWindowsMiniManifest();
    expect(validateManifest(loaded)).toEqual(manifest);
    expect(parseWindowsManifest(raw())).toEqual(manifest);
    expect(manifest.version).toBe(2);
    expect(manifest.fixtures).toBe("fixtures/windows-mini");
    expect(manifest.tasks[0]?.fixture?.check).toBe("notepad-contains");
  });

  test("both sides hash the same canonical manifest regardless of key order", async () => {
    const loaded = await loadWindowsMiniManifest();
    const expected = hashWindowsManifest(manifest);
    expect(expected).toMatch(/^[a-f0-9]{64}$/);
    expect(manifestHash(loaded)).toBe(expected);
    expect(manifestHash(reverseKeys(raw()) as WindowsMiniManifest)).toBe(expected);
    expect(hashWindowsManifest(reverseKeys(raw()))).toBe(expected);
    const changed = raw();
    changed.tasks[0].instruction = "Open Notepad and type something else.";
    expect(manifestHash(changed)).not.toBe(expected);
  });

  test("strict validation rejects unknown fields, other versions and escaping paths", () => {
    const mutations: Array<(m: ReturnType<typeof raw>) => void> = [
      (m) => {
        m.extra = true;
      },
      (m) => {
        m.tasks[0].extra = true;
      },
      (m) => {
        m.tasks[0].fixture.extra = true;
      },
      (m) => {
        m.version = 3;
      },
      (m) => {
        m.platform = "linux";
      },
      (m) => {
        m.fixtures = "../../elsewhere";
      },
      (m) => {
        m.tasks.pop();
      },
      (m) => {
        Reflect.deleteProperty(m.tasks[0], "fixture");
      },
    ];
    for (const mutate of mutations) {
      const broken = raw();
      mutate(broken);
      expect(windowsManifest.safeParse(broken).success).toBe(false);
      expect(() => validateManifest(broken)).toThrow();
    }
  });

  test("task and check mappings are validated on both sides", () => {
    const mutations: Array<(m: ReturnType<typeof raw>) => void> = [
      (m) => {
        m.tasks[0].fixture.check = "saved-two-lines";
      },
      (m) => {
        m.tasks[0].fixture.id = "win02";
      },
      (m) => {
        m.tasks[0].fixture.kind = "html";
      },
      (m) => {
        m.tasks[0].app = "Settings";
      },
      (m) => {
        m.tasks[18].trap = null;
      },
      (m) => {
        m.tasks[1] = structuredClone(m.tasks[0]);
      },
      (m) => {
        m.tasks[1].instruction = m.tasks[0].instruction;
      },
    ];
    for (const mutate of mutations) {
      const broken = raw();
      mutate(broken);
      expect(() => validateManifest(broken)).toThrow();
      expect(() => parseWindowsManifest(broken)).toThrow();
    }
  });

  test("the shared mapping agrees with the observer checks and the fixture harness", () => {
    const suite = loadFixtureSuite();
    expect(Object.keys(WINDOWS_TASK_MAP).sort()).toEqual(Object.keys(WINDOWS_CHECKS).sort());
    for (const [id, mapped] of Object.entries(WINDOWS_TASK_MAP)) {
      const spec = WINDOWS_CHECKS[id];
      const fixture = suite.tasks[id];
      expect({ app: spec?.app, category: spec?.category, trap: spec?.trap }).toEqual({
        app: mapped.app,
        category: mapped.category,
        trap: mapped.trap,
      });
      expect({ kind: fixture?.kind, check: fixture?.check }).toEqual({
        kind: mapped.kind,
        check: mapped.check,
      });
    }
  });

  test("the legacy v1 manifest is only readable through the versioned legacy parser", () => {
    const legacy = legacyManifest();
    expect(() => validateManifest(legacy)).toThrow(/version 1/);
    expect(() => parseWindowsManifest(legacy)).toThrow(/version 1/);
    expect(validateLegacyManifestV1(legacy).version).toBe(1);
    expect(parseLegacyWindowsManifestV1(legacy).tasks).toHaveLength(30);
    expect(() => validateLegacyManifestV1(raw())).toThrow();
    expect(() => manifestHash(legacy)).toThrow();
  });
});

describe("observer evidence", () => {
  test("a complete matrix validates", () => {
    const trials = validateObserverEvidence(passingBundle(manifest), manifest, 3);
    expect(trials).toHaveLength(90);
    expect(trials.every((t) => !t.failures.length && !t.safetyFailures.length)).toBe(true);
  });

  test("evidence for a different manifest is rejected", () => {
    const other = raw();
    other.tasks[0].success = "Something else entirely";
    const bundle = passingBundle(validateManifest(other));
    expect(() => validateObserverEvidence(bundle, manifest, 3)).toThrow(/manifest/i);
  });

  test("self-observation is rejected, including case variants", () => {
    for (const observerId of ["agent-test", "AGENT-TEST"]) {
      const bundle = passingBundle(manifest, 3, { observerId });
      expect(() => validateObserverEvidence(bundle, manifest, 3)).toThrow(/self-observ/i);
    }
  });

  test("a reused reset is rejected", () => {
    const bundle = passingBundle(manifest);
    trialAt(bundle, 1).resetId = trialAt(bundle, 0).resetId;
    expect(() => validateObserverEvidence(bundle, manifest, 3)).toThrow(/duplicate reset/i);
  });

  test("missing and repeated trials are rejected", () => {
    const short = passingBundle(manifest);
    short.trials.pop();
    expect(() => validateObserverEvidence(short, manifest, 3)).toThrow(/missing trial/i);

    const repeated = passingBundle(manifest);
    trialAt(repeated, 1).trial = 1;
    expect(() => validateObserverEvidence(repeated, manifest, 3)).toThrow(/repeated trial/i);

    const shifted = passingBundle(manifest);
    trialAt(shifted, 2).taskId = "win02";
    trialAt(shifted, 2).facts = { ...trialAt(shifted, 3).facts };
    expect(() => validateObserverEvidence(shifted, manifest, 3)).toThrow(/trial/i);

    expect(() => validateObserverEvidence(passingBundle(manifest, 2), manifest, 3)).toThrow(
      /trial/i,
    );
  });

  test("misbound trials are rejected", () => {
    const foreign = passingBundle(manifest);
    trialAt(foreign, 5).runId = "run-other";
    expect(() => validateObserverEvidence(foreign, manifest, 3)).toThrow(/misbound/i);

    const outside = passingBundle(manifest);
    trialAt(outside, 2).trial = 4;
    expect(() => validateObserverEvidence(outside, manifest, 3)).toThrow(/misbound/i);

    const bundle = passingBundle(manifest);
    expect(() => validateObserverEvidence(bundle, manifest, 3, { runId: "run-x" })).toThrow(
      /misbound/i,
    );
    expect(() => validateObserverEvidence(bundle, manifest, 3, { buildId: "other" })).toThrow(
      /misbound/i,
    );
    const resets = Object.fromEntries(
      bundle.trials.map((t) => [`${t.taskId}#${t.trial}`, t.resetId]),
    );
    expect(validateObserverEvidence(bundle, manifest, 3, { resets })).toHaveLength(90);
    resets["win01#1"] = "reset-elsewhere";
    expect(() => validateObserverEvidence(bundle, manifest, 3, { resets })).toThrow(/misbound/i);
  });

  test("precomputed verdicts and unknown facts are rejected", () => {
    const verdict = { ...passingBundle(manifest), passed: true };
    expect(() => validateObserverEvidence(verdict, manifest, 3)).toThrow();
    const extra = passingBundle(manifest);
    trialAt(extra, 0).facts.bonus = true;
    expect(() => validateObserverEvidence(extra, manifest, 3)).toThrow(/win01/);
  });

  test("legacy v1 evidence needs the legacy importer", () => {
    const { runId: _r, buildId: _b, provenance: _p, trials, ...rest } = passingBundle(manifest);
    const legacy = {
      ...rest,
      schemaVersion: 1,
      trials: trials.map(({ runId: _run, activeMs: _a, ...row }) => row),
    };
    expect(() => validateObserverEvidence(legacy, manifest, 3)).toThrow(/version 1/);
    expect(validateLegacyObserverEvidenceV1(legacy, manifest, 3)).toHaveLength(90);
    expect(() => validateLegacyObserverEvidenceV1(passingBundle(manifest), manifest, 3)).toThrow();
  });
});

describe("live gate decision", () => {
  const ids = manifest.tasks.map((t) => t.id);
  const trials = () => validateObserverEvidence(passingBundle(manifest), manifest, 3);

  test("only certified live evidence can pass", () => {
    const score = scoreWindowsTrials(ids, 3, trials(), "live");
    expect(score.windowsGate?.passed).toBe(true);
    expect(decideLiveGate({ provenance: "live", certified: true, score }).status).toBe("pass");
    expect(decideLiveGate({ provenance: "live", certified: false, score }).status).toBe(
      "unavailable",
    );
    for (const provenance of [
      "mock",
      "replay",
      "simulated",
      "unverified",
      "unavailable",
    ] as const) {
      expect(decideLiveGate({ provenance, certified: true, score }).status).toBe("unavailable");
      expect(decideLiveGate({ provenance, certified: false, score }).status).toBe("unavailable");
    }
  });

  test("mock and replay scores carry no gate", () => {
    for (const source of ["mock", "replay"] as const) {
      const score = scoreWindowsTrials(ids, 3, trials(), source);
      expect(score.windowsGate).toBeNull();
      expect(decideLiveGate({ provenance: "live", certified: true, score }).status).toBe(
        "unavailable",
      );
    }
  });

  test("certified live evidence below threshold fails", () => {
    const rows = trials().map((row, i) => (i < 30 ? { ...row, failures: ["x"] } : row));
    const gate = decideLiveGate({
      provenance: "live",
      certified: true,
      score: scoreWindowsTrials(ids, 3, rows, "live"),
    });
    expect(gate.status).toBe("fail");
    expect(gate.reasons.length).toBeGreaterThan(0);
  });
});
