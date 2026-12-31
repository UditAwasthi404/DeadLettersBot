/**
 * Server-side Gemini Live media gate.
 * The long-lived API key stays in this process. Guide never dispatches input.
 * Off unless AGENTOS_GEMINI_LIVE=1.
 */
import {
  GEMINI_LIVE_WS,
  liveAudioAppend,
  liveCompleteEvent,
  liveConnectEvent,
  liveGuideToolRefusal,
  liveVideoAppend,
} from "@agentos/inference";
import { liveControlEnabled } from "./live-control.ts";

export type LiveMediaKind = "audio" | "video";
export type LiveMediaSource = "screen" | "camera" | "mic";

export interface LiveMediaSample {
  kind: LiveMediaKind;
  source: LiveMediaSource;
  data: string;
  masked?: boolean;
}

export interface LiveSocket {
  send(data: string): void;
  close(): void;
  onMessage(handler: (data: string) => void): void;
  onOpen(handler: () => void): void;
  onClose(handler: () => void): void;
}

const MAX_AUDIO_CHARS = 24_000;
const MAX_VIDEO_CHARS = 180_000;
const MIN_VIDEO_GAP_MS = 900;

// A 48 kHz microphone with 4096-sample buffers sends ~703 packets/minute.
// Keep authenticated streaming, polling and teardown independent of normal API calls.
export function liveTrafficBudget(method: string, path: string) {
  if (method !== "POST") return;
  switch (path) {
    case "/v1/live/media":
      return { bucket: "live-media", limit: 1800 };
    case "/v1/live/events":
      return { bucket: "live-events", limit: 600 };
    case "/v1/live/end":
      return { bucket: "live-end", limit: 60 };
  }
}

export interface LiveClientEvent {
  eventType: string;
  data?: string;
  text?: string;
  source?: string;
  transcriptId?: string;
  status?: "interim" | "final" | "interrupted";
  interrupted?: boolean;
  interim?: boolean;
  proposal?: { callId: string; frameId: string; args: unknown };
}

interface LiveLink {
  interactionId: string;
  accountId: string;
  socket: LiveSocket;
  connected: boolean;
  lastVideoAt: number;
  guideOnly: boolean;
  frameId?: string;
  pending?: string;
  seen: Set<string>;
  refusedTools: number;
  events: LiveClientEvent[];
  idle?: ReturnType<typeof setTimeout>;
}

const CLIENT_EVENTS = new Set([
  "output.audio.start",
  "output.audio.append",
  "output.audio.stop",
  "output.transcript.start",
  "output.transcript.delta",
  "output.transcript.stop",
  "output.interrupted",
  "interaction.completed",
  "interaction.status_update",
  "usage_update",
  "error",
]);
const MAX_QUEUED_EVENTS = 40;

export class LiveMediaHub {
  private readonly links = new Map<string, LiveLink>();

  constructor(
    private readonly env: Record<string, string | undefined> = process.env,
    private readonly openSocket: (url: string, key: string) => LiveSocket = openGoogleLiveSocket,
    private readonly now: () => number = Date.now,
  ) {}

  enabled(): boolean {
    return this.env.AGENTOS_GEMINI_LIVE === "1";
  }

  async attach(
    interactionId: string,
    accountId = "",
    control = false,
  ): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
    if (control && (!accountId || !liveControlEnabled(this.env)))
      return { ok: false, status: 403, error: "Live Control is off" };
    if (!this.enabled()) return { ok: false, status: 404, error: "live mode is off" };
    const key = this.env.GEMINI_API_KEY || this.env.GOOGLE_API_KEY || "";
    if (!key) return { ok: false, status: 503, error: "live mode is unavailable" };
    if (!interactionId || interactionId.length > 200)
      return { ok: false, status: 400, error: "live session is missing" };
    this.drop(interactionId);
    const socket = this.openSocket(GEMINI_LIVE_WS, key);
    const link: LiveLink = {
      interactionId,
      accountId,
      socket,
      connected: false,
      lastVideoAt: 0,
      guideOnly: !control,
      seen: new Set(),
      refusedTools: 0,
      events: [],
    };
    this.links.set(interactionId, link);
    socket.onMessage((raw) => this.onServerEvent(link, raw));
    const connected = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 8_000);
      socket.onOpen(() => {
        socket.send(JSON.stringify(liveConnectEvent(interactionId)));
      });
      socket.onMessage((raw) => {
        if (eventType(raw) === "interaction.connected") {
          clearTimeout(timer);
          link.connected = true;
          resolve(true);
        }
      });
      socket.onClose(() => {
        clearTimeout(timer);
        link.connected = false;
        clearTimeout(link.idle);
        if (this.links.get(interactionId) === link) this.links.delete(interactionId);
        resolve(false);
      });
    });
    if (!connected || !link.connected || this.links.get(interactionId) !== link) {
      if (this.links.get(interactionId) === link) this.drop(interactionId);
      return { ok: false, status: 502, error: "live session was not connected" };
    }
    this.watch(link);
    return { ok: true };
  }

  connected(interactionId: string, accountId: string) {
    return this.owned(interactionId, accountId)?.connected === true;
  }

  private watch(link: LiveLink) {
    clearTimeout(link.idle);
    link.idle = setTimeout(() => {
      if (this.links.get(link.interactionId) === link) this.drop(link.interactionId);
    }, 60_000);
    link.idle.unref();
  }

  accept(
    interactionId: string,
    sample: LiveMediaSample,
    accountId = "",
    frameId?: string,
  ): { ok: true } | { ok: false; status: number; error: string } {
    if (!this.enabled()) return { ok: false, status: 404, error: "live mode is off" };
    const link = this.owned(interactionId, accountId);
    if (!link?.connected) return { ok: false, status: 409, error: "live session is not connected" };
    if (sample.source === "screen" && sample.masked !== true) {
      return {
        ok: false,
        status: 400,
        error: "screen frames must be masked before they leave the device",
      };
    }
    if (sample.kind === "audio" && sample.source !== "mic") {
      return { ok: false, status: 400, error: "audio must come from the microphone" };
    }
    if (sample.kind === "video" && sample.source === "mic") {
      return { ok: false, status: 400, error: "video source is invalid" };
    }
    if (
      !sample.data ||
      sample.data.length > (sample.kind === "audio" ? MAX_AUDIO_CHARS : MAX_VIDEO_CHARS)
    ) {
      return { ok: false, status: 413, error: "live sample is too large" };
    }
    if (sample.kind === "video") {
      if (!link.guideOnly && (sample.source !== "screen" || !frameId || frameId.length > 100))
        return { ok: false, status: 400, error: "Control requires a current desktop frame" };
      const at = this.now();
      if (at - link.lastVideoAt < MIN_VIDEO_GAP_MS) return { ok: true };
      link.lastVideoAt = at;
      link.frameId = frameId;
      link.socket.send(JSON.stringify(liveVideoAppend(sample.data, sample.source)));
      return { ok: true };
    }
    link.socket.send(JSON.stringify(liveAudioAppend(sample.data)));
    return { ok: true };
  }

  result(id: string, account: string, callId: string, outcome: string) {
    const link = this.owned(id, account);
    if (!link?.connected || link.guideOnly || !callId || link.pending !== callId) return false;
    link.pending = undefined;
    link.frameId = undefined;
    link.socket.send(
      JSON.stringify({
        event_type: "function_result",
        call_id: callId,
        name: "desktop_action",
        is_error: outcome !== "verified",
        result: {
          outcome,
          instruction:
            outcome === "verified" ? "Inspect next frame" : "Stop. Do not repeat this action.",
        },
      }),
    );
    return true;
  }

  drain(interactionId: string, accountId = ""): LiveClientEvent[] {
    const link = this.owned(interactionId, accountId);
    if (!link) return [];
    this.watch(link);
    const events = link.events;
    link.events = [];
    return events;
  }

  end(interactionId: string, accountId = ""): void {
    const link = this.owned(interactionId, accountId);
    if (!link) return;
    try {
      link.socket.send(JSON.stringify(liveCompleteEvent()));
    } catch {
      // The socket may already be closed.
    }
    this.drop(interactionId);
  }

  refusedTools(interactionId: string): number {
    return this.links.get(interactionId)?.refusedTools ?? 0;
  }

  private owned(interactionId: string, accountId: string): LiveLink | undefined {
    const link = this.links.get(interactionId);
    if (!link) return undefined;
    if (link.accountId && accountId && link.accountId !== accountId) return undefined;
    if (link.accountId && !accountId) return undefined;
    return link;
  }

  private onServerEvent(link: LiveLink, raw: string): void {
    let parsed: {
      event_type?: unknown;
      call_id?: unknown;
      arguments?: unknown;
      name?: unknown;
      data?: unknown;
      text?: unknown;
      source?: unknown;
      id?: unknown;
      transcript_id?: unknown;
      status?: unknown;
      interrupted?: unknown;
      transcription_type?: unknown;
    };
    try {
      parsed = JSON.parse(raw) as typeof parsed;
    } catch {
      return;
    }
    const eventType = typeof parsed.event_type === "string" ? parsed.event_type : "";
    if (eventType === "output.interrupted" || parsed.interrupted === true) {
      link.events = link.events.filter((event) => !event.proposal);
      if (link.pending)
        this.result(link.interactionId, link.accountId, link.pending, "interrupted");
      link.frameId = undefined;
    }
    if (eventType === "function_call") {
      const callId = typeof parsed.call_id === "string" ? parsed.call_id : "";
      const name = typeof parsed.name === "string" ? parsed.name : "unknown";
      if (!callId) return;
      if (link.seen.has(callId)) return;
      if (
        link.guideOnly ||
        parsed.interrupted === true ||
        !liveControlEnabled(this.env) ||
        name !== "desktop_action" ||
        link.pending ||
        !link.frameId ||
        this.now() - link.lastVideoAt > 4000 ||
        !parsed.arguments ||
        typeof parsed.arguments !== "object" ||
        link.seen.size >= 200 ||
        (parsed.status !== undefined && parsed.status !== "final" && parsed.status !== "completed")
      ) {
        link.refusedTools += 1;
        link.socket.send(JSON.stringify(liveGuideToolRefusal(callId, name)));
        return;
      }
      link.seen.add(callId);
      link.pending = callId;
      link.events.push({
        eventType,
        status: "final",
        proposal: { callId, frameId: link.frameId, args: parsed.arguments },
      });
      return;
    }
    if (!CLIENT_EVENTS.has(eventType)) return;
    const event: LiveClientEvent = { eventType };
    if (typeof parsed.data === "string" && parsed.data.length <= 256_000) event.data = parsed.data;
    if (typeof parsed.text === "string") event.text = parsed.text.slice(0, 500);
    if (typeof parsed.source === "string") event.source = parsed.source.slice(0, 40);
    if (typeof parsed.status === "string" && !event.text) event.text = parsed.status.slice(0, 40);
    const transcriptId =
      typeof parsed.transcript_id === "string"
        ? parsed.transcript_id
        : typeof parsed.id === "string"
          ? parsed.id
          : "";
    if (transcriptId) event.transcriptId = transcriptId.slice(0, 80);
    if (eventType === "output.interrupted" || parsed.interrupted === true) {
      event.interrupted = true;
      event.status = "interrupted";
    } else if (
      eventType === "output.transcript.stop" ||
      parsed.status === "final" ||
      parsed.transcription_type === "final"
    ) {
      event.status = "final";
    } else if (eventType.startsWith("output.transcript")) {
      event.status = "interim";
      if (parsed.transcription_type === "interim") event.interim = true;
    }
    link.events.push(event);
    if (link.events.length > MAX_QUEUED_EVENTS)
      link.events.splice(
        link.events.findIndex((e) => !e.proposal),
        1,
      );
  }

  private drop(interactionId: string): void {
    const link = this.links.get(interactionId);
    if (!link) return;
    this.links.delete(interactionId);
    clearTimeout(link.idle);
    link.connected = false;
    try {
      link.socket.close();
    } catch {
      // Already closed.
    }
  }
}

function eventType(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { event_type?: unknown };
    return typeof parsed.event_type === "string" ? parsed.event_type : "";
  } catch {
    return "";
  }
}

function openGoogleLiveSocket(url: string, key: string): LiveSocket {
  const Ctor = WebSocket as unknown as new (
    url: string,
    init: { headers: Record<string, string> },
  ) => WebSocket;
  const ws = new Ctor(url, { headers: { "x-goog-api-key": key } });
  return {
    send: (data) => ws.send(data),
    close: () => ws.close(),
    onMessage: (handler) => ws.addEventListener("message", (event) => handler(String(event.data))),
    onOpen: (handler) => ws.addEventListener("open", () => handler(), { once: true }),
    onClose: (handler) => ws.addEventListener("close", () => handler(), { once: true }),
  };
}

export const liveMediaHub = new LiveMediaHub();
