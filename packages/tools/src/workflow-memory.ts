/**
 * D1 — Workflow induction (AWM-lite): abstract trajectory → parameterized recipe.
 * D2 — Site knowledge cards (per-domain quirks).
 * D4 — Memory provenance: source + trust; page-derived cannot authorize actions.
 */

import { createHash } from "node:crypto";
import type { FlowRecipe, FlowStep } from "./agent-harness.ts";
import { RecipeBook, recipeKey } from "./agent-harness.ts";

export type MemorySource = "user" | "validated_run" | "page" | "teach" | "import";
export type MemoryTrust = "high" | "medium" | "low" | "untrusted";

export interface MemoryProvenance {
  source: MemorySource;
  trust: MemoryTrust;
  /** Page-derived memory must never authorize irreversible actions. */
  canAuthorize: boolean;
  capturedAt: string;
  url?: string;
}

export function provenanceFor(source: MemorySource, url?: string): MemoryProvenance {
  const trust: MemoryTrust =
    source === "user" || source === "validated_run"
      ? "high"
      : source === "teach"
        ? "medium"
        : source === "import"
          ? "medium"
          : "untrusted";
  return {
    source,
    trust,
    canAuthorize: source === "user" || source === "validated_run" || source === "teach",
    capturedAt: new Date().toISOString(),
    url,
  };
}

export interface SiteCard {
  domain: string;
  quirks: string[];
  provenance: MemoryProvenance;
}

export interface InducedRecipe extends FlowRecipe {
  sentence: string;
  embeddingText: string;
  provenance: MemoryProvenance;
  params: string[];
}

/** Abstract a validated trajectory into a parameterized sentence recipe. */
export function induceRecipe(input: {
  domain: string;
  goal: string;
  steps: FlowStep[];
  labels?: string[];
  provenance?: MemoryProvenance;
}): InducedRecipe {
  const params = (input.labels ?? [])
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 12);
  const sentence = parameterizeSentence(input.goal, params);
  const provenance = input.provenance ?? provenanceFor("validated_run");
  return {
    domain: input.domain.trim().toLowerCase(),
    intent: sentence,
    sentence,
    embeddingText: `${input.domain} ${sentence} ${params.join(" ")}`.toLowerCase(),
    steps: input.steps,
    healed: 0,
    params,
    provenance,
  };
}

function parameterizeSentence(goal: string, params: string[]): string {
  let text = goal.replace(/\s+/g, " ").trim().slice(0, 240);
  for (let i = 0; i < params.length; i++) {
    const p = params[i];
    if (!p) continue;
    if (p.length < 2) continue;
    const re = new RegExp(escapeReg(p), "ig");
    text = text.replace(re, `{${i + 1}}`);
  }
  if (!text)
    text = params.length ? `Fill ${params.map((_, i) => `{${i + 1}}`).join(", ")}` : "Do the task";
  return text;
}

function escapeReg(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Very small bag-of-words similarity for recipe retrieve into Manager prompt. */
export function embedText(text: string): Float32Array {
  const dims = 64;
  const out = new Float32Array(dims);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  for (const tok of tokens) {
    const h = createHash("sha256").update(tok).digest();
    const idx = (h[0] ?? 0) % dims;
    out[idx] = (out[idx] ?? 0) + 1;
  }
  let norm = 0;
  for (let i = 0; i < dims; i++) norm += (out[i] ?? 0) ** 2;
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < dims; i++) out[i] = (out[i] ?? 0) / norm;
  return out;
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += (a[i] ?? 0) * (b[i] ?? 0);
  return s;
}

export class WorkflowMemory {
  private readonly book = new RecipeBook();
  private readonly induced = new Map<string, InducedRecipe>();
  private readonly cards = new Map<string, SiteCard>();

  rememberInduced(recipe: InducedRecipe): void {
    this.book.remember(recipe);
    this.induced.set(recipeKey(recipe.domain, recipe.intent), recipe);
  }

  /** Retrieve top-k recipes by embedding similarity for Manager prompt. */
  retrieve(domain: string, query: string, k = 3): InducedRecipe[] {
    const q = embedText(`${domain} ${query}`);
    const host = domain.trim().toLowerCase();
    const rows = [...this.induced.values()].filter((r) => r.domain === host || !host);
    return rows
      .map((r) => ({ r, score: cosine(q, embedText(r.embeddingText)) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, k)
      .map((x) => x.r);
  }

  putSiteCard(card: SiteCard): void {
    this.cards.set(card.domain.trim().toLowerCase(), card);
  }

  siteCard(domain: string): SiteCard | null {
    return this.cards.get(domain.trim().toLowerCase()) ?? null;
  }

  /** D4: page-derived memory cannot authorize. */
  mayAuthorize(prov: MemoryProvenance, actionName: string): boolean {
    if (!prov.canAuthorize || prov.source === "page" || prov.trust === "untrusted") return false;
    if (/\b(purchase|pay|delete|submit|send)\b/i.test(actionName) && prov.trust === "low") {
      return false;
    }
    return true;
  }

  lookupRecipe(domain: string, intent: string): FlowRecipe | null {
    return this.book.lookup(domain, intent);
  }

  inducedEntries(): InducedRecipe[] {
    return [...this.induced.values()];
  }

  siteCards(): SiteCard[] {
    return [...this.cards.values()];
  }

  loadInduced(recipes: readonly InducedRecipe[]): void {
    for (const recipe of recipes) this.rememberInduced(recipe);
  }

  loadCards(cards: readonly SiteCard[]): void {
    for (const card of cards) this.putSiteCard(card);
  }
}

export function formatRecipesForPrompt(recipes: readonly InducedRecipe[]): string {
  if (!recipes.length) return "";
  return [
    "Known recipes for this site (use as hints; still verify):",
    ...recipes.map((r, i) => `${i + 1}. ${r.sentence} (trust=${r.provenance.trust})`),
  ].join("\n");
}
