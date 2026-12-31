/**
 * Live Control proposals. Guide never dispatches. Control requires an explicit
 * capability, a complete model proposal, and the runner policy path.
 */
import { liveProposalMayDispatch, observeLiveEvents, type LiveObservedEvent } from "./live-observe.ts";

export function liveControlEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.AGENTOS_GEMINI_LIVE === "1" && env.AGENTOS_GEMINI_LIVE_CONTROL === "1";
}

export function acceptLiveProposal(
  events: LiveObservedEvent[],
  env: Record<string, string | undefined> = process.env,
): { ok: true } | { ok: false; reason: string } {
  if (!liveControlEnabled(env)) return { ok: false, reason: "live control is off" };
  const observation = observeLiveEvents(events);
  if (!liveProposalMayDispatch(observation, true)) {
    return { ok: false, reason: "partial or interrupted replies cannot trigger input" };
  }
  return { ok: true };
}
