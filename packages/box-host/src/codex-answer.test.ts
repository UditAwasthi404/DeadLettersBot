import { describe, expect, test } from "bun:test";
import { codexAnswerEnabled, decideCodexAnswer } from "./codex-answer.ts";

describe("codex answer-only", () => {
  test("stays off unless the flag is exactly 1", () => {
    expect(codexAnswerEnabled({})).toBe(false);
    expect(decideCodexAnswer({ installed: true, signedIn: true }, {}).ok).toBe(false);
  });

  test("fails closed without installation, sign-in, or answer-only isolation", () => {
    const env = { AGENTOS_CODEX_ANSWER: "1" };
    expect(decideCodexAnswer({ signedIn: true }, env)).toEqual({ ok: false, error: "codex is not installed" });
    expect(decideCodexAnswer({ installed: true }, env)).toEqual({ ok: false, error: "codex is not signed in" });
    expect(decideCodexAnswer({ installed: true, signedIn: true, tools: ["shell"] }, env).ok).toBe(false);
    expect(decideCodexAnswer({ installed: true, signedIn: true }, env)).toEqual({
      ok: true,
      mode: "answer-only",
    });
  });
});
