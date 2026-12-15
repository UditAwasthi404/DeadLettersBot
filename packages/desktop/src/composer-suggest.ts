export type ComposerSurface = "chat" | "host" | "vm";

export type ComposerToken = {
  kind: "slash" | "mention";
  query: string;
  start: number;
};

export type ComposerSuggestion = {
  id: string;
  label: string;
  hint: string;
  insert: string;
  action?: "computer" | "routine" | "model" | "clear";
};

export const SLASH_COMMANDS: readonly ComposerSuggestion[] = [
  { id: "routine", label: "Routine", hint: "Open routines", insert: "", action: "routine" },
  {
    id: "computer",
    label: "Computer",
    hint: "Run this on this PC",
    insert: "",
    action: "computer",
  },
  { id: "model", label: "Model", hint: "Choose the model", insert: "", action: "model" },
  { id: "clear", label: "Clear", hint: "Clear this chat", insert: "", action: "clear" },
];

/** The / or @ token touching the caret, if the user is still typing it. */
export function activeToken(text: string, caret: number): ComposerToken | null {
  const safeCaret = Math.max(0, Math.min(caret, text.length));
  const upto = text.slice(0, safeCaret);
  const match = upto.match(/(^|\s)([/@])([^\s]*)$/);
  if (!match) return null;
  const sigil = match[2];
  const query = match[3] ?? "";
  return {
    kind: sigil === "/" ? "slash" : "mention",
    query,
    start: safeCaret - query.length - 1,
  };
}

export function filterSlash(query: string): ComposerSuggestion[] {
  const needle = query.trim().toLowerCase();
  return SLASH_COMMANDS.filter((command) => command.label.toLowerCase().startsWith(needle));
}

export function filterMentions(
  query: string,
  options: readonly { id: string; label: string; hint: string }[],
): ComposerSuggestion[] {
  const needle = query.trim().toLowerCase();
  return options
    .filter((option) => option.label.toLowerCase().includes(needle))
    .slice(0, 8)
    .map((option) => ({
      id: option.id,
      label: option.label,
      hint: option.hint,
      insert: `@${option.label} `,
    }));
}

export function applyToken(
  text: string,
  token: ComposerToken,
  caret: number,
  insert: string,
): { text: string; caret: number } {
  const next = `${text.slice(0, token.start)}${insert}${text.slice(caret)}`;
  return { text: next, caret: token.start + insert.length };
}

/** VM mode must say so, or the factual path will keep the browser closed. This PC must not say "browser". */
export function withComposerMode(prompt: string, surface: ComposerSurface): string {
  const trimmed = prompt.trim();
  if (!trimmed || surface === "chat") return trimmed;
  if (surface === "host") {
    if (/\b(this pc|my computer|my pc)\b/i.test(trimmed)) return trimmed;
    return `On this PC, ${trimmed}`;
  }
  if (/\b(computer|browser|desktop)\b/i.test(trimmed)) return trimmed;
  return `Use the computer browser to ${trimmed}`;
}
