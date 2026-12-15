/** Blob scope for one chat. Chats no longer share a single bot-wide transcript. */
export function conversationTranscriptScope(conversationId?: string | null): string {
  return conversationId ? `chat-${conversationId}` : "conversation";
}

export function forkedTurnState(state: string): "settled" | "error" | "cancelled" {
  if (state === "settled" || state === "error" || state === "cancelled") return state;
  return "cancelled";
}

/** Turns strictly before the edited run, in chronological order. Null when the run is absent. */
export function turnsBeforeRun<T extends { runId: string; createdAt: Date }>(
  rows: readonly T[],
  runId: string,
): T[] | null {
  const ordered = [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const index = ordered.findIndex((row) => row.runId === runId);
  if (index < 0) return null;
  return ordered.slice(0, index);
}

/** Model transcript to seed the branch: the last step of the last copied turn. */
export function transcriptFromSteps(
  steps: readonly { index: number; modelMessages: unknown }[],
): unknown[] {
  const last = [...steps].sort((a, b) => a.index - b.index).at(-1);
  return Array.isArray(last?.modelMessages) ? last.modelMessages : [];
}
