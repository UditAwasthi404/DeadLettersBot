const COMPUTER_PREFIX = /^use the computer browser to\s+/i;
const LEADING =
  /^(please|can you|could you|would you|tell me|show me|help me|i want to|i need to)\s+/i;
const SKIP_LEADING = new Set([
  "what",
  "what's",
  "whats",
  "is",
  "are",
  "the",
  "a",
  "an",
  "of",
  "do",
  "does",
  "did",
  "how",
  "to",
  "me",
  "my",
  "for",
  "about",
  "please",
]);
const SKIP_MIDDLE = new Set(["the", "a", "an", "of"]);

/** Plain text of user, assistant, and tool turns, for sidebar search. */
type SearchMessage = { role: string; content: string };

// The sidebar rebuilds search text on every app render, so reuse each message's text.
const searchSnippets = new WeakMap<SearchMessage, { content: string; text: string }>();

function searchTextOf(message: SearchMessage): string {
  const cached = searchSnippets.get(message);
  if (cached && cached.content === message.content) return cached.text;
  const text = message.content.replace(/\s+/g, " ").trim().slice(0, 400);
  searchSnippets.set(message, { content: message.content, text });
  return text;
}

export function messageSearchText(messages: readonly SearchMessage[] | undefined): string {
  if (!messages?.length) return "";
  const parts: string[] = [];
  for (const message of messages) {
    if (message.role !== "user" && message.role !== "assistant" && message.role !== "tool")
      continue;
    const text = searchTextOf(message);
    if (text) parts.push(text);
  }
  return parts.join("\n");
}

/** A short window around the first match. */
export function searchSnippet(text: string, query: string, radius = 48): string {
  const needle = query.trim();
  if (!needle) return "";
  const at = text.toLowerCase().indexOf(needle.toLowerCase());
  if (at < 0) return "";
  const start = Math.max(0, at - radius);
  const end = Math.min(text.length, at + needle.length + radius);
  const slice = text.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${slice}${end < text.length ? "…" : ""}`;
}

/** A 3–6 word chat title. Short prompts stay short. */
export function chatTitleFromPrompt(prompt: string): string {
  let text = prompt.replace(/\s+/g, " ").trim();
  if (!text) return "New chat";
  text = text.replace(COMPUTER_PREFIX, "");
  let previous = "";
  while (text && text !== previous) {
    previous = text;
    text = text.replace(LEADING, "").trim();
  }
  const raw = text.split(" ").filter(Boolean);
  const kept: string[] = [];
  for (const word of raw) {
    const bare = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (!bare) continue;
    const lower = bare.toLowerCase();
    if (kept.length === 0 && SKIP_LEADING.has(lower)) continue;
    if (SKIP_MIDDLE.has(lower)) continue;
    kept.push(bare);
    if (kept.length === 6) break;
  }
  const words =
    kept.length >= 3
      ? kept
      : raw
          .slice(0, 6)
          .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
          .filter(Boolean);
  if (!words.length) return "New chat";
  const title = words.join(" ");
  return title.charAt(0).toUpperCase() + title.slice(1);
}

export function splitHighlight(
  text: string,
  query: string,
): Array<{ text: string; match: boolean }> {
  const needle = query.trim();
  if (!needle) return [{ text, match: false }];
  const lower = text.toLowerCase();
  const target = needle.toLowerCase();
  const parts: Array<{ text: string; match: boolean }> = [];
  let start = 0;
  let index = lower.indexOf(target, start);
  if (index < 0) return [{ text, match: false }];
  while (index >= 0) {
    if (index > start) parts.push({ text: text.slice(start, index), match: false });
    parts.push({ text: text.slice(index, index + target.length), match: true });
    start = index + target.length;
    if (!target.length) break;
    index = lower.indexOf(target, start);
  }
  if (start < text.length) parts.push({ text: text.slice(start), match: false });
  return parts;
}

export function splitPinned<T extends { id: string }>(
  items: readonly T[],
  pinnedIds: readonly string[],
): { pinned: T[]; rest: T[] } {
  const order = new Map(pinnedIds.map((id, index) => [id, index]));
  const pinned = items
    .filter((item) => order.has(item.id))
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  const rest = items.filter((item) => !order.has(item.id));
  return { pinned, rest };
}
