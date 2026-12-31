/**
 * Optional Codex answer-only path. Off unless AGENTOS_CODEX_ANSWER=1.
 * It never extracts login tokens, never runs tools, and fails closed when
 * answer-only isolation cannot be proven.
 */

export function codexAnswerEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.AGENTOS_CODEX_ANSWER === "1";
}

export interface CodexAnswerRequest {
  installed?: boolean;
  signedIn?: boolean;
  tools?: unknown;
  sideEffects?: unknown;
}

export type CodexAnswerDecision =
  | { ok: true; mode: "answer-only" }
  | { ok: false; error: string };

export function decideCodexAnswer(
  request: CodexAnswerRequest,
  env: Record<string, string | undefined> = process.env,
): CodexAnswerDecision {
  if (!codexAnswerEnabled(env)) return { ok: false, error: "codex answer mode is off" };
  if (request.installed !== true) return { ok: false, error: "codex is not installed" };
  if (request.signedIn !== true) return { ok: false, error: "codex is not signed in" };
  if (request.tools !== undefined || request.sideEffects !== undefined) {
    return { ok: false, error: "codex answer mode rejects tools and side effects" };
  }
  return { ok: true, mode: "answer-only" };
}
