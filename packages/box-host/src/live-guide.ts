/**
 * Server-side Gemini Live guide session.
 * Off unless AGENTOS_GEMINI_LIVE=1. The API key never leaves this process.
 */
import { liveCreateBody } from "@agentos/inference";
import { liveControlEnabled } from "./live-control.ts";

export interface LiveGuideResult {
  status: number;
  body: { ok: boolean; model: string | null; interactionId: string | null; error?: string };
}

export async function createLiveGuideSession(
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
  control = false,
): Promise<LiveGuideResult> {
  if (control && !liveControlEnabled(env))
    return {
      status: 403,
      body: {
        ok: false,
        model: null,
        interactionId: null,
        error: "Live Control is disabled on the server.",
      },
    };
  if (env.AGENTOS_GEMINI_LIVE !== "1") {
    return {
      status: 404,
      body: { ok: false, model: null, interactionId: null, error: "live mode is off" },
    };
  }
  const key = env.GEMINI_API_KEY || env.GOOGLE_API_KEY || "";
  if (!key) {
    return {
      status: 503,
      body: { ok: false, model: null, interactionId: null, error: "live mode is unavailable" },
    };
  }
  const response = await fetchImpl(
    "https://generativelanguage.googleapis.com/v1beta/interactions",
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(liveCreateBody({ guideOnly: !control })),
      signal: AbortSignal.timeout(20_000),
    },
  );
  const text = await response.text();
  let model: string | null = null;
  let interactionId: string | null = null;
  try {
    const parsed = JSON.parse(text) as { model?: unknown; id?: unknown };
    model = typeof parsed.model === "string" ? parsed.model : null;
    interactionId = typeof parsed.id === "string" && parsed.id ? parsed.id : null;
  } catch {
    model = null;
  }
  if (response.status === 429) {
    const seconds = Number(response.headers.get("retry-after"));
    const retry =
      Number.isFinite(seconds) && seconds > 0
        ? " Retry in about " + Math.ceil(seconds / 60) + " min."
        : " Check your Gemini API quota before retrying.";
    return {
      status: 429,
      body: { ok: false, model, interactionId: null, error: "Gemini Live quota reached." + retry },
    };
  }
  if (!response.ok || !interactionId) {
    return {
      status: response.status || 502,
      body: { ok: false, model, interactionId: null, error: "live session was not created" },
    };
  }
  return { status: 200, body: { ok: true, model, interactionId } };
}
