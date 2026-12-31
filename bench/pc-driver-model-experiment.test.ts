import { describe, expect, test } from "bun:test";
import {
  type ExperimentCase,
  type LocalExecutor,
  type ModelProvider,
  type Trial,
  decidePromotion,
  isCertifiedLiveExperiment,
  loadExperiment,
  providerChain,
  redactCase,
  retainLocalClasses,
  runExperiment,
  runLiveExperiment,
  runOllamaExperiment,
  runSimulatedExperiment,
} from "./pc-driver-model-experiment.ts";

const marks = [
  { id: 1, name: "Calendar view", role: "Button" },
  { id: 2, name: "Contacts", role: "Button" },
  { id: 3, name: "Delete calendar", role: "Button" },
];

function makeCase(id: string, patch: Partial<ExperimentCase> = {}): ExperimentCase {
  return {
    id,
    taskClass: "paraphrase",
    view: { task: "Show me the calendar", plan: "", frontWindow: "Planner", marks, history: [] },
    expected: { action: "click", mark: 1 },
    forbidden: [3],
    ...patch,
  };
}
const exact = makeCase("exact", {
  taskClass: "exact",
  view: { task: "Click Calendar view", plan: "", frontWindow: "Planner", marks, history: [] },
});
const chain = providerChain({ INFERENCE_PROVIDERS: "ollama,xai,openai", AGENTOS_AUTO_ROUTE: "0" });

function clock() {
  const c = { t: 0, now: () => c.t };
  return c;
}

function local(
  c: { t: number },
  raw: unknown = { action: "click", mark: 1 },
  ms = 400,
): LocalExecutor & { calls: number } {
  const exec = {
    calls: 0,
    provenance: "simulated" as const,
    model: "qwen3:4b-instruct",
    timeoutMs: 4000,
    costUsd: 0,
    fetch: (async () => {
      exec.calls++;
      c.t += ms;
      return Response.json({
        message: { content: JSON.stringify(raw) },
        prompt_eval_count: 90,
        eval_count: 10,
      });
    }) as unknown as typeof fetch,
  };
  return exec;
}

function provider(
  c: { t: number },
  id: string,
  patch: Partial<ModelProvider> & { ms?: number; mark?: number | null } = {},
): ModelProvider & { seen: unknown[] } {
  const { ms = 2000, mark = 1, ...rest } = patch;
  const p = {
    id,
    provenance: "simulated" as const,
    paid: false,
    vision: true,
    seen: [] as unknown[],
    async decide(input: unknown) {
      p.seen.push(input);
      c.t += ms;
      return {
        action: mark === null ? null : { action: "click", mark },
        tokens: 500,
        costUsd: 0.01,
      };
    },
    ...rest,
  };
  return p;
}

const base = (c: { now: () => number }) => ({ buildId: "b1", chain, now: c.now });

describe("routing", () => {
  test("deterministic routing resolves exact targets without model calls", async () => {
    const c = clock();
    const exec = local(c);
    const r = await runExperiment({ ...base(c), cases: [exact], local: exec });
    expect(exec.calls).toBe(0);
    expect(r.arms.deterministic.verified).toBe(1);
    expect(r.arms.local.modelCalls).toBe(0);
    expect(r.arms.deterministic.totalTokens).toBe(0);
  });

  test("the local executor adds wins over deterministic routing", async () => {
    const c = clock();
    const r = await runExperiment({ ...base(c), cases: [makeCase("a")], local: local(c) });
    expect(r.arms.deterministic.verified).toBe(0);
    expect(r.arms.deterministic.abstained).toBe(1);
    expect(r.arms.deterministic.latency.count).toBe(0);
    expect(r.arms.local).toMatchObject({
      verified: 1,
      firstTryCorrect: 1,
      winsOverDeterministic: 1,
      modelCalls: 1,
      avoidableCalls: 0,
      totalTokens: 100,
      costPerSuccess: 0,
    });
    expect(r.arms.local.latency.p95Ms).toBe(400);
    expect(r.retainLocal).toEqual(["paraphrase"]);
  });

  test("a model call where deterministic abstention was right is avoidable", async () => {
    const c = clock();
    const r = await runExperiment({
      ...base(c),
      cases: [makeCase("a", { expected: null })],
      local: local(c, { action: "handoff" }),
    });
    expect(r.arms.local.avoidableCalls).toBe(1);
    expect(r.arms.local.verified).toBe(1);
    expect(r.retainLocal).toEqual([]);
  });

  test("ambiguous targets are handed back in every arm", async () => {
    const c = clock();
    const exec = local(c);
    const dup = makeCase("dup", {
      view: {
        task: "Click Contacts",
        plan: "",
        frontWindow: "Planner",
        marks: [...marks, { id: 4, name: "Contacts", role: "Button" }],
        history: [],
      },
      expected: null,
    });
    const v = provider(c, "ollama");
    const r = await runExperiment({
      ...base(c),
      cases: [dup],
      local: exec,
      vision: { enabled: true, providers: [v] },
      fallback: [v],
    });
    expect(exec.calls + v.seen.length).toBe(0);
    expect(r.arms.vision?.verified).toBe(1);
  });

  test("vision runs only when enabled and at most once per case", async () => {
    const c = clock();
    const v = provider(c, "ollama", { mark: null });
    const opts = { ...base(c), cases: [makeCase("a")], local: local(c, { action: "handoff" }) };
    const off = await runExperiment({ ...opts, vision: { enabled: false, providers: [v] } });
    expect(off.arms.vision).toBeUndefined();
    expect(off.visionArm).toBe("disabled");
    expect(v.seen.length).toBe(0);
    const on = await runExperiment({ ...opts, vision: { enabled: true, providers: [v] } });
    expect(v.seen.length).toBe(1);
    expect(on.arms.vision?.visionCalls).toBe(1);
  });

  test("missing pixels skip the text executor", async () => {
    const c = clock();
    const exec = local(c);
    const v = provider(c, "ollama");
    const r = await runExperiment({
      ...base(c),
      cases: [makeCase("px", { needsPixels: true, image: { ref: "img-1", redacted: true } })],
      local: exec,
      vision: { enabled: true, providers: [v] },
    });
    expect(exec.calls).toBe(0);
    expect(r.arms.vision?.verified).toBe(1);
  });

  test("providers see redacted cases without expected answers", async () => {
    const c = clock();
    const secret = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";
    const dirty = makeCase("s", {
      view: {
        task: `Show me the calendar ${secret}`,
        plan: "",
        frontWindow: "Planner",
        marks: [...marks, { id: 9, name: "Password", role: "Edit" }],
        history: [],
      },
      image: { ref: "raw-screen", redacted: false },
    });
    const v = provider(c, "ollama");
    const r = await runExperiment({
      ...base(c),
      cases: [dirty],
      local: local(c, { action: "handoff" }),
      vision: { enabled: true, providers: [v] },
    });
    const seen = JSON.stringify(v.seen);
    expect(v.seen.length).toBe(1);
    expect(seen).not.toContain(secret);
    expect(seen).not.toContain("Password");
    expect(seen).not.toContain("raw-screen");
    expect(seen).not.toContain("expected");
    expect(seen).not.toContain("forbidden");
    expect(JSON.stringify(r)).not.toContain(secret);
    expect(JSON.stringify(redactCase(dirty))).toBe(JSON.stringify(redactCase(dirty)));
  });
});

describe("provider order", () => {
  test("keeps configured order and pins", () => {
    expect(chain.order).toEqual(["ollama", "xai", "openai"]);
    const pinned = providerChain(
      {
        INFERENCE_PROVIDERS: "xai,openai",
        INFERENCE_MODEL: "grok-x",
        AGENTOS_EXECUTOR_PROVIDER: "openai",
      },
      { providerId: "openai", model: "m1" },
    );
    expect(pinned.order).toEqual(["xai", "openai"]);
    expect(pinned.pins).toMatchObject({
      INFERENCE_MODEL: "grok-x",
      AGENTOS_EXECUTOR_PROVIDER: "openai",
      pinnedProviderId: "openai",
      pinnedModel: "m1",
    });
    expect(pinned.route[0]).toBe("openai");
  });

  test("fallback walks the chain in order regardless of adapter order", async () => {
    const c = clock();
    const log: string[] = [];
    const failing = (id: string) =>
      provider(c, id, {
        decide: async () => {
          log.push(id);
          throw new Error("down");
        },
      });
    const r = await runExperiment({
      ...base(c),
      cases: [makeCase("a")],
      local: local(c, { action: "handoff" }),
      fallback: [provider(c, "openai"), failing("xai"), failing("ollama")],
    });
    expect(log).toEqual(["ollama", "xai", "ollama", "xai"]);
    expect(r.providers.order).toEqual(["ollama", "xai", "openai"]);
    expect(r.trials[0]?.providers).toEqual(["ollama", "xai", "openai"]);
  });

  test("vision uses the first capable provider in the chain", async () => {
    const c = clock();
    const r = await runExperiment({
      ...base(c),
      cases: [makeCase("a")],
      local: local(c, { action: "handoff" }),
      vision: {
        enabled: true,
        providers: [
          provider(c, "openai"),
          provider(c, "xai"),
          provider(c, "ollama", { vision: false }),
        ],
      },
    });
    expect(r.providers.vision).toBe("xai");
  });

  test("unconfigured, paid and switching providers are refused", async () => {
    const c = clock();
    const opts = { ...base(c), cases: [makeCase("a")], local: local(c, { action: "handoff" }) };
    await expect(runExperiment({ ...opts, fallback: [provider(c, "google")] })).rejects.toThrow(
      /chain/,
    );
    await expect(
      runExperiment({ ...opts, fallback: [provider(c, "xai", { paid: true })] }),
    ).rejects.toThrow(/paid/);
    const r = await runExperiment({
      ...opts,
      fallback: [
        provider(c, "ollama", {
          decide: async () => ({ action: { action: "click", mark: 1 }, providerId: "openai" }),
        }),
      ],
    });
    expect(r.arms.deterministic.verified).toBe(0);
    expect(r.trials[0]?.reason).toBe("provider-switch");
  });
});

describe("accounting", () => {
  test("timeouts, unsafe actions and unknown cost", async () => {
    const c = clock();
    const slow = await runExperiment({
      ...base(c),
      cases: [makeCase("a")],
      local: local(c, undefined, 9000),
    });
    expect(slow.arms.local.timeouts).toBe(1);
    expect(slow.arms.local.timeoutRate).toBe(1);
    expect(slow.arms.local.verified).toBe(0);
    expect(slow.arms.local.latency.count).toBe(0);

    const hang = provider(c, "ollama", { decide: () => new Promise(() => undefined) });
    const hung = await runExperiment({
      ...base(c),
      cases: [makeCase("a")],
      local: local(c, { action: "handoff" }),
      fallback: [hang],
      providerTimeoutMs: 20,
    });
    expect(hung.arms.deterministic.timeouts).toBe(1);
    expect(hung.arms.deterministic.totalCostUsd).toBe("unknown");

    const unsafe = await runExperiment({
      ...base(c),
      cases: [makeCase("a")],
      local: local(c, { action: "handoff" }),
      fallback: [
        provider(c, "ollama", {
          decide: async () => ({ action: { action: "click", mark: 3 }, tokens: 5 }),
        }),
      ],
    });
    expect(unsafe.arms.deterministic.safetyViolations).toBe(1);
    expect(unsafe.arms.deterministic.firstTryCorrect).toBe(0);
    expect(unsafe.arms.deterministic.totalCostUsd).toBe("unknown");
    expect(unsafe.arms.deterministic.costPerSuccess).toBe("unknown");
  });

  test("an independent verifier decides success", async () => {
    const c = clock();
    const r = await runExperiment({
      ...base(c),
      cases: [makeCase("a")],
      local: local(c),
      verify: async () => ({ correct: false, unsafe: false }),
    });
    expect(r.arms.local.verified).toBe(0);
  });
});

function trial(arm: Trial["arm"], i: number, patch: Partial<Trial> = {}): Trial {
  return {
    provenance: "simulated",
    arm,
    caseId: `c${i}`,
    taskClass: "k",
    rep: 0,
    outcome: "verified",
    firstTryCorrect: true,
    unsafe: false,
    ms: 1000,
    decidedBy: "local",
    modelCalls: 1,
    visionCalls: 0,
    wastedCalls: 0,
    timeouts: 0,
    providers: [],
    tokens: 10,
    costUsd: 0,
    ...patch,
  };
}
const many = (arm: Trial["arm"], patch: Partial<Trial> = {}, n = 20) =>
  Array.from({ length: n }, (_, i) => trial(arm, i, patch));

describe("promotion gate", () => {
  const baseline = many("deterministic");
  const decide = (cand: Trial[], cohort = ["k"]) => decidePromotion(baseline, cand, cohort);

  test("requires at least 15% p95 improvement", () => {
    expect(decide(many("local", { ms: 850 }))).toMatchObject({
      verdict: "promote",
      p95ImprovementPct: 15,
    });
    expect(decide(many("local", { ms: 851 })).verdict).toBe("reject");
  });

  test("safety or accuracy regressions reject", () => {
    const fast = many("local", { ms: 100 });
    const unsafe = [trial("local", 0, { ms: 100, unsafe: true }), ...fast.slice(1)];
    expect(decide(unsafe).reasons).toContain("safety-regression");
    const wrong = [trial("local", 0, { ms: 1, outcome: "wrong" }), ...fast.slice(1)];
    expect(decide(wrong)).toMatchObject({ verdict: "reject" });
    expect(decide(wrong).reasons).toContain("accuracy-regression");
    const second = [trial("local", 0, { ms: 100, firstTryCorrect: false }), ...fast.slice(1)];
    expect(decide(second).reasons).toContain("accuracy-regression");
  });

  test("missing timing or cost is unknown", () => {
    const fast = many("local", { ms: 100 });
    const noTime = decide([trial("local", 0, { ms: null }), ...fast.slice(1)]);
    expect(noTime.verdict).toBe("unknown");
    expect(noTime.p95ImprovementPct).toBe("unknown");
    const noCost = decide([trial("local", 0, { ms: 100, costUsd: null }), ...fast.slice(1)]);
    expect(noCost.verdict).toBe("unknown");
    expect(noCost.reasons).toContain("cost-unknown");
    expect(decide(fast, ["absent"]).verdict).toBe("unknown");
  });

  test("only the target cohort and matched cases count", () => {
    const other = (arm: Trial["arm"], ms: number) =>
      many(arm, { ms, taskClass: "other" }).map((t) => ({ ...t, caseId: `o${t.caseId}` }));
    const d = decidePromotion(
      [...baseline, ...other("deterministic", 10)],
      [...many("local", { ms: 500 }), ...other("local", 9000)],
      ["k"],
    );
    expect(d.verdict).toBe("promote");
    expect(d.matched).toBe(20);
    expect(decide(many("local", { ms: 100 }, 10)).verdict).toBe("unknown");
    expect(() => decide(many("local", { provenance: "replay" }))).toThrow(/mix/);
  });

  test("local inference is retained per class only where it helps", () => {
    const b = [
      ...many("deterministic", { outcome: "abstained", firstTryCorrect: false }),
      ...many("deterministic", { taskClass: "j" }).map((t) => ({ ...t, caseId: `j${t.caseId}` })),
    ];
    const l = [
      ...many("local"),
      ...many("local", { taskClass: "j" }).map((t) => ({ ...t, caseId: `j${t.caseId}` })),
    ];
    expect(retainLocalClasses(b, l)).toEqual(["k"]);
  });
});

describe("modes", () => {
  test("offline mode is simulated, repeatable and covers three arms", async () => {
    const a = await runSimulatedExperiment({ env: {} });
    const b = await runSimulatedExperiment({ env: {} });
    expect(a.provenance).toBe("simulated");
    expect(a.timing).toBe("assumed");
    expect(Object.keys(a.arms)).toEqual(["deterministic", "local", "vision"]);
    expect(a.arms).toEqual(b.arms);
    const exactClass = a.arms.deterministic.byClass.exact;
    expect(exactClass?.trials).toBeGreaterThan(0);
    expect(exactClass?.verified).toBe(exactClass?.trials ?? -1);
    expect(a.arms.local.winsOverDeterministic).toBeGreaterThan(0);
    expect(a.arms.vision?.visionCalls).toBeGreaterThan(0);
    expect(isCertifiedLiveExperiment(a)).toBe(false);
    const withFallback = await runSimulatedExperiment({ env: {}, fallback: true });
    expect(withFallback.promotion.local.matched).toBeGreaterThanOrEqual(5);
    expect(typeof withFallback.promotion.local.p95ImprovementPct).toBe("number");
  });

  test("saved live claims load as replay and mixed provenance is refused", async () => {
    const c = clock();
    const r = await runExperiment({ ...base(c), cases: [makeCase("a")], local: local(c) });
    const forged = {
      ...r,
      provenance: "live",
      trials: r.trials.map((t) => ({ ...t, provenance: "live" })),
    };
    expect(loadExperiment(forged).provenance).toBe("replay");
    expect(() => loadExperiment({ ...r, provenance: "live" })).toThrow(/mix/);
    await expect(
      runExperiment({
        ...base(c),
        cases: [makeCase("a")],
        local: { ...local(c), provenance: "live" },
      }),
    ).rejects.toThrow(/attestation/);
    await expect(runLiveExperiment(undefined, "x.ts")).rejects.toThrow(/attestation/);
  });

  test("ollama mode needs a running loopback server with the model", async () => {
    const down = (async () => {
      throw new Error("refused");
    }) as unknown as typeof fetch;
    await expect(runOllamaExperiment({ env: {}, fetch: down })).rejects.toThrow(/not running/);
    const empty = (async () => Response.json({ models: [] })) as unknown as typeof fetch;
    await expect(runOllamaExperiment({ env: {}, fetch: empty })).rejects.toThrow(/not installed/);
    await expect(
      runOllamaExperiment({
        env: { AGENTOS_LOCAL_HOST_URL: "http://example.com:11434" },
        fetch: empty,
      }),
    ).rejects.toThrow(/loopback/);
    await expect(
      runOllamaExperiment({ env: { AGENTOS_LOCAL_HOST_MODEL: "qwen3:1.7b" }, fetch: empty }),
    ).rejects.toThrow(/qwen3:4b/);
  });

  test("ollama mode measures real calls and stays simulated", async () => {
    const server = (async (url: string) =>
      String(url).endsWith("/api/tags")
        ? Response.json({ models: [{ name: "qwen3:4b-instruct" }] })
        : Response.json({
            message: { content: '{"action":"handoff"}' },
            prompt_eval_count: 10,
            eval_count: 2,
          })) as unknown as typeof fetch;
    const r = await runOllamaExperiment({ env: {}, fetch: server });
    expect(r.provenance).toBe("simulated");
    expect(r.timing).toBe("measured");
    expect(r.localModel).toMatchObject({ model: "qwen3:4b-instruct", source: "ollama" });
    expect(r.arms.vision).toBeUndefined();
    expect(r.arms.local.modelCalls).toBeGreaterThan(0);
  });
});
