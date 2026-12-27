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

export interface WhisperTarget {
  provider: "openai" | "groq" | "custom";
  baseUrl: string;
  apiKey: string;
  model: string;
}

function isLoopbackBaseUrl(baseURL: string): boolean {
  try {
    const url = new URL(baseURL);
    const host = url.hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "0.0.0.0" ||
      host === "host.docker.internal" ||
      host.endsWith(".local")
    );
  } catch {
    return false;
  }
}

/**
 * Pick the speech-to-text endpoint.
 * Explicit WHISPER_BASE_URL wins (local Faster-Whisper needs no OpenAI key).
 * Otherwise OpenAI Whisper if OPENAI_API_KEY is set, else Groq Whisper when GROQ_API_KEY is set.
 */
export function resolveWhisperTarget(
  env: Record<string, string | undefined> = process.env,
): WhisperTarget | null {
  const customBase = env.WHISPER_BASE_URL?.replaceAll("\r", "").trim() ?? "";
  const whisperKey = env.WHISPER_API_KEY?.replaceAll("\r", "").trim() ?? "";
  const openaiKey = env.OPENAI_API_KEY?.replaceAll("\r", "").trim() ?? "";
  const groqKey = env.GROQ_API_KEY?.replaceAll("\r", "").trim() ?? "";
  const explicitModel = env.WHISPER_MODEL?.replaceAll("\r", "").trim() ?? "";

  if (customBase) {
    const baseUrl = customBase.replace(/\/$/, "");
    const groqHost = /api\.groq\.com/i.test(baseUrl);
    const local = isLoopbackBaseUrl(baseUrl);
    const apiKey = whisperKey || (groqHost ? groqKey : openaiKey) || (local ? "local" : "");
    if (!apiKey) return null;
    return {
      provider: groqHost ? "groq" : local ? "custom" : "custom",
      baseUrl,
      apiKey,
      model: explicitModel || (groqHost ? "whisper-large-v3-turbo" : "whisper-1"),
    };
  }

  if (openaiKey) {
    return {
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      apiKey: whisperKey || openaiKey,
      model: explicitModel || "whisper-1",
    };
  }

  if (groqKey) {
    return {
      provider: "groq",
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: whisperKey || groqKey,
      model: explicitModel || "whisper-large-v3-turbo",
    };
  }

  return null;
}

export async function defaultTranscribeAudio(
  audioBase64: string,
  mimeType: string,
): Promise<string> {
  const target = resolveWhisperTarget();
  if (!target || !audioBase64) return "";
  const bytes = Uint8Array.from(Buffer.from(audioBase64, "base64"));
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: mimeType || "audio/webm" }), "utterance.webm");
  form.append("model", target.model);
  const resp = await fetch(`${target.baseUrl}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${target.apiKey}` },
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
