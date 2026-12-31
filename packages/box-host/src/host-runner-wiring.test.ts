import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type {
  HostComputerRequestFrame,
  ModelMessage,
  Observation,
  RunTimings,
  ServerFrame,
} from "@agentos/shared";
import { encodeHostResult } from "./host-evidence.ts";
import { hostTimingFor } from "./host-timing.ts";
import {
  defersVmStartup,
  finishClaim,
  hostDecisionLimits,
  hostLaneDeadline,
  hostEvidenceFor,
  hostRegionView,
  hostResultBlocker,
  partialHostStop,
} from "./host-turn-policy.ts";
import { type RunContext, createTurnRunShell } from "./runner.ts";

type Row = Record<string, unknown>;
type Event =
  | { type: "token"; delta: string }
  | { type: "toolCall"; toolCall: { id: string; name: string; args: Row } };

const ENV = [
  "AGENTOS_INTENT",
  "AGENTOS_VERIFY",
  "AGENTOS_FAST_HOST",
  "AGENTOS_LOCAL_HOST_MODEL",
  "AGENTOS_HOST_REUSE_FINISH",
  "AGENTOS_HOST_DECISION_FIRST_MS",
  "AGENTOS_HOST_DECISION_IDLE_MS",
  "AGENTOS_HOST_DECISION_TOTAL_MS",
  "AGENTOS_VERIFY_TIMEOUT_MS",
  "BOT_AUTO_ALLOW_ALL",
  "AGENTOS_HOST_COMMANDS",
];
const saved = new Map<string, string | undefined>();
beforeEach(() => {
  for (const key of ENV) {
    saved.set(key, process.env[key]);
    Reflect.deleteProperty(process.env, key);
  }
  process.env.AGENTOS_INTENT = "0";
  process.env.AGENTOS_VERIFY = "0";
  process.env.AGENTOS_LOCAL_HOST_MODEL = "off";
});
afterEach(() => {
  for (const [key, value] of saved) {
    if (value === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = value;
  }
});

const CAPS = ["evidence_v1", "telemetry_v1", "revalidate", "semantic_read"];
const IMAGE = { data: "aGVsbG8=", mediaType: "image/jpeg" };

let calls = 0;
const call = (name: string, args: Row): Event => ({
  type: "toolCall",
  toolCall: { id: `call_${++calls}`, name, args },
});
const click = () => call("HostComputer", { action: "click", mark: 1, element: "Preferences" });
const say = (content: string) => call("SendToUser", { content, endTurn: true });

function observation(runId: string, id: string, title: string): Observation {
  return {
    version: 2,
    runId,
    observationId: id,
    captureId: `capture-${id}`,
    capturedAt: Date.now(),
    surface: "host",
    machine: { kind: "machine", id: "fixture" },
    display: { id: "main", scaleFactor: 1 },
    window: { id: "win-1", title },
    document: null,
    focusedControl: null,
    geometry: {
      bounds: { x: 0, y: 0, width: 800, height: 600 },
      captureWidth: 800,
      captureHeight: 600,
      scaleX: 1,
      scaleY: 1,
    },
    redactedBlocks: [],
    coverage: { status: "visible" },
    sensitivity: { level: "none", reasons: [], maskVersion: "1" },
  };
}

interface Harness {
  store: Map<string, string>;
  steer: string[];
  requests: HostComputerRequestFrame[];
  seen: ModelMessage[][];
  runId: string;
}

interface Options {
  prompt?: string;
  destination?: string;
  capabilities?: string[];
  model?: (index: number, h: Harness) => Event[] | AsyncIterable<Event>;
  desktop?: (frame: HostComputerRequestFrame, view: Row, h: Harness) => Row;
  approval?: (h: Harness) => void;
  verifier?: (index: number) => AsyncIterable<Event> | Event[];
  ensureVm?: () => Promise<string>;
  history?: ModelMessage[];
  defaultLevel?: number;
  tools?: string[][];
}

async function* events(list: Event[]) {
  for (const event of list) yield event;
}

async function* silent(first: Event[] = [], late?: Event) {
  for (const event of first) yield event;
  await new Promise((resolve) => setTimeout(resolve, late ? 400 : 5_000));
  if (late) yield late;
}

async function run(options: Options = {}) {
  const runId = crypto.randomUUID();
  const h: Harness = { store: new Map(), steer: [], requests: [], seen: [], runId };
  const frames: ServerFrame[] = [];
  const turn = {
    type: "user",
    input: {
      prompt: options.prompt ?? "Click the Preferences button in this window",
      destination: options.destination ?? "host",
    },
  };
  const db = {
    select: () => ({ from: () => ({ where: () => Object.assign([], { limit: () => [turn] }) }) }),
    update: () => ({ set: () => ({ where: () => undefined }) }),
    insert: () => ({ values: () => undefined }),
    transaction: async (work: (tx: unknown) => Promise<void>) => work(db),
  };
  h.store.set(
    "host-control:account",
    JSON.stringify({
      enabled: true,
      masterBotId: "bot",
      machineId: "fixture",
      updatedAt: Date.now(),
      helper: "running",
      executionMode: "protected_pc",
      ...(options.capabilities ? { capabilities: options.capabilities } : {}),
    }),
  );
  let verified = 0;
  const stream = (out: Event[] | AsyncIterable<Event>) => (Array.isArray(out) ? events(out) : out);
  const ctx = {
    botId: "bot",
    accountId: "account",
    agentId: "bot",
    runId,
    turnId: "turn",
    runGeneration: 1,
    vmId: null,
    browser: null,
    stepBudget: 8,
    ...(options.ensureVm ? { ensureVm: options.ensureVm } : {}),
    bot: {
      id: "bot",
      name: "Offline",
      role: "main",
      profileText: "",
      systemPrompt: "",
      skills: [],
      tools: [],
      hostMaster: true,
      memorySettings: {},
      localMachineAccess: "always_allow",
      approvalSettings: {
        defaultLevel: options.defaultLevel ?? 0,
        autoReviewRules: options.approval
          ? [{ actionPattern: "^HostComputer$", mode: "require" }]
          : [],
      },
    },
    db,
    redis: {
      get: async (key: string) => h.store.get(key) ?? null,
      set: async (key: string, value: string) => h.store.set(key, value),
      del: async (key: string) => h.store.delete(key),
      llen: async (key: string) => (key.endsWith(":steer") ? h.steer.length : 0),
      lpop: async (key: string) => (key.endsWith(":steer") ? (h.steer.shift() ?? null) : null),
      lindex: async () => h.steer.at(-1) ?? null,
    },
    blob: {
      conversationKey: (...k: string[]) => k.join("/"),
      get: (bucket: string, key: string) =>
        options.history && !key.includes("step-") ? new TextEncoder().encode(JSON.stringify(options.history)) : null,
      put: () => {},
    },
    session: {
      purpose: "main",
      providerId: "offline",
      streamComplete(messages: ModelMessage[], tools?: { name: string }[]) {
        h.seen.push([...messages]);
        options.tools?.push((tools ?? []).map((tool) => tool.name));
        const out = options.model?.(h.seen.length - 1, h) ?? [say("Preferences is open.")];
        return stream(out);
      },
    },
    ...(options.verifier
      ? {
          verifierSession: {
            purpose: "verifier",
            providerId: "offline-verifier",
            streamComplete: () => stream(options.verifier?.(verified++) ?? []),
          },
        }
      : {}),
    send(frame: ServerFrame) {
      frames.push(frame);
      if (frame.type === "needsApproval") {
        if (h.requests.length) options.approval?.(h);
        h.store.set(`approval:${runId}:${frame.actionId}`, "allow_once");
      }
      if (frame.type !== "hostComputerRequest") return;
      h.requests.push(frame);
      const id = `view-${h.requests.length}`;
      const acted = h.requests.some((r) => (r.args as Row).action === "click");
      const title = acted ? "Preferences" : "Library";
      const read = (frame.args as Row).action === "screenshot";
      const view: Row = {
        ok: true,
        observationId: id,
        observation: observation(runId, id, title),
        inputIssued: !read,
        frontWindow: title,
        screenText: acted ? "Preferences General Appearance" : "Library Preferences",
        marks: [{ id: 1, name: "Preferences", role: "Button" }],
        image: IMAGE,
        identity: { window: "win-1", epoch: 1 },
        sources: { uia: "complete", mask: "complete" },
        telemetry: {
          version: 2,
          totalMs: 12,
          stages: { uia: 5 },
          mechanism: read ? "uia" : "pointer",
        },
        ...(read
          ? {}
          : {
              verified: true,
              effect: {
                kind: "navigation",
                status: "verified",
                proof: "panel_active",
                complete: true,
              },
            }),
      };
      const result = options.desktop ? options.desktop(frame, view, h) : view;
      h.store.set(
        `host-computer-result:${runId}:${frame.actionId}`,
        encodeHostResult({
          type: "hostComputerResult",
          runId,
          actionId: frame.actionId,
          ok: result.ok !== false,
          result,
          taskRevision: frame.taskRevision,
        }),
      );
    },
  } as unknown as RunContext;
  const started = performance.now();
  await createTurnRunShell(ctx);
  const end = frames.find((f) => f.type === "settled" || f.type === "error") as
    | { timings?: RunTimings }
    | undefined;
  return {
    ...h,
    frames,
    ms: performance.now() - started,
    actions: h.requests.map((r) => String((r.args as Row).action)),
    reply: frames.flatMap((f) => (f.type === "message" ? [f.content] : [])).join("\n"),
    errors: frames.flatMap((f) => (f.type === "error" ? [f.code] : [])),
    timings: end?.timings,
  };
}

const clickThenSay = (i: number) => (i === 0 ? [click()] : [say("Preferences is open.")]);

describe("runner timing", () => {
  test("records the whole path of a host turn", async () => {
    process.env.AGENTOS_VERIFY = "1";
    const out = await run({
      model: clickThenSay,
      verifier: () => [{ type: "token", delta: '{"done":true,"missing":[],"nextStep":""}' }],
    });
    expect(out.errors).toEqual([]);
    expect(out.timings?.timingVersion).toBe(2);
    const stages = out.timings?.turn?.spans.map((s) => s.stage) ?? [];
    for (const stage of ["setup", "observation", "planning", "dispatch", "receipt", "finish_probe", "verify", "report"]) {
      expect(stages).toContain(stage as never);
    }
    const step = out.timings?.steps.find((s) => s.action === "click");
    expect(step?.desktop?.mechanism).toBe("pointer");
    expect(step?.desktopMs).toBe(12);
    expect(out.timings?.turn?.outcome).toBe("ok");
    expect(hostTimingFor(out.runId)).toBeUndefined();
  });

  test("records intent and keeps legacy timing off the host", async () => {
    process.env.AGENTOS_INTENT = "1";
    const out = await run();
    expect(out.timings?.turn?.spans.map((s) => s.stage)).toContain("intent");
    process.env.AGENTOS_INTENT = "0";
    const chat = await run({ prompt: "Tell me a joke", destination: "chat" });
    expect(chat.timings?.turn).toBeUndefined();
    expect(hostTimingFor(chat.runId)).toBeUndefined();
  });

  test("a correction during approval drops the input and is timed", async () => {
    let once = false;
    const out = await run({
      model: clickThenSay,
      approval: (h) => {
        if (!once) h.steer.push("Actually leave it alone");
        once = true;
      },
    });
    expect(once).toBe(true);
    expect(out.actions).not.toContain("click");
    expect(out.actions[1]).toBe("screenshot");
    expect(out.timings?.turn?.approvalMs).toBeGreaterThanOrEqual(0);
  });
});

describe("runner decisions", () => {
  test("“Click the Open button” observes first; a recognized launch does not", async () => {
    const open = await run({ prompt: "Click the Open button", model: () => [say("I couldn't find it.")] });
    expect(open.actions[0]).toBe("screenshot");
    const launch = await run({
      prompt: "Open Paint and draw a line",
      model: (i) => (i === 0 ? [call("HostComputer", { action: "launch", target: "Paint" })] : [say("I couldn't draw.")]),
    });
    expect(launch.actions[0]).toBe("launch");
  });

  test("a silent provider ends in a bounded partial report", async () => {
    process.env.AGENTOS_HOST_DECISION_FIRST_MS = "80";
    const out = await run({ model: (i) => (i === 0 ? [click()] : silent([], click())) });
    expect(out.errors).toEqual([]);
    expect(out.ms).toBeLessThan(4_000);
    expect(out.reply).toMatch(/didn't respond in time/i);
    expect(out.reply).toMatch(/Confirmed: .*Preferences/);
    expect(out.actions).toEqual(["screenshot", "click"]);
    const spans = out.timings?.turn?.spans.filter((s) => s.stage === "planning") ?? [];
    expect(spans.at(-1)?.outcome).toBe("timeout");
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(out.requests).toHaveLength(2);
  });

  test("a stall after partial output discards that output", async () => {
    process.env.AGENTOS_HOST_DECISION_IDLE_MS = "60";
    const out = await run({
      model: () => silent([{ type: "token", delta: "All finished" }, click()], click()),
    });
    expect(out.actions).toEqual(["screenshot"]);
    expect(out.reply).not.toContain("All finished");
    expect(out.reply).toMatch(/didn't respond in time/i);
  });

  test("cancellation during a decision stays a cancellation", async () => {
    const out = await run({
      model: (_i, h) => {
        h.store.set(`run:${h.runId}:cancelled`, "1");
        return silent();
      },
    });
    expect(out.errors).toEqual(["cancelled"]);
    expect(out.reply).not.toMatch(/didn't respond/i);
    expect(out.timings?.turn?.outcome).toBe("cancelled");
  });

  test("verification shares one allowance for the turn", async () => {
    process.env.AGENTOS_VERIFY = "1";
    process.env.AGENTOS_VERIFY_TIMEOUT_MS = "150";
    let checks = 0;
    const out = await run({
      model: clickThenSay,
      verifier: () => {
        checks++;
        return silent();
      },
    });
    expect(checks).toBe(1);
    expect(out.reply).toContain("Screen verification unavailable");
  });

  test("a refused click keeps the current screen for the corrected retry", async () => {
    const out = await run({
      model: (i) =>
        i === 0
          ? [call("HostComputer", { action: "click", mark: 4, element: "API keys" })]
          : i === 1
            ? [click()]
            : [say("Preferences is open.")],
      desktop: (frame, view) => {
        const args = frame.args as Row;
        if (args.action === "click" && args.element === "API keys") {
          return {
            ok: false,
            inputIssued: false,
            verified: false,
            error: 'Mark 4 is "Personal Profile", not "API keys". Nothing was clicked.',
          };
        }
        return view;
      },
    });
    expect(out.actions).toEqual(["screenshot", "click", "click", "screenshot"]);
    expect(out.requests[1]?.observationId).toBeTruthy();
    expect(out.requests[2]?.observationId).toBe(out.requests[1]?.observationId ?? "");
  });

  test("a target the desktop keeps calling ambiguous is inspected once, then asked about", async () => {
    const out = await run({
      model: (i) => [call("HostComputer", { action: "click", element: "Preferences", ...(i ? { mark: 1 } : {}) })],
      desktop: (frame, view) =>
        (frame.args as Row).action === "click"
          ? {
              ok: false,
              inputIssued: false,
              error: "Several controls are named Preferences.",
              telemetry: { version: 2, totalMs: 3, stages: {}, reason: "target_ambiguous" },
            }
          : view,
    });
    expect(out.actions).toEqual(["screenshot", "click", "screenshot", "click"]);
    expect(out.reply).toMatch(/more than one/i);
  });

  test("a permitted VM file tool starts the deferred VM once", async () => {
    let boots = 0;
    const out = await run({
      ensureVm: async () => {
        boots++;
        throw new Error("vm down");
      },
      model: (i) =>
        i === 0
          ? [call("WriteFile", { path: "/tmp/a", content: "x" })]
          : i === 1
            ? [call("ReadFile", { path: "/tmp/a" })]
            : [say("I couldn't read it.")],
    });
    expect(out.errors).toEqual([]);
    expect(boots).toBe(1);
  });
});

describe("runner evidence", () => {
  const title = (frame: HostComputerRequestFrame, view: Row): Row =>
    frame.evidence?.purpose === "title"
      ? {
          ok: true,
          observationId: view.observationId,
          inputIssued: false,
          frontWindow: "Library",
          imageOmitted: true,
          pixelEvidence: "omitted",
          identity: view.identity,
        }
      : view;

  test("title-only reads ask a capable desktop for a semantic read", async () => {
    const out = await run({ prompt: "Which window is active?", capabilities: CAPS, desktop: title });
    expect(out.requests[0]?.evidence).toMatchObject({ purpose: "title", attachment: false });
    expect(out.requests[0]?.evidence?.remainingMs).toBeGreaterThan(0);
    expect(out.reply).toContain("Library");
    expect(out.seen).toHaveLength(0);
  });

  test("older desktops get no evidence and model args cannot supply it", async () => {
    const old = await run({ prompt: "Which window is active?", desktop: title });
    expect(old.requests[0]?.evidence).toBeUndefined();
    const forged = { purpose: "title", required: ["draft"], attachment: false };
    const out = await run({
      capabilities: CAPS,
      model: (i) =>
        i === 0 ? [call("HostComputer", { action: "screenshot", evidence: forged })] : [say("Done.")],
    });
    for (const request of out.requests) {
      expect(request.evidence?.purpose).not.toBe("title");
      expect(request.evidence?.required).not.toContain("draft");
      expect(request.evidence?.attachment).toBe(true);
    }
  });

  test("a planner screenshot of one mark asks a capable desktop for that region", async () => {
    const model = (i: number) =>
      i === 0
        ? [call("HostComputer", { action: "screenshot", mark: 1 })]
        : i === 1
          ? [call("HostComputer", { action: "screenshot" })]
          : [say("Preferences is open.")];
    const out = await run({ capabilities: [...CAPS, "region_capture"], model });
    expect(out.requests[0]?.evidence?.region).toBeUndefined();
    expect(out.requests[1]?.evidence).toMatchObject({
      attachment: true,
      region: { kind: "control", id: "mark-1" },
    });
    expect(out.requests[1]?.observationId).toBe("view-1");
    expect(out.requests[2]?.evidence?.region).toBeUndefined();
    expect(JSON.stringify(out.seen[0])).toContain("only the area around");
    const plain = await run({ capabilities: CAPS, model });
    expect(plain.requests.some((r) => r.evidence?.region)).toBe(false);
    expect(JSON.stringify(plain.seen[0])).not.toContain("only the area around");
  });

  test("a deferred image is fetched in full before the planner decides", async () => {
    process.env.AGENTOS_LOCAL_HOST_MODEL = "fixture-model";
    process.env.AGENTOS_LOCAL_HOST_URL = "http://127.0.0.1:9";
    try {
      const out = await run({
        capabilities: CAPS,
        desktop: (frame, view) => {
          if (frame.evidence?.attachment !== false) return view;
          const { image: _image, ...rest } = view;
          return { ...rest, pixelEvidence: "omitted", imageOmitted: true };
        },
      });
      expect(out.requests[0]?.evidence?.attachment).toBe(false);
      expect(out.requests[1]?.evidence?.attachment).toBe(true);
      expect(out.seen[0]?.some((m) => m.images?.length)).toBe(true);
    } finally {
      Reflect.deleteProperty(process.env, "AGENTOS_LOCAL_HOST_URL");
    }
  });
});

describe("runner finish reuse", () => {
  const desktop = (fresh: boolean) => (frame: HostComputerRequestFrame, view: Row): Row =>
    frame.evidence?.revalidate
      ? { ok: true, inputIssued: false, revalidated: { observationId: frame.evidence.revalidate, fresh } }
      : view;

  test("off by default", async () => {
    const out = await run({ capabilities: CAPS, model: clickThenSay, desktop: desktop(true) });
    expect(out.actions).toEqual(["screenshot", "click", "screenshot"]);
    expect(out.requests[2]?.evidence?.revalidate).toBeUndefined();
  });

  test("a revalidated observation replaces the finish capture", async () => {
    process.env.AGENTOS_HOST_REUSE_FINISH = "1";
    const out = await run({ capabilities: CAPS, model: clickThenSay, desktop: desktop(true) });
    expect(out.requests).toHaveLength(3);
    expect(out.requests[2]?.evidence?.revalidate).toBe("view-2");
    expect(out.reply).toContain("Preferences is open.");
  });

  test("a stale revalidation recaptures", async () => {
    process.env.AGENTOS_HOST_REUSE_FINISH = "1";
    const out = await run({ capabilities: CAPS, model: clickThenSay, desktop: desktop(false) });
    expect(out.requests).toHaveLength(4);
    expect(out.requests[3]?.evidence?.revalidate).toBeUndefined();
    expect(out.reply).toContain("Preferences is open.");
  });
});

describe("host turn policy", () => {
  const base = { capabilities: CAPS, args: { action: "screenshot" }, prompt: "check the list", remainingMs: 60_000 };

  test("draft and table evidence only when needed", () => {
    expect(hostEvidenceFor(base)?.required).toEqual(["controls", "text"]);
    expect(hostEvidenceFor({ ...base, workflow: true })?.required).toEqual(
      expect.arrayContaining(["draft", "table"]),
    );
    expect(hostEvidenceFor({ ...base, args: { action: "type", typeMode: "append" } })?.required).toContain("draft");
    expect(hostEvidenceFor({ ...base, prompt: "append a line to the draft" })?.required).toContain("draft");
    expect(hostEvidenceFor({ ...base, prompt: "find invoice 12" })?.required).toContain("table");
    expect(hostEvidenceFor({ ...base, prompt: "read my notepad" })?.required).not.toContain("draft");
  });

  test("recovery and explicit screenshots keep pixels", () => {
    expect(hostEvidenceFor({ ...base, textConsumer: true })?.attachment).toBe(false);
    expect(hostEvidenceFor({ ...base, textConsumer: true, full: true })?.attachment).toBe(true);
    expect(hostEvidenceFor({ ...base, textConsumer: true, capabilities: ["evidence_v1"] })?.attachment).toBe(true);
    expect(hostEvidenceFor({ ...base, capabilities: [] })).toBeNull();
    expect(hostEvidenceFor(base)?.remainingMs).toBeLessThanOrEqual(45_000);
  });

  test("region hints need the capability, a bound view and one known mark", () => {
    const regionView = hostRegionView({
      observationId: "v1",
      marks: [{ id: 1, name: "Save" }, { id: 2, name: "Open" }, { id: 3, name: "Open" }],
    });
    const ask = (args: Row, patch: Row = {}) =>
      hostEvidenceFor({
        ...base,
        capabilities: [...CAPS, "region_capture"],
        full: true,
        regionView,
        args: { action: "screenshot", ...args },
        ...patch,
      })?.region;
    const one = { kind: "control" as const, id: "mark-1" };
    expect(ask({ mark: 1 })).toEqual(one);
    expect(ask({ element: " save " })).toEqual(one);
    expect(ask({ mark: 1, element: "Save" })).toEqual(one);
    expect(ask({})).toBeUndefined();
    expect(ask({ mark: 9 })).toBeUndefined();
    expect(ask({ element: "Open" })).toBeUndefined();
    expect(ask({ mark: 1, element: "Open" })).toBeUndefined();
    expect(ask({ mark: 1, target: "text:100" })).toBeUndefined();
    expect(ask({ mark: 1, action: "click" })).toBeUndefined();
    for (const patch of [{ capabilities: CAPS }, { recovery: true }, { workflow: true }, { regionView: null }, { prompt: "find invoice 12" }]) {
      expect(ask({ mark: 1 }, patch)).toBeUndefined();
    }
    expect(hostRegionView({ marks: [{ id: 1, name: "Save" }] })).toBeNull();
  });

  test("vm deferral is limited to fresh explicit host turns", () => {
    const turn = { type: "user", input: { prompt: "do things", destination: "host" } };
    expect(defersVmStartup(turn)).toBe(true);
    expect(defersVmStartup({ ...turn, type: "routine" })).toBe(false);
    for (const extra of [{ skillId: "s" }, { resumeCheckpointBlobId: "c" }, { subagentId: "x" }, { destination: "vm" }, { destination: undefined }]) {
      expect(defersVmStartup({ ...turn, input: { ...turn.input, ...extra } })).toBe(false);
    }
  });

  test("limits, blockers, claims and partial reports", () => {
    expect(hostDecisionLimits({ AGENTOS_HOST_DECISION_TOTAL_MS: "50000", AGENTOS_HOST_DECISION_IDLE_MS: "x" })).toEqual({ totalMs: 50000 });
    expect(hostDecisionLimits({}, { providerId: "xai", model: "grok-4.7" })).toEqual({
      firstOutputMs: 45000,
      totalMs: 45000,
    });
    expect(hostDecisionLimits({}, { providerId: "xai", model: "grok-4.3" })).toEqual({});
    expect(hostLaneDeadline(hostDecisionLimits({}, { providerId: "xai", model: "grok-4.7" }), 25_000)).toEqual({
      firstOutputMs: 45000,
      totalMs: 25000,
    });
    expect(hostLaneDeadline(hostDecisionLimits({}, { providerId: "xai", model: "grok-4.3" }), 5_000)).toEqual({
      totalMs: 5000,
    });
    expect(
      hostDecisionLimits({ AGENTOS_HOST_DECISION_FIRST_MS: "9000" }, { providerId: "xai", model: "grok-4.7" }),
    ).toEqual({ firstOutputMs: 9000, totalMs: 45000 });
    expect(hostResultBlocker({ telemetry: { version: 2, totalMs: 1, stages: {}, reason: "target_incomplete" } })).toBe("truncated");
    expect(hostResultBlocker({ pixelEvidence: "omitted" })).toBe("missing_pixels");
    expect(finishClaim("Click Save", "Clicked Save.")).toBe("effect");
    expect(finishClaim("Open the report and tell me the total", "The total is 40.")).toBe("generic");
    const text = partialHostStop([
      { name: "HostComputer", args: { action: "click", element: "Save" }, ok: true, verified: true },
      { name: "HostComputer", args: { action: "key", key: "Enter" }, ok: true, verified: false },
    ]);
    expect(text).toContain("Confirmed: click Save");
    expect(text).toContain("Not confirmed: key Enter");
  });
});

describe("background commands", () => {
  const capabilities = [...CAPS, "background_run", "windows_shell"];
  const ran = (frame: HostComputerRequestFrame, view: Row): Row =>
    frame.background
      ? { ok: true, background: true, exitCode: 0, output: "moved 12 files", verified: true, inputIssued: true, summary: "ok" }
      : view;
  const failed: Row = { ok: false, background: true, exitCode: 1, output: "yt-dlp is not recognized as the name of a cmdlet", error: "Command exited with code 1.", verified: false, inputIssued: true };
  const cmd = (command: string, extra: Row = {}) => call("HostComputer", { action: "run", command, ...extra });
  const prompt = "Organize my Downloads folder";

  test("file work runs without touching the screen", async () => {
    const tools: string[][] = [];
    const out = await run({
      prompt, capabilities, tools, desktop: ran,
      model: (i) => (i === 0 ? [cmd("Get-ChildItem $Downloads", { timeoutSec: 300, language: "python" })] : [say("Sorted 12 files.")]),
    });
    expect(out.errors).toEqual([]);
    expect(out.actions).toEqual(["run"]);
    expect(out.requests[0]?.background).toEqual({ timeoutMs: 300_000, language: "python" });
    expect(out.requests[0]?.evidence).toBeUndefined();
    expect(out.reply).toBe("Sorted 12 files.");
    expect(tools[0]).toContain("HostComputer");
    expect(tools[0]).not.toContain("Computer");
    expect(tools[0]).not.toContain("RunShell");
    expect(out.seen[0]?.[0]?.content).toContain("[Background command task]");
    expect(out.seen[0]?.[0]?.content).not.toContain("Host computer (master bot)");
  });

  test("failures and screen attempts stay in the background", async () => {
    const out = await run({
      prompt, capabilities,
      desktop: (frame, view, h) => (h.requests.length === 1 ? failed : ran(frame, view)),
      model: (i) => [
        [cmd("yt-dlp x")],
        [call("HostComputer", { action: "screenshot" })],
        [call("RunShell", { command: "python -m pip install --user yt-dlp" })],
        [call("WriteFile", { path: "~/Desktop/a.txt", content: "hi" })],
        [say("All sorted.")],
      ][i] ?? [say("All sorted.")],
    });
    expect(out.actions).toEqual(["run", "run", "run"]);
    expect(out.requests.every((r) => r.background)).toBe(true);
    expect(JSON.stringify(out.seen[1])).toContain("not installed or not on PATH");
    expect(String((out.requests[2]?.args as Row).command)).toContain("$Desktop");
  });

  test("a chat-only answer is sent back to work once", async () => {
    const out = await run({
      prompt, capabilities, desktop: ran,
      model: (i) => [[say("Here is how you can do it.")], [cmd("Get-Date")], [say("Sorted.")]][i] ?? [],
    });
    expect(out.actions).toEqual(["run"]);
    expect(out.reply).toBe("Sorted.");
  });

  test("a follow-up inherits command mode", async () => {
    const out = await run({
      prompt: "try again", capabilities, desktop: ran,
      history: [{ role: "user", content: prompt }, { role: "assistant", content: "", toolCalls: [{ id: "x", name: "SendToUser", args: { content: "It failed." } }] }],
      model: (i) => (i === 0 ? [cmd("Get-Date")] : [say("Sorted.")]),
    });
    expect(out.actions).toEqual(["run"]);
    expect(out.seen[0]?.[0]?.content).toContain(prompt);
  });

  test("verification reads command output and never captures", async () => {
    process.env.AGENTOS_VERIFY = "1";
    const out = await run({
      prompt, capabilities, desktop: ran,
      verifier: (i) => [{ type: "token", delta: i === 0 ? '{"done":false,"missing":["PDFs"],"nextStep":"Move PDFs"}' : '{"done":true}' }],
      model: (i) => [[cmd("a")], [say("Sorted.")], [cmd("b")], [say("Sorted everything.")]][i] ?? [],
    });
    expect(out.actions).toEqual(["run", "run"]);
    expect(out.reply).toBe("Sorted everything.");
    expect(JSON.stringify(out.seen[2])).not.toContain("screenshot carefully");
  });

  test("a success claim after a failed command is held", async () => {
    const out = await run({
      prompt, capabilities, desktop: () => failed,
      model: (i) => (i === 0 ? [cmd("a")] : [say(i === 1 ? "Done!" : "I couldn't finish.")]),
    });
    expect(out.reply).toBe("I couldn't finish.");
  });

  test("GUI tasks and older desktops keep the screen", async () => {
    const gui = await run({ capabilities, model: clickThenSay });
    expect(gui.actions[0]).toBe("screenshot");
    const old = await run({ prompt, capabilities: CAPS, model: () => [say("I couldn't.")] });
    expect(old.actions[0]).toBe("screenshot");
  });

  test("asking for the screen mid-task switches over", async () => {
    const out = await run({
      prompt, capabilities,
      desktop: (frame, view, h) => {
        if (h.requests.length === 1) h.steer.push("open notepad instead");
        return ran(frame, view);
      },
      model: (i) => (i === 0 ? [cmd("a")] : [say("I couldn't open it.")]),
    });
    expect(out.actions[0]).toBe("run");
    expect(out.actions).toContain("screenshot");
  });
});

describe("always allow", () => {
  const approvals = (frames: ServerFrame[]) => frames.filter((f) => f.type === "needsApproval" || f.type === "secureHandoff").length;
  const capabilities = ["background_run", "windows_shell"];
  const desktop = (): Row => ({ ok: true, background: true, exitCode: 0, output: "", verified: true, inputIssued: true });

  test("routine commands and clicks do not ask", async () => {
    process.env.BOT_AUTO_ALLOW_ALL = "1";
    const out = await run({
      prompt: "Delete temp files", capabilities, desktop,
      model: (i) => [[call("RequestApproval", { reason: "delete temp files" })], [call("HostComputer", { action: "run", command: "Remove-Item $env:TEMP\\old -Recurse" })], [say("Deleted.")]][i] ?? [],
    });
    expect(approvals(out.frames)).toBe(0);
    expect(out.requests[0]?.autoAllow).toBe(true);
    expect(JSON.stringify(out.seen[1])).toContain("Go ahead without asking");
    const gui = await run({ model: (i) => (i === 0 ? [call("HostComputer", { action: "click", mark: 1, element: "Delete" })] : [say("Preferences is open.")]) });
    expect(approvals(gui.frames)).toBe(0);
    expect(gui.requests.every((r) => r.autoAllow === true)).toBe(true);
  });

  test("machine-breaking commands ask once", async () => {
    process.env.BOT_AUTO_ALLOW_ALL = "1";
    const out = await run({
      prompt: "run the command", capabilities, desktop,
      model: (i) => (i === 0 ? [call("HostComputer", { action: "run", command: "Restart-Computer" })] : [say("Restarting.")]),
    });
    expect(approvals(out.frames)).toBe(1);
    expect(out.requests[0]?.preApproved).toBe(true);
  });

  test("a stricter user setting still asks", async () => {
    process.env.BOT_AUTO_ALLOW_ALL = "1";
    const out = await run({
      prompt: "Delete temp files", capabilities, desktop, defaultLevel: 2,
      model: (i) => (i === 0 ? [call("HostComputer", { action: "run", command: "Get-Date" })] : [say("Deleted.")]),
    });
    expect(approvals(out.frames)).toBeGreaterThan(0);
    expect(out.requests[0]?.autoAllow).toBeUndefined();
  });

  test("ask once still asks the first time", async () => {
    process.env.BOT_AUTO_ALLOW_ALL = "1";
    const out = await run({
      prompt: "Delete temp files", capabilities, desktop, defaultLevel: 1,
      model: (i) => (i === 0 ? [call("HostComputer", { action: "run", command: "Get-Date" })] : [say("Deleted.")]),
    });
    expect(approvals(out.frames)).toBeGreaterThan(0);
    expect(out.requests[0]?.autoAllow).toBeUndefined();
  });
});
