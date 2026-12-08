/** Append streamed text to the last assistant of the run that sits after the last tool of that run. */

export type DeltaChatItem = {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  runId?: string;
  agentId?: string;
};

export function appendAssistantDelta<T extends DeltaChatItem>(
  items: T[],
  pending: { runId: string; agentId?: string; text: string },
  createId: () => string = () => crypto.randomUUID(),
): T[] {
  let lastToolIdx = -1;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item?.runId === pending.runId && item.role === "tool") {
      lastToolIdx = i;
      break;
    }
  }
  let targetIdx = -1;
  for (let i = items.length - 1; i > lastToolIdx; i -= 1) {
    const item = items[i];
    if (item?.role === "assistant" && item.runId === pending.runId) {
      targetIdx = i;
      break;
    }
  }
  if (targetIdx < 0) {
    return [
      ...items,
      {
        id: createId(),
        role: "assistant",
        content: pending.text,
        runId: pending.runId,
        agentId: pending.agentId,
      } as T,
    ];
  }
  const next = items.slice();
  const current = next[targetIdx];
  if (!current) return items;
  next[targetIdx] = { ...current, content: current.content + pending.text };
  return next;
}
