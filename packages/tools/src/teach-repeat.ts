/**
 * D3 — Teach-and-repeat recorder → parameterized recipe sentences.
 * B3 — Lookahead critic at ambiguous steps (3 candidates).
 * B5 — run_script sandbox escape for CSV/file transforms.
 * B4 — Behavior Best-of-N (opt-in budget).
 */

import type { FlowStep } from "./agent-harness.ts";
import { type InducedRecipe, induceRecipe, provenanceFor } from "./workflow-memory.ts";

export interface TeachEvent {
  action: string;
  label?: string;
  value?: string;
  url?: string;
}

export class TeachRecorder {
  private events: TeachEvent[] = [];
  private domain = "";
  private goal = "";

  start(domain: string, goal: string): void {
    this.domain = domain.trim().toLowerCase();
    this.goal = goal.trim();
    this.events = [];
  }

  record(event: TeachEvent): void {
    this.events.push(event);
  }

  recordedEvents(): TeachEvent[] {
    return this.events.map((event) => ({ ...event }));
  }

  toRecipe(): InducedRecipe | null {
    if (!this.domain || this.events.length === 0) return null;
    const steps: FlowStep[] = this.events.map((e) => {
      if (e.action === "click") return { action: "click", label: e.label };
      if (e.action === "dismiss_overlays") return { action: "dismiss_overlays" };
      return { action: "set_field", label: e.label, value: e.value };
    });
    const labels = this.events.map((e) => e.label).filter(Boolean) as string[];
    return induceRecipe({
      domain: this.domain,
      goal: this.goal || "Repeat recorded workflow",
      steps,
      labels,
      provenance: provenanceFor("teach"),
    });
  }
}

export interface LookaheadCandidate {
  id: string;
  action: string;
  score: number;
  reason: string;
}

/** B3 — score up to 3 candidates at an ambiguous step. */
export function lookaheadCritic(
  candidates: ReadonlyArray<{ action: string; detail?: string }>,
  context: { subgoal: string; outline: string },
): LookaheadCandidate[] {
  const goal = context.subgoal.toLowerCase();
  const outline = context.outline.toLowerCase();
  return candidates
    .slice(0, 3)
    .map((c, i) => {
      const blob = `${c.action} ${c.detail ?? ""}`.toLowerCase();
      let score = 0.2;
      const words = goal.split(/\s+/).filter((w) => w.length >= 4);
      for (const w of words) {
        if (blob.includes(w)) score += 0.2;
        if (outline.includes(w) && blob.includes(w)) score += 0.15;
      }
      if (/submit|send|pay|delete/i.test(blob) && !/submit|send|pay|delete/i.test(goal)) {
        score -= 0.4;
      }
      return {
        id: `c${i + 1}`,
        action: c.action,
        score: Math.max(0, Math.min(1, score)),
        reason: score >= 0.5 ? "Aligns with subgoal" : "Weak match; prefer safer option",
      };
    })
    .sort((a, b) => b.score - a.score);
}

/** B5 — allow only pure data transforms in a sandbox (no network, no fs escape). */
export function runScriptSandbox(
  code: string,
  input: { csv?: string; json?: unknown },
): { ok: boolean; result?: unknown; error?: string } {
  if (
    /require\s*\(|import\s+|process\.|fetch\s*\(|child_process|fs\.|net\.|eval\s*\(/i.test(code)
  ) {
    return { ok: false, error: "run_script blocked: disallowed API in sandbox." };
  }
  try {
    // Limited Function scope: only input binding.
    const fn = new Function(
      "input",
      `"use strict";\n${code}\n; return typeof result !== "undefined" ? result : null;`,
    );
    const result = fn({ csv: input.csv ?? "", json: input.json ?? null });
    return { ok: true, result };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** B4 — Best-of-N budget. */
export interface BonBudget {
  n: number;
  maxTokens: number;
  enabled: boolean;
}

export function bonBudget(env: NodeJS.ProcessEnv = process.env): BonBudget {
  const n = Math.min(5, Math.max(1, Number(env.AGENTOS_BON_N ?? 1) || 1));
  const enabled = env.AGENTOS_BON === "1" && n > 1;
  return {
    n: enabled ? n : 1,
    maxTokens: Number(env.AGENTOS_BON_MAX_TOKENS ?? 8000) || 8000,
    enabled,
  };
}

export function pickBestOfN<T extends { score: number }>(candidates: readonly T[]): T | null {
  if (!candidates.length) return null;
  return [...candidates].sort((a, b) => b.score - a.score)[0] ?? null;
}
