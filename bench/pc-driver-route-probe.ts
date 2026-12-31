#!/usr/bin/env bun
/**
 * Synthetic routing proof for a strict xAI / grok-4.7 pin.
 * Records request and response model identity only. Never prints credentials,
 * prompts, screenshots, or typed values.
 *
 *   bun bench/pc-driver-route-probe.ts
 */
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { z } from "../packages/inference/node_modules/zod/index.js";
import {
  createRoleFallbackSession,
  resolveRoleRoute,
  type InferenceSession,
} from "../packages/inference/src/index.ts";
import { resolveProviders } from "../packages/box-host/src/providers.ts";

const PIN = { pinnedProviderId: "xai", pinnedModel: "grok-4.7" };
const OUT = "bench/results/pc-driver-route-probe.json";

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

/** 32x32 solid image. xAI rejects images under 8x8 or 512 pixels. */
function syntheticPng(): string {
  const width = 32;
  const height = 32;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const i = row + 1 + x * 3;
      raw[i] = 32;
      raw[i + 1] = 96;
      raw[i + 2] = 180;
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

function modelFromBody(body: unknown): string | null {
  return requestShape(body).model;
}

function requestShape(body: unknown): {
  model: string | null;
  reasoningEffort: string | null;
  toolCount: number;
  imageParts: number;
  stream: boolean;
} {
  const empty = { model: null, reasoningEffort: null, toolCount: 0, imageParts: 0, stream: false };
  if (typeof body !== "string" || !body) return empty;
  try {
    const parsed = JSON.parse(body) as {
      model?: unknown;
      reasoning_effort?: unknown;
      tools?: unknown;
      stream?: unknown;
      messages?: Array<{ content?: unknown }>;
    };
    let imageParts = 0;
    for (const message of parsed.messages ?? []) {
      if (!Array.isArray(message.content)) continue;
      for (const part of message.content) {
        if (part && typeof part === "object" && (part as { type?: string }).type === "image_url") imageParts += 1;
      }
    }
    return {
      model: typeof parsed.model === "string" ? parsed.model : null,
      reasoningEffort: typeof parsed.reasoning_effort === "string" ? parsed.reasoning_effort : null,
      toolCount: Array.isArray(parsed.tools) ? parsed.tools.length : 0,
      imageParts,
      stream: parsed.stream === true,
    };
  } catch {
    return empty;
  }
}

function responseModel(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as { model?: unknown };
      return typeof parsed.model === "string" ? parsed.model : null;
    } catch {
      return null;
    }
  }
  for (const line of trimmed.split("\n")) {
    const data = line.startsWith("data:") ? line.slice(5).trim() : "";
    if (!data || data === "[DONE]") continue;
    try {
      const parsed = JSON.parse(data) as { model?: unknown };
      if (typeof parsed.model === "string") return parsed.model;
    } catch {
      // Ignore a partial stream line.
    }
  }
  return null;
}

interface WireCall {
  host: string;
  path: string;
  requestModel: string | null;
  reasoningEffort: string | null;
  toolCount: number;
  imageParts: number;
  stream: boolean;
  status: number | null;
  responseModel: string | null;
  sawToolCall: boolean;
  ms: number;
  error?: string;
}

function streamHasToolCall(text: string): boolean {
  return /"tool_calls"\s*:/.test(text) || /"function"\s*:/.test(text);
}

function redactTeam(text: string): string {
  return text.replace(/team\s+[A-Za-z0-9_-]+/gi, "team [redacted]");
}

async function drain(session: InferenceSession, signal: AbortSignal) {
  const events: string[] = [];
  let tool: string | null = null;
  let text = "";
  for await (const event of session.streamComplete(
    [
      {
        role: "user",
        content:
          "The image is a synthetic blue square. Call the report_mark tool with mark set to blue-square. Do not answer in text.",
        images: [{ mimeType: "image/png", data: syntheticPng() }],
      },
    ],
    [
      {
        name: "report_mark",
        description: "Report the mark shown in the synthetic image.",
        parameters: z.object({ mark: z.string() }),
      },
    ],
    signal,
  )) {
    events.push(event.type);
    if (event.type === "token") text += event.delta;
    if (event.type === "toolCall") tool = event.toolCall.name;
  }
  return {
    events,
    tool,
    textChars: text.length,
    answeredBy: "lastAnsweredBy" in session ? (session as { lastAnsweredBy: string | null }).lastAnsweredBy : session.providerId,
    sessionModel: session.model ?? null,
    answeredModel:
      "lastAnsweredSession" in session
        ? ((session as { lastAnsweredSession: { model?: string } | null }).lastAnsweredSession?.model ?? null)
        : (session.model ?? null),
  };
}

async function forcedToolCall(): Promise<Record<string, unknown>> {
  const key = process.env.XAI_API_KEY;
  if (!key) return { ok: false, error: "missing-key" };
  const started = Date.now();
  try {
  const response = await fetch("https://api.x.ai/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    signal: AbortSignal.timeout(180_000),
    body: JSON.stringify({
      model: "grok-4.7",
      stream: true,
      tool_choice: { type: "function", function: { name: "report_mark" } },
      tools: [
        {
          type: "function",
          function: {
            name: "report_mark",
            description: "Report the mark shown in the synthetic image.",
            parameters: {
              type: "object",
              properties: { mark: { type: "string" } },
              required: ["mark"],
            },
          },
        },
      ],
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Call report_mark with the mark shown in the image." },
            { type: "image_url", image_url: { url: `data:image/png;base64,${syntheticPng()}` } },
          ],
        },
      ],
    }),
  });
  const text = await response.text();
  return {
    ok: response.ok && streamHasToolCall(text),
    status: response.status,
    responseModel: responseModel(text),
    sawToolCall: streamHasToolCall(text),
    ms: Date.now() - started,
  };
  } catch (error) {
    return {
      ok: false,
      status: null,
      responseModel: null,
      sawToolCall: false,
      ms: Date.now() - started,
      error: error instanceof Error ? error.name : "error",
    };
  }
}

async function unavailableModel(): Promise<Record<string, unknown>> {
  const key = process.env.XAI_API_KEY;
  if (!key) return { ok: false, error: "missing-key" };
  const started = Date.now();
  try {
  const response = await fetch("https://api.x.ai/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({
      model: "grok-4.7-unavailable",
      stream: false,
      max_tokens: 8,
      messages: [{ role: "user", content: "Reply with ok." }],
    }),
  });
  const text = await response.text();
  let error: string | null = null;
  try {
    const parsed = JSON.parse(text) as { error?: string };
    error = typeof parsed.error === "string" ? redactTeam(parsed.error).slice(0, 180) : null;
  } catch {
    error = "unparsed";
  }
  return {
    status: response.status,
    responseModel: responseModel(text),
    error,
    ms: Date.now() - started,
    stayedOnXai: true,
  };
  } catch (error) {
    return {
      status: null,
      responseModel: null,
      error: error instanceof Error ? error.name : "error",
      ms: Date.now() - started,
      stayedOnXai: true,
    };
  }
}

const calls: WireCall[] = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const started = Date.now();
  const shape = requestShape(init?.body);
  const record: WireCall = {
    host: hostOf(url),
    path: (() => {
      try {
        return new URL(url).pathname;
      } catch {
        return "";
      }
    })(),
    requestModel: shape.model,
    reasoningEffort: shape.reasoningEffort,
    toolCount: shape.toolCount,
    imageParts: shape.imageParts,
    stream: shape.stream,
    status: null,
    responseModel: null,
    sawToolCall: false,
    ms: 0,
  };
  calls.push(record);
  try {
    const response = await originalFetch(input, init);
    record.status = response.status;
    record.ms = Date.now() - started;
    const copy = response.clone();
    const text = await copy.text();
    record.responseModel = responseModel(text);
    record.sawToolCall = streamHasToolCall(text);
    record.ms = Date.now() - started;
    return response;
  } catch (error) {
    record.ms = Date.now() - started;
    record.error = error instanceof Error ? error.name : "error";
    throw error;
  }
}) as typeof fetch;

const providers = resolveProviders();
const routes = Object.fromEntries(
  (["main", "executor", "planner", "verifier", "intent"] as const).map((role) => {
    const pinned = resolveRoleRoute(role, process.env, PIN);
    const auto = resolveRoleRoute(role, process.env);
    return [
      role,
      {
        pinned: { providerIds: pinned.providerIds, models: pinned.models, exclusive: pinned.exclusive === true },
        auto: { providerIds: auto.providerIds, firstModel: auto.models[auto.providerIds[0] ?? ""] ?? null },
      },
    ];
  }),
);

const session = createRoleFallbackSession("executor", providers, undefined, false, PIN);
const started = Date.now();
let outcome: Record<string, unknown>;
try {
  const result = await drain(session, AbortSignal.timeout(180_000));
  outcome = { ok: true, ms: Date.now() - started, ...result };
} catch (error) {
  outcome = {
    ok: false,
    ms: Date.now() - started,
    error: error instanceof Error ? error.message.slice(0, 300) : "error",
  };
}

const toolProof = await forcedToolCall();
const missingModel = await unavailableModel();
const unintended = calls.filter((call) => call.host !== "api.x.ai");
const requestModels = [...new Set(calls.map((call) => call.requestModel).filter(Boolean))];
const responseModels = [...new Set(calls.map((call) => call.responseModel).filter(Boolean))];
const report = {
  recordedAt: new Date().toISOString(),
  pin: PIN,
  keyPresent: Boolean(process.env.XAI_API_KEY),
  routes,
  outcome,
  toolProof,
  missingModel,
  wire: calls.map(({ host, path, requestModel, reasoningEffort, toolCount, imageParts, stream, status, responseModel, sawToolCall, ms, error }) => ({
    host,
    path,
    requestModel,
    reasoningEffort,
    toolCount,
    imageParts,
    stream,
    status,
    responseModel,
    sawToolCall,
    ms,
    ...(error ? { error } : {}),
  })),
  requestModels,
  responseModels,
  unintendedHosts: unintended.map((call) => call.host),
  pass:
    outcome.ok === true &&
    unintended.length === 0 &&
    calls.some((call) => call.requestModel === "grok-4.7" && call.status === 200) &&
    requestModels.filter((model) => model !== "grok-4.7-unavailable").every((model) => model === "grok-4.7") &&
    (responseModels.length === 0 || responseModels.every((model) => model === "grok-4.7" || model.startsWith("grok-4.7"))) &&
    calls.some((call) => call.imageParts > 0 && call.toolCount > 0 && call.stream) &&
    toolProof.ok === true &&
    toolProof.responseModel === "grok-4.7" &&
    missingModel.status !== 200,
  responseModelMetadata: responseModels.length ? "reported" : "unavailable",
};

writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
console.log(
  JSON.stringify({
    pass: report.pass,
    ok: outcome.ok,
    ms: outcome.ms,
    requestModels,
    responseModels,
    responseModelMetadata: report.responseModelMetadata,
    unintendedHosts: report.unintendedHosts,
    tool: outcome.tool ?? null,
    sawToolCall: calls.some((call) => call.sawToolCall),
    toolProof,
    missingModelStatus: missingModel.status ?? null,
    imageParts: calls[0]?.imageParts ?? 0,
    toolCount: calls[0]?.toolCount ?? 0,
    reasoningEffort: calls[0]?.reasoningEffort ?? null,
    answeredBy: outcome.answeredBy ?? null,
    answeredModel: outcome.answeredModel ?? null,
    error: outcome.error ?? null,
    out: OUT,
  }),
);
