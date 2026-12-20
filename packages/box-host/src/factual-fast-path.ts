import { isComputerModeTask } from "./computer-mode.ts";

const FACTUAL_START =
  /^(what|who|when|where|why|which|how|is|are|did|does|do|was|were|whats|what's)\b/i;
const FACTUAL_TOPIC = /\b(score|weather|price|population|capital|winner|time|date)\b/i;
const MAKE_SOMETHING =
  /\b(pdf|spreadsheet|slide|email|file|download|upload|create|make|write|draw|design)\b/i;

/**
 * Short questions that search can answer. Computer-mode phrasing and
 * “make me a file” stay on the normal tool path.
 */
export function isFactualLookup(prompt: string): boolean {
  const text = prompt.trim();
  if (!text || text.length > 280) return false;
  if (isComputerModeTask(text) || MAKE_SOMETHING.test(text)) return false;
  return FACTUAL_START.test(text) || FACTUAL_TOPIC.test(text);
}

/** Search is unavailable, not merely empty. Do not boot a browser for a missing key. */
export function lookupConfigError(result: unknown): boolean {
  if (!result || typeof result !== "object") return false;
  const error = (result as { error?: unknown }).error;
  return typeof error === "string" && /api_key|not set|not configured/i.test(error);
}

/** True when a search or fetch did not return anything the model can cite. */
export function lookupMissed(tool: string, result: unknown, isError: boolean): boolean {
  if (tool !== "SearchWeb" && tool !== "FetchURL") return false;
  if (isError) return true;
  if (!result || typeof result !== "object") return true;
  const row = result as Record<string, unknown>;
  if (typeof row.error === "string" && row.error.trim()) return true;
  if (tool === "SearchWeb") return !Array.isArray(row.results) || row.results.length === 0;
  const text = row.text ?? row.content ?? row.body;
  return typeof text !== "string" || text.trim().length === 0;
}

const REPEATABLE_HOST_POLL_ACTIONS = new Set(["wait", "screenshot", "elements", "windows"]);

/** Consecutive identical tool call. The browser already blocks this; the turn loop should too. */
export function sameToolSignature(
  name: string,
  args: unknown,
  previous: string,
): { signature: string; repeated: boolean } {
  let encoded = "";
  try {
    encoded = JSON.stringify(args ?? {});
  } catch {
    encoded = "";
  }
  const signature = `${name}:${encoded}`;
  if (name === "HostComputer" && args && typeof args === "object" && !Array.isArray(args)) {
    const action = String((args as Record<string, unknown>).action ?? "");
    if (REPEATABLE_HOST_POLL_ACTIONS.has(action)) {
      return { signature, repeated: false };
    }
  }
  return { signature, repeated: previous.length > 0 && signature === previous };
}
