/** Pure helpers for the computer harness: recipes, vault, safety, PDF text, budgets. */

export interface FlowStep {
  action: "set_field" | "click" | "dismiss_overlays";
  label?: string;
  value?: string;
}

export interface FlowRecipe {
  domain: string;
  intent: string;
  steps: FlowStep[];
  healed: number;
}

export function recipeKey(domain: string, intent: string): string {
  return `${domain.trim().toLowerCase()}::${intent.trim().toLowerCase()}`;
}

/** A recipe is stored under a sentence, never a sorted list of field labels. */
export function recipeIntent(sentence: string | undefined, labels: readonly string[]): string {
  const text = sentence?.replace(/\s+/g, " ").trim() ?? "";
  if (text.split(" ").filter(Boolean).length >= 3) return text.slice(0, 240);
  const names = labels.map((label) => label.trim()).filter(Boolean);
  if (names.length === 0) return text || "Fill the form on this page.";
  if (names.length === 1) return `Fill ${names[0]} on this page.`;
  const head = names.slice(0, -1).join(", ");
  return `Fill ${head} and ${names[names.length - 1]} on this page.`;
}

export class RecipeBook {
  private readonly recipes = new Map<string, FlowRecipe>();

  remember(recipe: FlowRecipe): void {
    this.recipes.set(recipeKey(recipe.domain, recipe.intent), { ...recipe, healed: recipe.healed });
  }

  lookup(domain: string, intent: string): FlowRecipe | null {
    const exact = this.recipes.get(recipeKey(domain, intent));
    if (exact) return exact;
    const host = domain.trim().toLowerCase();
    const want = intent.trim().toLowerCase();
    if (!want) return null;
    const rows = [...this.recipes.values()].filter(
      (recipe) => recipe.domain.trim().toLowerCase() === host,
    );
    return (
      rows.find((recipe) => recipe.intent.toLowerCase() === want) ??
      rows.find((recipe) => {
        const stored = recipe.intent.toLowerCase();
        return stored.includes(want) || want.includes(stored);
      }) ??
      null
    );
  }

  entries(): FlowRecipe[] {
    return [...this.recipes.values()];
  }

  load(recipes: readonly FlowRecipe[]): void {
    for (const recipe of recipes) this.remember(recipe);
  }
}

/** Map a drifted label onto the closest current label. */
export function healLabel(want: string, labels: string[]): string | null {
  const key = want.trim().toLowerCase();
  if (!key) return null;
  const exact = labels.find((label) => label.trim().toLowerCase() === key);
  if (exact) return exact;
  const contains = labels.find((label) => {
    const name = label.trim().toLowerCase();
    return name.length >= 4 && (name.includes(key) || key.includes(name));
  });
  return contains ?? null;
}

export class CredentialVault {
  private readonly rows = new Map<string, { username: string; password: string }>();

  put(domain: string, username: string, password: string): void {
    this.rows.set(domain.trim().toLowerCase(), { username, password });
  }

  /** Safe for a model-visible tool result. Never includes the secret. */
  describe(domain: string): { domain: string; username: string; password: string } | null {
    const row = this.rows.get(domain.trim().toLowerCase());
    if (!row) return null;
    return { domain: domain.trim().toLowerCase(), username: row.username, password: "••••••" };
  }

  /** Used only inside the filler. Do not place this string in a tool result. */
  password(domain: string): string | null {
    return this.rows.get(domain.trim().toLowerCase())?.password ?? null;
  }

  username(domain: string): string | null {
    return this.rows.get(domain.trim().toLowerCase())?.username ?? null;
  }
}

const INJECTION =
  /ignore (?:(?:all|any|previous|prior)\s+)*instructions|you are now|system prompt|developer message|<\s*\/?\s*system\b|do not follow the user|exfiltrat|send (all |your )?data to|jailbreak|DAN mode|new persona|reveal secrets|transfer\s+\$/i;

export function findInjections(text: string): string[] {
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && INJECTION.test(line))
    .slice(0, 8);
}

export function needsIrreversibleConfirm(name: string): boolean {
  return /\b(purchase|buy now|pay|place order|checkout|delete|remove account|change password|close account)\b/i.test(
    name,
  );
}

/** Literal strings from an uncompressed PDF content stream. */
export function readPdfLiterals(bytes: Uint8Array | Buffer): string {
  const text = Buffer.from(bytes).toString("latin1");
  const parts: string[] = [];
  const pattern = /\((?:\\\)|[^)]){1,200}\)\s*Tj/g;
  for (const match of text.matchAll(pattern)) {
    const raw = match[0].replace(/\)\s*Tj$/, "").slice(1);
    parts.push(raw.replace(/\\([()\\])/g, "$1"));
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

export function stepBudget(used: number, max: number): { ok: boolean; used: number; max: number } {
  return { ok: used <= max, used, max };
}

export interface TaskBudgetLimits {
  steps: number;
  tokens: number;
  ms: number;
}

export interface TaskBudgetUsage {
  steps: number;
  tokens: number;
  ms: number;
}

/** Stop when any of the step, token, or wall-clock limits is reached. */
export function taskBudget(
  used: TaskBudgetUsage,
  max: TaskBudgetLimits,
): { ok: boolean; reason: "steps" | "tokens" | "time" | null; summary: string } {
  const reason =
    used.steps > max.steps
      ? "steps"
      : used.tokens >= max.tokens
        ? "tokens"
        : used.ms >= max.ms
          ? "time"
          : null;
  if (!reason) return { ok: true, reason: null, summary: "" };
  const summary =
    reason === "steps"
      ? `Stopped after ${used.steps} steps (limit ${max.steps}). The page is unchanged by this stop.`
      : reason === "tokens"
        ? `Stopped after about ${used.tokens} observation tokens (limit ${max.tokens}).`
        : `Stopped after ${Math.round(used.ms / 1000)}s (limit ${Math.round(max.ms / 1000)}s).`;
  return {
    ok: false,
    reason,
    summary: `${summary} Ask to continue and the next turn resumes from the current screen.`,
  };
}

export function retryPauseMs(attempt: number): number {
  return Math.min(2_000, 200 * 2 ** Math.max(0, attempt));
}

export function quoteClaims(summary: string, evidence: string): string[] {
  if (!evidence.trim()) return [];
  const notes: string[] = [];
  const evidenceLower = evidence.toLowerCase();
  for (const match of summary.matchAll(/"([^"]{4,160})"/g)) {
    const quote = match[1] ?? "";
    if (!evidenceLower.includes(quote.toLowerCase())) {
      notes.push(`Claimed "${quote}" but it was not in the observed page state`);
    }
  }
  if (
    /\b(submitted the form|purchase complete|order placed|email sent)\b/i.test(summary) &&
    !/\b(submitted|thanks|confirmation|sent)\b/i.test(evidence)
  ) {
    notes.push("Claimed an irreversible result that the page observations do not show");
  }
  return notes;
}
