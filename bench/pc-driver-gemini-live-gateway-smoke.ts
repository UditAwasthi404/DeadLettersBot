#!/usr/bin/env bun
/**
 * Authenticated gateway Live Guide smoke. Never prints credentials or media.
 *
 *   bun bench/pc-driver-gemini-live-gateway-smoke.ts
 */
import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

function b64url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

function sign(payload: Record<string, unknown>, secret: string): string {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const sig = createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${sig}`;
}

const OUT = "bench/results/pc-driver-gemini-live-gateway-smoke.json";
const baseUrl = "http://127.0.0.1:8787";

function containerEnv(name: string): string {
  const result = spawnSync("docker", ["exec", "deadlettersbot-box-host-1", "printenv", name], {
    encoding: "utf8",
  });
  return (result.stdout || "").trim();
}

function accountRow(): { id: string; sessionVersion: number } {
  const result = spawnSync(
    "docker",
    [
      "exec",
      "deadlettersbot-postgres-1",
      "psql",
      "-U",
      "agentos",
      "-d",
      "agentos",
      "-tAc",
      "select id || ',' || session_version from accounts order by created_at asc limit 1",
    ],
    { encoding: "utf8" },
  );
  const [id, version] = (result.stdout || "").trim().split(",");
  return { id: id ?? "", sessionVersion: Number(version ?? 0) };
}

async function mintToken(): Promise<string> {
  const secret = containerEnv("JWT_SECRET");
  const account = accountRow();
  if (!secret || !account.id) throw new Error("local session could not be minted");
  return sign(
    {
      accountId: account.id,
      sub: "live-smoke",
      scopes: ["admin"],
      sessionVersion: account.sessionVersion,
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    secret,
  );
}

async function api(token: string, path: string, body: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: response.status, json };
}

async function main() {
  const started = Date.now();
  const unauth = await fetch(`${baseUrl}/v1/live/guide`, { method: "POST" });
  const token = await mintToken();
  const created = await api(token, "/v1/live/guide", {});
  const interactionId = typeof created.json.interactionId === "string" ? created.json.interactionId : "";
  if (created.status !== 200 || !interactionId) {
    const report = {
      recordedAt: new Date().toISOString(),
      ok: false,
      unauthStatus: unauth.status,
      status: created.status,
      error: typeof created.json.error === "string" ? created.json.error : "live session was not created",
      ms: Date.now() - started,
    };
    writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify({ ok: false, status: created.status, unauthStatus: unauth.status, out: OUT }));
    return;
  }
  const jpeg = readFileSync("tmp/live-smoke/screen.jpg").toString("base64");
  await api(token, "/v1/live/media", { interactionId, kind: "video", source: "screen", data: jpeg, masked: true });
  await Bun.sleep(1100);
  await api(token, "/v1/live/media", { interactionId, kind: "video", source: "screen", data: jpeg, masked: true });
  const wav = readFileSync("tmp/live-smoke/question.wav");
  let offset = 12;
  let sampleRate = 22050;
  let data = wav.subarray(44);
  while (offset + 8 <= wav.length) {
    const id = wav.toString("ascii", offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    if (id === "fmt ") sampleRate = wav.readUInt32LE(offset + 12);
    if (id === "data") {
      data = wav.subarray(offset + 8, offset + 8 + size);
      break;
    }
    offset += 8 + size + (size % 2);
  }
  const input = new Int16Array(data.buffer, data.byteOffset, Math.floor(data.byteLength / 2));
  const ratio = sampleRate / 16_000;
  const samples = Math.floor(input.length / ratio);
  const outPcm = new Int16Array(samples + 32_000);
  for (let i = 0; i < samples; i += 1) {
    outPcm[i] = input[Math.min(input.length - 1, Math.floor(i * ratio))] ?? 0;
  }
  const bytes = Buffer.from(outPcm.buffer);
  for (let i = 0; i < bytes.length; i += 3200) {
    await api(token, "/v1/live/media", {
      interactionId,
      kind: "audio",
      source: "mic",
      data: bytes.subarray(i, i + 3200).toString("base64"),
    });
    await Bun.sleep(100);
  }
  const events: Array<{ eventType?: string; text?: string }> = [];
  for (let i = 0; i < 40; i += 1) {
    await Bun.sleep(500);
    const drained = await api(token, "/v1/live/events", { interactionId });
    const batch = Array.isArray(drained.json.events) ? drained.json.events : [];
    events.push(...(batch as Array<{ eventType?: string; text?: string }>));
    if (events.some((event) => event.eventType === "output.audio.append") && events.some((event) => event.text)) break;
  }
  await api(token, "/v1/live/end", { interactionId });
  const transcript = events
    .filter((event) => event.eventType === "output.transcript.delta" && event.text)
    .map((event) => event.text)
    .join(" ");
  const report = {
    recordedAt: new Date().toISOString(),
    ok: events.some((event) => event.eventType === "output.audio.append") && /mango/i.test(transcript),
    unauthStatus: unauth.status,
    createStatus: created.status,
    model: created.json.model ?? null,
    audio: events.some((event) => event.eventType === "output.audio.append"),
    transcriptChars: transcript.length,
    transcriptHasMango: /mango/i.test(transcript),
    eventTypes: [...new Set(events.map((event) => event.eventType).filter(Boolean))],
    ms: Date.now() - started,
    mediaLogged: false,
  };
  writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    JSON.stringify({
      ok: report.ok,
      unauthStatus: report.unauthStatus,
      audio: report.audio,
      transcriptHasMango: report.transcriptHasMango,
      ms: report.ms,
      out: OUT,
    }),
  );
}

await main();
