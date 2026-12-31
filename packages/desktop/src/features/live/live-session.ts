/**
 * Gemini Live session state. Guide never dispatches input.
 * Control requires an explicit controller. A Grok pin stays in force unless
 * the user selects Gemini for actions.
 */

export type LivePhase = "idle" | "preview" | "connecting" | "guide" | "control" | "suspended" | "ending" | "failed";
export type LiveController = "none" | "grok" | "gemini";

export interface LiveSources {
  screen: boolean;
  camera: boolean;
  mic: boolean;
}

export interface LiveSession {
  phase: LivePhase;
  generation: number;
  sources: LiveSources;
  guideOnly: boolean;
  controller: LiveController;
  grokPinned: boolean;
  queuedSamples: number;
  error: string | null;
}

export function initialLiveSession(grokPinned = false): LiveSession {
  return {
    phase: "idle",
    generation: 0,
    sources: { screen: false, camera: false, mic: false },
    guideOnly: true,
    controller: "none",
    grokPinned,
    queuedSamples: 0,
    error: null,
  };
}

export function liveMayDispatch(session: LiveSession): boolean {
  if (session.phase !== "control" || session.guideOnly) return false;
  if (session.controller === "gemini") return true;
  return false;
}

type LiveEvent =
  | { type: "preview"; sources: LiveSources }
  | { type: "start"; control: boolean; controller: LiveController }
  | { type: "source"; sources: LiveSources }
  | { type: "sample" }
  | { type: "takeover" }
  | { type: "resume" }
  | { type: "stop" }
  | { type: "fail"; error: string };

function bump(session: LiveSession, patch: Partial<LiveSession>): LiveSession {
  return { ...session, ...patch, generation: session.generation + 1, queuedSamples: 0 };
}

export function reduceLiveSession(session: LiveSession, event: LiveEvent): LiveSession {
  if (event.type === "preview") {
    return bump(session, { phase: "preview", sources: event.sources, error: null, guideOnly: true, controller: "none" });
  }
  if (event.type === "start") {
    if (session.phase !== "preview" && session.phase !== "connecting") return session;
    const wantsControl = event.control && event.controller === "gemini" && !session.grokPinned;
    return bump(session, {
      phase: wantsControl ? "control" : "guide",
      guideOnly: !wantsControl,
      controller: wantsControl ? "gemini" : session.grokPinned ? "grok" : "none",
      error: null,
    });
  }
  if (event.type === "source") {
    return bump(session, { sources: event.sources });
  }
  if (event.type === "sample") {
    if (session.phase !== "guide" && session.phase !== "control") return session;
    if (!session.sources.screen && !session.sources.camera && !session.sources.mic) return session;
    return { ...session, queuedSamples: Math.min(1, session.queuedSamples + 1) };
  }
  if (event.type === "takeover") {
    if (session.phase === "idle" || session.phase === "ending") return session;
    return bump(session, { phase: "suspended", guideOnly: true, controller: "none" });
  }
  if (event.type === "resume") {
    if (session.phase !== "suspended") return session;
    return bump(session, { phase: "guide", guideOnly: true, controller: session.grokPinned ? "grok" : "none" });
  }
  if (event.type === "stop") {
    return bump(session, { phase: "ending", guideOnly: true, controller: "none", sources: { screen: false, camera: false, mic: false } });
  }
  return bump(session, { phase: "failed", error: event.error, guideOnly: true, controller: "none" });
}

export function liveCombinations(): LiveSources[] {
  const flags = [false, true];
  const out: LiveSources[] = [];
  for (const screen of flags) for (const camera of flags) for (const mic of flags) out.push({ screen, camera, mic });
  return out;
}
