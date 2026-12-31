/**
 * Compact On-PC context. Off unless AGENTOS_HOST_COMPACT_CONTEXT=1.
 * Sends the task, last verified effects and the controls that match the task.
 * A full listing stays available when the match is ambiguous.
 */

export function compactContextEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.AGENTOS_HOST_COMPACT_CONTEXT === "1";
}

export interface ContextControl {
  id: number;
  name: string;
  role?: string;
}

export interface CompactHostContext {
  task: string;
  effects: string[];
  controls: ContextControl[];
  fallback: "full" | "relevant";
  omitted: number;
}

function tokens(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2);
}

export function compactHostContext(input: {
  task: string;
  effects: readonly string[];
  controls: readonly ContextControl[];
  ambiguous?: boolean;
}): CompactHostContext {
  const wanted = new Set(tokens(input.task));
  const relevant = input.controls.filter((control) => tokens(control.name).some((word) => wanted.has(word)));
  const ambiguous = input.ambiguous === true || relevant.length === 0 || relevant.length > 12;
  const controls = ambiguous ? [...input.controls] : relevant;
  return {
    task: input.task.slice(0, 400),
    effects: input.effects.slice(-4).map((effect) => effect.slice(0, 160)),
    controls: controls.slice(0, ambiguous ? 45 : 12),
    fallback: ambiguous ? "full" : "relevant",
    omitted: Math.max(0, input.controls.length - controls.length),
  };
}
