import { expect, mock, test } from "bun:test";
import { MissingApiKeyError } from "@agentos/inference";
import { type Observation, type ServerFrame, bots, turns } from "@agentos/shared";
import { encodeHostResult } from "./host-evidence.ts";
import { hostTimingFor } from "./host-timing.ts";
import { type WorkerDeps, drainAgent } from "./worker.ts";

test("drainAgent reads a protected PC screen without provisioning a VM or constructing a provider session", async () => {
  const botId = crypto.randomUUID();
  const accountId = crypto.randomUUID();
  const runId = crypto.randomUUID();
  const turnId = crypto.randomUUID();
  const bot = {
    id: botId,
    accountId,
    name: "Offline PC",
    role: "main",
    systemPrompt: "",
    profileText: "",
    tools: [],
    skills: [],
    hostMaster: true,
    localMachineAccess: "always_allow",
    memorySettings: {},
    approvalSettings: { defaultLevel: 0, autoReviewRules: [] },
    inferenceSettings: { providerId: "colab-fast" },
  };
  const turn = {
    id: turnId,
    botId,
    runId,
    type: "user",
    state: "pending",
    input: { prompt: "Read this screen", destination: "host", attachments: [] },
  };
  const db = {
    select: () => ({
      from: (table: unknown) => ({
        where: () => {
          const rows = table === bots ? [bot] : table === turns ? [turn] : [];
          return Object.assign(rows, { limit: () => rows.slice(0, 1) });
        },
      }),
    }),
    update: (table: unknown) => ({
      set: (patch: object) => ({
        where: async () => {
          if (table === turns) Object.assign(turn, patch);
        },
      }),
    }),
    insert: () => ({ values: async () => undefined }),
    transaction: async (work: (tx: unknown) => Promise<void>) => work(db),
  };
  const queue = [JSON.stringify({ botId, accountId, turnId, runId })];
  const store = new Map<string, string>();
  store.set(
    `host-control:${accountId}`,
    JSON.stringify({
      enabled: true,
      masterBotId: botId,
      machineId: "test-pc",
      updatedAt: Date.now(),
      helper: "running",
      executionMode: "protected_pc",
    }),
  );
  const redis = {
    get: async (key: string) => store.get(key) ?? null,
    set: async (key: string, value: string) => {
      store.set(key, value);
      return "OK";
    },
    del: async (key: string) => Number(store.delete(key)),
    eval: async (_script: string, _keys: number, key: string, token: string) =>
      Number(store.get(key) === token && store.delete(key)),
    zpopmin: async (key: string) => {
      const job = key === `queue:${botId}:user` ? queue.shift() : undefined;
      return job ? [job, "1"] : [];
    },
    zcard: async () => queue.length,
    llen: async () => 0,
    lpop: async () => null,
  };
  const createSession = mock(() => {
    throw new MissingApiKeyError("colab-fast", ["COLAB_FAST_API_KEY"]);
  });
  const provisionVM = mock(async () => {
    throw new Error("Unexpected VM provisioning");
  });
  const deps: WorkerDeps = {
    db: db as unknown as WorkerDeps["db"],
    redis: redis as unknown as WorkerDeps["redis"],
    blob: {
      conversationKey: (...parts: string[]) => parts.join("/"),
      get: async () => null,
      put: async () => undefined,
    } as unknown as WorkerDeps["blob"],
    providers: [{ id: "colab-fast", createSession }],
    vm: { provisionVM } as unknown as WorkerDeps["vm"],
    accountVms: new Map(),
  };

  const frames: ServerFrame[] = [];
  const screenText = "Fresh document 7361";
  const send = (frame: ServerFrame) => {
    frames.push(frame);
    if (frame.type === "needsApproval") {
      store.set(`approval:${runId}:${frame.actionId}`, "allow_once");
    }
    if (frame.type !== "hostComputerRequest") return;
    const observation: Observation = {
      version: 2,
      runId,
      observationId: "fresh-view",
      captureId: "fresh-capture",
      capturedAt: Date.now(),
      surface: "host",
      machine: { kind: "machine", id: "test-pc" },
      display: { id: "main", scaleFactor: 1 },
      window: { id: "editor", title: "Editor" },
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
    store.set(
      `host-computer-result:${runId}:${frame.actionId}`,
      encodeHostResult({
        type: "hostComputerResult",
        actionId: frame.actionId,
        runId,
        ok: true,
        observation,
        observationId: observation.observationId,
        taskRevision: frame.taskRevision,
        result: { ok: true, inputIssued: false, frontWindow: "Editor", screenText },
      }),
    );
  };
  const previous = process.env.AGENTOS_FAST_HOST;
  try {
    process.env.AGENTOS_FAST_HOST = "1";
    await drainAgent(botId, deps, send);
  } finally {
    if (previous === undefined) Reflect.deleteProperty(process.env, "AGENTOS_FAST_HOST");
    else process.env.AGENTOS_FAST_HOST = previous;
  }

  expect(provisionVM).not.toHaveBeenCalled();
  expect(createSession).not.toHaveBeenCalled();
  expect(frames.filter((frame) => frame.type === "error")).toEqual([]);
  const requests = frames.filter((frame) => frame.type === "hostComputerRequest");
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    runId,
    machineId: "test-pc",
    args: { action: "screenshot" },
  });
  expect(frames.find((frame) => frame.type === "message")?.content).toContain(screenText);
  expect(frames.filter((frame) => frame.type === "settled")).toHaveLength(1);
  expect(turn.state).toBe("settled");
});

async function drain(options: {
  prompt?: string;
  input?: Record<string, unknown>;
  grant?: Record<string, unknown>;
  score?: number;
  vm?: () => Promise<never>;
}) {
  const botId = crypto.randomUUID();
  const accountId = crypto.randomUUID();
  const runId = crypto.randomUUID();
  const turnId = crypto.randomUUID();
  const bot = {
    id: botId,
    accountId,
    name: "Offline PC",
    role: "main",
    systemPrompt: "",
    profileText: "",
    tools: [],
    skills: [],
    hostMaster: true,
    localMachineAccess: "always_allow",
    memorySettings: {},
    approvalSettings: { defaultLevel: 0, autoReviewRules: [] },
    inferenceSettings: { providerId: "mock" },
  };
  const turn = {
    id: turnId,
    botId,
    runId,
    type: "user",
    state: "pending",
    input: {
      prompt: options.prompt ?? "Rearrange the panels in this editor and compare them",
      destination: "host",
      attachments: [],
      ...options.input,
    },
  };
  const db = {
    select: () => ({
      from: (table: unknown) => ({
        where: () => {
          const rows = table === bots ? [bot] : table === turns ? [turn] : [];
          return Object.assign(rows, { limit: () => rows.slice(0, 1) });
        },
      }),
    }),
    update: (table: unknown) => ({
      set: (patch: object) => ({
        where: async () => {
          if (table === turns) Object.assign(turn, patch);
        },
      }),
    }),
    insert: () => ({ values: async () => undefined }),
    transaction: async (work: (tx: unknown) => Promise<void>) => work(db),
  };
  const queue = [JSON.stringify({ botId, accountId, turnId, runId })];
  const store = new Map<string, string>();
  store.set(
    `host-control:${accountId}`,
    JSON.stringify({
      enabled: true,
      masterBotId: botId,
      machineId: "test-pc",
      updatedAt: Date.now(),
      helper: "running",
      executionMode: "protected_pc",
      ...options.grant,
    }),
  );
  const redis = {
    get: async (key: string) => store.get(key) ?? null,
    set: async (key: string, value: string) => {
      store.set(key, value);
      return "OK";
    },
    del: async (key: string) => Number(store.delete(key)),
    eval: async (_script: string, _keys: number, key: string, token: string) =>
      Number(store.get(key) === token && store.delete(key)),
    zpopmin: async (key: string) => {
      const job = key === `queue:${botId}:user` ? queue.shift() : undefined;
      return job ? [job, String(options.score ?? 1)] : [];
    },
    zcard: async () => queue.length,
    llen: async () => 0,
    lpop: async () => null,
  };
  const createSession = mock((purpose: string) => ({
    purpose,
    providerId: "mock",
    async *streamComplete() {
      yield {
        type: "toolCall",
        toolCall: {
          id: crypto.randomUUID(),
          name: "SendToUser",
          args: { content: "I couldn't rearrange the panels.", endTurn: true },
        },
      };
    },
  }));
  const provisionVM = mock(
    options.vm ??
      (async () => {
        queue.length = 0;
        throw new Error("VM unavailable");
      }),
  );
  const deps: WorkerDeps = {
    db: db as unknown as WorkerDeps["db"],
    redis: redis as unknown as WorkerDeps["redis"],
    blob: {
      conversationKey: (...parts: string[]) => parts.join("/"),
      get: async () => null,
      put: async () => undefined,
    } as unknown as WorkerDeps["blob"],
    providers: [{ id: "mock", createSession } as never],
    vm: { provisionVM } as unknown as WorkerDeps["vm"],
    accountVms: new Map(),
  };
  const frames: ServerFrame[] = [];
  let views = 0;
  const send = (frame: ServerFrame) => {
    frames.push(frame);
    if (frame.type === "needsApproval") store.set(`approval:${runId}:${frame.actionId}`, "allow_once");
    if (frame.type !== "hostComputerRequest") return;
    views += 1;
    store.set(
      `host-computer-result:${runId}:${frame.actionId}`,
      encodeHostResult({
        type: "hostComputerResult",
        actionId: frame.actionId,
        runId,
        ok: true,
        observationId: `view-${views}`,
        taskRevision: frame.taskRevision,
        result: { ok: true, inputIssued: false, frontWindow: "Editor", screenText: "Panels" },
      }),
    );
  };
  const env = { ...process.env };
  Object.assign(process.env, {
    AGENTOS_FAST_HOST: "1",
    AGENTOS_INTENT: "0",
    AGENTOS_VERIFY: "0",
    AGENTOS_LOCAL_HOST_MODEL: "off",
  });
  try {
    await drainAgent(botId, deps, send);
  } finally {
    for (const key of ["AGENTOS_FAST_HOST", "AGENTOS_INTENT", "AGENTOS_VERIFY", "AGENTOS_LOCAL_HOST_MODEL"]) {
      if (env[key] === undefined) Reflect.deleteProperty(process.env, key);
      else process.env[key] = env[key];
    }
  }
  return { frames, turn, createSession, provisionVM, views, runId };
}

test("an explicit host-only turn runs on the main session while the VM is unavailable", async () => {
  const out = await drain({ score: Date.now() - 250 });
  expect(out.provisionVM).not.toHaveBeenCalled();
  expect(out.createSession).toHaveBeenCalled();
  expect(out.views).toBeGreaterThan(0);
  expect(out.frames.filter((frame) => frame.type === "error")).toEqual([]);
  const settled = out.frames.find((frame) => frame.type === "settled");
  expect(settled?.timings?.turn?.queueMs).toBeGreaterThanOrEqual(250);
  expect(settled?.timings?.turn?.spans[0]?.stage).toBeDefined();
  expect(hostTimingFor(out.runId)).toBeUndefined();
});

test("VM startup is unchanged without an explicit host destination or a current grant", async () => {
  for (const options of [
    { input: { destination: "vm" } },
    { input: { destination: undefined }, prompt: "Rearrange the panels on my computer" },
    { input: { skillId: "skill-1" } },
    { input: { resumeCheckpointBlobId: "blob-1" } },
    { grant: { enabled: false } },
    { grant: { updatedAt: Date.now() - 86_400_000 } },
  ]) {
    const out = await drain(options);
    expect(out.provisionVM).toHaveBeenCalledTimes(1);
    expect(out.views).toBe(0);
    expect(hostTimingFor(out.runId)).toBeUndefined();
  }
});