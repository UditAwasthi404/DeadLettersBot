import {
  type Database,
  type RedisClient,
  type ServerFrame,
  type VoiceUtteranceFrame,
  bots,
} from "@agentos/shared";
import { eq } from "drizzle-orm";

export interface VoiceGatewayContext {
  accountId: string;
  db: Database;
  redis: RedisClient;
  send: (frame: ServerFrame) => void;
  transcribeAudio?: (audioBase64: string, mimeType: string) => Promise<string>;
}

async function defaultTranscribeAudio(audioBase64: string, mimeType: string): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey || !audioBase64) return "";
  const baseUrl = (process.env.WHISPER_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
  const bytes = Uint8Array.from(Buffer.from(audioBase64, "base64"));
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: mimeType || "audio/webm" }), "utterance.webm");
  form.append("model", process.env.WHISPER_MODEL || "whisper-1");
  const resp = await fetch(`${baseUrl}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  if (!resp.ok) return "";
  const json = (await resp.json().catch(() => null)) as { text?: unknown } | null;
  return typeof json?.text === "string" ? json.text.trim() : "";
}

/**
 * Process a client-VAD `voiceUtterance` frame over `/ws`:
 * - Deduplicates `utteranceId` in Redis
 * - Validates bot ownership
 * - Pushes live mid-turn instruction directly into `run:<runId>:steer` without restarting the run!
 */
export async function handleVoiceUtteranceFrame(
  frame: VoiceUtteranceFrame,
  ctx: VoiceGatewayContext,
): Promise<{ applied: "steered" | "prompted" | "ignored"; transcript: string; runId?: string }> {
  const agentId = String(frame.agentId ?? "").trim();
  const utteranceId = String(frame.utteranceId ?? "")
    .trim()
    .slice(0, 120);
  if (!agentId || !utteranceId) {
    return { applied: "ignored", transcript: "" };
  }

  const firstSeen = await ctx.redis.set(`voice:utt:${utteranceId}`, "1", "EX", 300, "NX");
  if (firstSeen !== "OK") {
    ctx.send({
      type: "voiceSteerAck",
      agentId,
      utteranceId,
      applied: "ignored",
    });
    return { applied: "ignored", transcript: "" };
  }

  const [bot] = await ctx.db
    .select({ id: bots.id, accountId: bots.accountId })
    .from(bots)
    .where(eq(bots.id, agentId))
    .limit(1);
  if (!bot || bot.accountId !== ctx.accountId) {
    ctx.send({
      type: "voiceSteerAck",
      agentId,
      utteranceId,
      applied: "ignored",
    });
    return { applied: "ignored", transcript: "" };
  }

  let transcript = typeof frame.transcript === "string" ? frame.transcript.trim() : "";
  if (
    !transcript &&
    typeof frame.audioBase64 === "string" &&
    frame.audioBase64.length <= 6_000_000
  ) {
    const transcribe = ctx.transcribeAudio ?? defaultTranscribeAudio;
    transcript = (await transcribe(frame.audioBase64, frame.mimeType ?? "audio/webm")).trim();
  }

  if (!transcript) {
    ctx.send({
      type: "voiceSteerAck",
      agentId,
      utteranceId,
      applied: "ignored",
    });
    return { applied: "ignored", transcript: "" };
  }

  const candidateRunId =
    (typeof frame.runId === "string" && frame.runId.trim()) ||
    (await ctx.redis.get(`agent:${agentId}:activeRun`)) ||
    "";

  if (candidateRunId && (await ctx.redis.get(`run:${candidateRunId}:state`)) === "running") {
    const cleanSteer = transcript.slice(0, 2_000);
    await ctx.redis.rpush(`run:${candidateRunId}:steer`, `[Voice] ${cleanSteer}`);
    await ctx.redis.expire(`run:${candidateRunId}:steer`, 3_600);
    ctx.send({
      type: "voiceSteerAck",
      agentId,
      runId: candidateRunId,
      utteranceId,
      applied: "steered",
      transcript: cleanSteer,
    });
    ctx.send({
      type: "activity",
      agentId,
      runId: candidateRunId,
      step: 0,
      stepBudget: 0,
      label: `Voice redirect: ${cleanSteer.slice(0, 96)}`,
    });
    return { applied: "steered", transcript: cleanSteer, runId: candidateRunId };
  }

  ctx.send({
    type: "voiceSteerAck",
    agentId,
    utteranceId,
    applied: "prompted",
    transcript: transcript.slice(0, 2_000),
  });
  return { applied: "prompted", transcript: transcript.slice(0, 2_000) };
}
