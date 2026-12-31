#!/usr/bin/env bun
/**
 * Synthetic computer-control decision probe for a strict xAI pin.
 * Uses the product fast-lane prompt and the HostComputer tool.
 * Records model identity, timing and whether a usable action was returned.
 * Never prints credentials, prompts, screenshots or reply text.
 *
 *   bun --env-file=.env bench/pc-driver-tool-probe.ts
 */
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import type { ModelMessage } from "../packages/shared/src/types/messages.ts";
import {
  createRoleFallbackSession,
  type InferenceSession,
  type InferenceTool,
} from "../packages/inference/src/index.ts";
import { resolveProviders } from "../packages/box-host/src/providers.ts";
import { FAST_HOST_SYSTEM, parseLaneReply } from "../packages/box-host/src/fast-host-lane.ts";
import { HOST_TASK_NUDGE } from "../packages/box-host/src/desktop-nudge.ts";
import { HOST_COMPUTER_DESCRIPTION, HOST_COMPUTER_PARAMETERS } from "../packages/tools/src/host-schema.ts";

const OUT = "bench/results/pc-driver-tool-probe.json";
const TIMEOUT_MS = 45_000;

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(Buffer.from(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** 32x32 image with a light field and a dark bar. Large enough for xAI vision. */
function syntheticPng(): string {
  const width = 32;
  const height = 32;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const i = row + 1 + x * 3;
      const bar = y >= 12 && y <= 18;
      raw[i] = bar ? 20 : 240;
      raw[i + 1] = bar ? 20 : 240;
      raw[i + 2] = bar ? 20 : 240;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", new Uint8Array()),
  ]);
  return png.toString("base64");
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "unknown";
  }
}

function requestModel(body: unknown): string | null {
  if (typeof body !== "string" || !body) return null;
  try {
    const parsed = JSON.parse(body) as { model?: unknown };
    return typeof parsed.model === "string" ? parsed.model : null;
  } catch {
    return null;
  }
}

function responseModel(text: string): string | null {
  const match = text.match(/"model"\s*:\s*"([^"]+)"/);
  return match?.[1] ?? null;
}

interface WireCall {
  host: string;
  requestModel: string | null;
  status: number | null;
  responseModel: string | null;
  ms: number;
  error?: string;
}

const calls: WireCall[] = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const started = Date.now();
  const record: WireCall = {
    host: hostOf(url),
    requestModel: requestModel(init?.body),
    status: null,
    responseModel: null,
    ms: 0,
  };
  calls.push(record);
  try {
    const response = await originalFetch(input, init);
    record.status = response.status;
    const copy = response.clone();
    const text = await copy.text();
    record.responseModel = responseModel(text);
    record.ms = Date.now() - started;
    return response;
  } catch (error) {
    record.ms = Date.now() - started;
    record.error = error instanceof Error ? error.name : "error";
    throw error;
  }
}) as typeof fetch;

const hostTool: InferenceTool = {
  name: "HostComputer",
  description: HOST_COMPUTER_DESCRIPTION,
  parameters: HOST_COMPUTER_PARAMETERS,
};

const LANE_USER = [
  "Task: Type hello into the Notepad text area.",
  "Steps so far:\nnone",
  "Front window: Notepad",
  "Controls:\n1 Edit Text editor",
  "Screen text:\nUntitled - Notepad",
].join("\n\n");

async function drain(
  session: InferenceSession,
  messages: ModelMessage[],
  tools: InferenceTool[] | undefined,
): Promise<{
  ok: boolean;
  ms: number;
  firstUsableMs: number | null;
  textChars: number;
  reasoningChars: number;
  tool: string | null;
  action: string | null;
  argKeys: string[];
  batchActions: string[];
  typedHello: boolean;
  laneAction: string | null;
  laneTypedHello: boolean;
  answeredBy: string | null;
  answeredModel: string | null;
  error?: string;
}> {
  const started = Date.now();
  let firstUsableMs: number | null = null;
  let text = "";
  let reasoningChars = 0;
  let tool: string | null = null;
  let action: string | null = null;
  let argKeys: string[] = [];
  let batchActions: string[] = [];
  let typedHello = false;
  const noteArgs = (args: Record<string, unknown> | undefined) => {
    if (!args) return;
    argKeys = Object.keys(args).sort();
    action = typeof args.action === "string" ? args.action : null;
    batchActions = Array.isArray(args.actions)
      ? args.actions.flatMap((item) =>
          item && typeof item === "object" && typeof (item as { action?: unknown }).action === "string"
            ? [(item as { action: string }).action]
            : [],
        )
      : [];
    const batchHello = Array.isArray(args.actions)
      ? args.actions.some(
          (item) =>
            item &&
            typeof item === "object" &&
            (item as { action?: unknown }).action === "type" &&
            (item as { text?: unknown }).text === "hello",
        )
      : false;
    typedHello = (action === "type" && args.text === "hello") || batchHello;
  };
  try {
    for await (const event of session.streamComplete(messages, tools, AbortSignal.timeout(TIMEOUT_MS))) {
      if (event.type === "reasoning") reasoningChars += event.delta.length;
      if (event.type === "token") {
        if (firstUsableMs == null && event.delta.trim()) firstUsableMs = Date.now() - started;
        text += event.delta;
      }
      if (event.type === "toolCall") {
        if (firstUsableMs == null) firstUsableMs = Date.now() - started;
        tool = event.toolCall.name;
        noteArgs(event.toolCall.args);
      }
    }
    const lane = parseLaneReply(text);
    const laneAction = typeof lane?.args.action === "string" ? lane.args.action : null;
    const laneTypedHello = laneAction === "type" && lane?.args.text === "hello";
    return {
      ok: true,
      ms: Date.now() - started,
      firstUsableMs,
      textChars: text.length,
      reasoningChars,
      tool,
      action,
      argKeys,
      batchActions,
      typedHello,
      laneAction,
      laneTypedHello,
      answeredBy:
        "lastAnsweredBy" in session
          ? ((session as { lastAnsweredBy: string | null }).lastAnsweredBy ?? null)
          : session.providerId,
      answeredModel:
        "lastAnsweredSession" in session
          ? ((session as { lastAnsweredSession: { model?: string } | null }).lastAnsweredSession?.model ?? null)
          : (session.model ?? null),
    };
  } catch (error) {
    return {
      ok: false,
      ms: Date.now() - started,
      firstUsableMs,
      textChars: text.length,
      reasoningChars,
      tool,
      action,
      argKeys,
      batchActions,
      typedHello,
      laneAction: null,
      laneTypedHello: false,
      answeredBy: null,
      answeredModel: null,
      error: error instanceof Error ? error.name : "error",
    };
  }
}

function sessionFor(model: string) {
  return createRoleFallbackSession("executor", resolveProviders(), undefined, false, {
    pinnedProviderId: "xai",
    pinnedModel: model,
  });
}

const image = syntheticPng();
const plannerMessages: ModelMessage[] = [
  {
    role: "system",
    content: "This turn is the user's real PC. Call HostComputer. Do not answer in text.",
  },
  {
    role: "user",
    content: "Notepad is open. The text area is empty. Type the word hello into the text area.",
    images: [{ mediaType: "image/png", data: image }],
  },
];

const samples: Record<string, unknown> = {};
samples.grok47Lane = await drain(
  sessionFor("grok-4.7"),
  [
    { role: "system", content: FAST_HOST_SYSTEM },
    { role: "user", content: LANE_USER },
  ],
  undefined,
);
samples.grok47Planner = await drain(sessionFor("grok-4.7"), plannerMessages, [hostTool]);
samples.grok47PlannerText = await drain(
  sessionFor("grok-4.7"),
  plannerMessages.map((message) => ({ role: message.role, content: message.content })),
  [hostTool],
);
const planner = samples.grok47Planner as { tool?: string | null; ok?: boolean };
if (planner.ok && !planner.tool) {
  samples.grok47PlannerNudge = await drain(
    sessionFor("grok-4.7"),
    [
      ...plannerMessages,
      { role: "assistant", content: "I can type hello into Notepad." },
      { role: "user", content: HOST_TASK_NUDGE },
    ],
    [hostTool],
  );
}
samples.grok43PlannerComparison = await drain(sessionFor("grok-4.3"), plannerMessages, [hostTool]);

const unintended = calls.filter((call) => call.host !== "api.x.ai");
const report = {
  recordedAt: new Date().toISOString(),
  note: "Synthetic prompts only. No desktop input. grok-4.3 is a comparison sample and is not a routing fallback.",
  keyPresent: Boolean(process.env.XAI_API_KEY),
  samples,
  wire: calls,
  unintendedHosts: unintended.map((call) => call.host),
  grok47UsableAction:
    (samples.grok47Lane as { laneAction?: string | null }).laneAction != null ||
    (samples.grok47Planner as { tool?: string | null }).tool === "HostComputer" ||
    (samples.grok47PlannerText as { tool?: string | null }).tool === "HostComputer" ||
    (samples.grok47PlannerNudge as { tool?: string | null } | undefined)?.tool === "HostComputer",
  grok47TypedHello:
    (samples.grok47Lane as { laneTypedHello?: boolean }).laneTypedHello === true ||
    (samples.grok47Planner as { typedHello?: boolean }).typedHello === true ||
    (samples.grok47PlannerText as { typedHello?: boolean }).typedHello === true ||
    (samples.grok47PlannerNudge as { typedHello?: boolean } | undefined)?.typedHello === true,
};
writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
console.log(
  JSON.stringify({
    out: OUT,
    grok47UsableAction: report.grok47UsableAction,
    grok47TypedHello: report.grok47TypedHello,
    lane: (samples.grok47Lane as { laneAction?: string | null }).laneAction ?? null,
    plannerAction: (samples.grok47Planner as { action?: string | null }).action ?? null,
    plannerTextAction: (samples.grok47PlannerText as { action?: string | null }).action ?? null,
    plannerTextTyped: (samples.grok47PlannerText as { typedHello?: boolean }).typedHello ?? false,
    plannerTool: (samples.grok47Planner as { tool?: string | null }).tool ?? null,
    nudgeTool: (samples.grok47PlannerNudge as { tool?: string | null } | undefined)?.tool ?? null,
    comparisonTool: (samples.grok43PlannerComparison as { tool?: string | null }).tool ?? null,
    comparisonAction: (samples.grok43PlannerComparison as { action?: string | null }).action ?? null,
    unintendedHosts: report.unintendedHosts,
  }),
);
