/**
 * Observe Live transcripts without treating partial replies as actions.
 * User speech and model output stay separate. Interrupted output never dispatches.
 */

export interface LiveObservedEvent {
  eventType: string;
  text?: string;
  source?: string;
  transcriptId?: string;
  status?: "interim" | "final" | "interrupted";
  interrupted?: boolean;
}

export interface LiveObservation {
  modelAnswers: string[];
  userSpeech: string[];
  interrupted: boolean;
  complete: boolean;
  transcriptIds: string[];
  dispatchable: boolean;
}

export function observeLiveEvents(events: LiveObservedEvent[]): LiveObservation {
  const modelAnswers: string[] = [];
  const userSpeech: string[] = [];
  const transcriptIds: string[] = [];
  let interrupted = false;
  let complete = false;
  let partial = false;
  for (const event of events) {
    if (event.transcriptId) transcriptIds.push(event.transcriptId);
    if (event.interrupted || event.eventType === "output.interrupted" || event.status === "interrupted") {
      interrupted = true;
      partial = true;
    }
    const speaker = event.source === "user" ? "user" : "model";
    if (event.eventType === "output.transcript.delta" && event.text) {
      if (speaker === "user") userSpeech.push(event.text);
      else modelAnswers.push(event.text);
      if (event.status !== "final") partial = true;
    }
    if (event.eventType === "output.transcript.stop" || event.status === "final") complete = true;
    if (event.eventType === "function_call" && (partial || interrupted || event.status !== "final")) {
      partial = true;
    }
  }
  const modelText = modelAnswers.join(" ").trim();
  return {
    modelAnswers,
    userSpeech,
    interrupted,
    complete: complete && !interrupted,
    transcriptIds,
    dispatchable: Boolean(modelText) && complete && !interrupted && !partial,
  };
}

export function liveProposalMayDispatch(observation: LiveObservation, controlEnabled: boolean): boolean {
  return controlEnabled && observation.dispatchable && observation.userSpeech.length >= 0;
}
