/** Offline exercise of the actual turn loop, permission checks and desktop result transport. */
import assert from "node:assert/strict";
import { createTurnRunShell, type RunContext } from "../packages/box-host/src/runner.ts";
import { encodeHostResult } from "../packages/box-host/src/host-evidence.ts";
import {
  mergeMarks,
  readScreenText,
  type HostMarkBox,
} from "../packages/desktop/src/host-marks.ts";
import { buildHostObservation } from "../packages/desktop/src/host-observation.ts";

export function fixtureView(id: string, title = "Library", duplicate = false) {
  const boxes: HostMarkBox[] = [
    { name: "Settings", role: "Button", source: "uia", left: 42, top: 70, w: 90, h: 25 },
    { name: "Invoice 0180", source: "ocr", left: 50, top: 143, w: 100, h: 25 },
    { name: "$1,230.40", source: "ocr", left: 320, top: 143, w: 120, h: 25 },
    { name: "Next row", source: "ocr", left: 50, top: 188, w: 100, h: 25 },
  ];
  if (duplicate) boxes.push({ ...boxes[0]!, top: 380 });
  const marks = mergeMarks(boxes);
  const screenText = readScreenText(boxes);
  const observation = buildHostObservation({
    runId: "run",
    observationId: id,
    machineId: "fixture",
    displayId: "1",
    capturedAt: Date.now(),
    frontWindow: title,
    captureId: "capture-" + id,
    scaleX: 1,
    scaleY: 1,
    scaleFactor: 1,
    width: 1024,
    height: 768,
    bounds: { x: 0, y: 0, width: 1024, height: 768 },
    marks,
    screenText,
    maskVersion: 1,
  });
  return {
    ok: true,
    taskRevision: 1,
    observationId: id,
    inputIssued: false,
    observation,
    frontWindow: title,
    screenText,
    marks,
  };
}

/** What a desktop with `semantic_read` returns for a title-only request. */
export function fixtureTitle(id: string, title = "Library") {
  return {
    ok: true,
    taskRevision: 1,
    observationId: id,
    inputIssued: false,
    frontWindow: title,
    imageOmitted: true,
    pixelEvidence: "omitted",
    identity: { window: "fixture-window", epoch: 1 },
  };
}

type Options = {
  semanticTitle?: boolean;
  duplicate?: boolean;
  unverified?: boolean;
  denyClick?: boolean;
  destination?: "vm" | "chat" | "host";
};

export async function simulateHostTurn(prompt: string, options: Options = {}) {
  const actions: string[] = [];
  const replies: string[] = [];
  const errors: string[] = [];
  let settled = false;
  let modelCalls = 0;
  let approvals = 0;
  const turn = { type: "user", input: { prompt, destination: options.destination ?? "host" } };
  const db = {
    select: () => ({ from: () => ({ where: () => Object.assign([], { limit: () => [turn] }) }) }),
    update: () => ({ set: () => ({ where: () => undefined }) }),
    insert: () => ({ values: () => undefined }),
    transaction: async (work: (tx: unknown) => Promise<void>) => work(db),
  };
  const store = new Map<string, string>();
  store.set(
    "host-control:account",
    JSON.stringify({
      enabled: true,
      masterBotId: "bot",
      machineId: "fixture",
      updatedAt: Date.now(),
      helper: "running",
      executionMode: "protected_pc",
    }),
  );
  const ctx = {
    botId: "bot",
    accountId: "account",
    agentId: "bot",
    runId: "run",
    turnId: "turn",
    runGeneration: 1,
    vmId: null,
    browser: null,
    stepBudget: 6,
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
        defaultLevel: 0,
        autoReviewRules: options.denyClick
          ? [{ actionPattern: "^HostComputer$", mode: "require" }]
          : [],
      },
    },
    db,
    redis: {
      get: (key: string) => store.get(key) ?? null,
      set: (key: string, value: string) => store.set(key, value),
      del: (key: string) => store.delete(key),
      llen: () => 0,
      lpop: () => null,
    },
    blob: {
      conversationKey: (...keys: string[]) => keys.join("/"),
      get: () => null,
      put: () => {},
    },
    session: {
      purpose: "chat",
      providerId: "offline",
      async *streamComplete() {
        modelCalls++;
        yield { type: "token", delta: "Offline fallback" };
      },
    },
    send(frame: Parameters<RunContext["send"]>[0]) {
      if (frame.type === "error") errors.push(frame.message);
      if (frame.type === "settled") settled = true;
      if (frame.type === "message") replies.push(frame.content);
      if (frame.type === "needsApproval") {
        approvals++;
        store.set(
          "approval:run:" + frame.actionId,
          options.denyClick && actions.length ? "deny" : "allow_once",
        );
      }
      if (frame.type !== "hostComputerRequest") return;
      const args = frame.args as Record<string, unknown>;
      const action = String(args.action);
      if (action === "click" || action === "scroll") assert.equal(frame.observationId, "view-1");
      if (action === "click") {
        assert.equal(args.mark, 1);
        assert.equal(args.element, "Settings");
      }
      actions.push(action);
      const title =
        action === "launch" ? "Untitled - Notepad" : action === "click" ? "Preferences" : "Library";
      const view = fixtureView("view-" + actions.length, title, options.duplicate);
      const result =
        action === "screenshot"
          ? options.semanticTitle
            ? fixtureTitle(view.observationId, title)
            : view
          : { ...view, inputIssued: true, verified: !options.unverified };
      store.set(
        "host-computer-result:run:" + frame.actionId,
        encodeHostResult({
          type: "hostComputerResult",
          runId: "run",
          actionId: frame.actionId,
          ok: true,
          result,
          observationId: view.observationId,
          taskRevision: frame.taskRevision,
        }),
      );
    },
  } as unknown as RunContext;
  const start = performance.now();
  await createTurnRunShell(ctx);
  const ms = performance.now() - start;
  assert.deepEqual(errors, []);
  assert.ok(settled, "Turn did not settle");
  return { prompt, modelCalls, actions, approvals, reply: replies.join("\n"), ms };
}

export const examples = [
  ["Read this screen", ["screenshot"], "$1,230.40"],
  ["Which window is active?", ["screenshot"], "Library"],
  ["Scroll down", ["screenshot", "scroll"], "Scrolled down."],
  ["Click Settings", ["screenshot", "click"], "Clicked"],
  ["Open Notepad", ["launch"], "Notepad is in front."],
] as const;

if (import.meta.main) {
  const results = [];
  for (const [prompt, expected, evidence] of examples) {
    const run = await simulateHostTurn(prompt);
    assert.equal(run.modelCalls, 0);
    assert.deepEqual(run.actions, expected);
    assert.ok(run.reply.includes(evidence), run.reply);
    results.push({
      prompt,
      modelCalls: run.modelCalls,
      desktopRequests: run.actions.join(" → "),
      ms: run.ms.toFixed(2),
    });
  }
  console.log(
    "Offline turn loop with simulated desktop and in-memory storage. Times exclude real capture and input.",
  );
  console.table(results);
}
