export type TextPart = { text: string; url?: string };

const MAX_URL = 2048;
const URL_PATTERN = /(?<![\w@./-])(?:https?:\/\/|www\.)[^\s<>"'`\\]+/gi;
const PAIRS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

export function webUrl(value: string | undefined): string | undefined {
  if (!value || value.length > MAX_URL) return undefined;
  const candidate = /^www\./i.test(value) ? `https://${value}` : value;
  if (!/^https?:\/\//i.test(candidate)) return undefined;
  try {
    const url = new URL(candidate);
    if (url.username || url.password || !url.hostname) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

function trimUrl(raw: string): string {
  let value = raw;
  for (;;) {
    const last = value.at(-1) ?? "";
    if (/[.,;:!?*_~]/.test(last)) {
      value = value.slice(0, -1);
      continue;
    }
    const open = PAIRS[last];
    if (open && value.split(open).length < value.split(last).length) {
      value = value.slice(0, -1);
      continue;
    }
    return value;
  }
}

/** Splits plain text into text and web-link parts. */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let cursor = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    if (match[0].includes("…")) continue;
    const raw = trimUrl(match[0]);
    const url = webUrl(raw);
    if (!url) continue;
    const start = match.index ?? 0;
    if (start > cursor) parts.push({ text: text.slice(cursor, start) });
    parts.push({ text: raw, url });
    cursor = start + raw.length;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) });
  return parts;
}

/** Unique web links mentioned in a message, skipping code fences and images. */
export function messageLinks(content: string): string[] {
  const prose = content.replace(/```[\s\S]*?(?:```|$)/g, " ").replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  const links = new Set<string>();
  for (const part of splitLinks(prose)) if (part.url) links.add(part.url);
  return [...links];
}

export function linkLabel(url: string, withPath = false): string {
  const parsed = new URL(url);
  const host = parsed.hostname.replace(/^www\./, "");
  const path = parsed.pathname.replace(/\/$/, "");
  if (!withPath || !path) return host;
  const label = `${host}${path}`;
  return label.length > 42 ? `${label.slice(0, 41)}…` : label;
}

/** The page a tool action was pointed at, if any. */
export function stepLink(toolName: string | undefined, content: string): string | undefined {
  if (/ result$/.test(toolName ?? "")) return undefined;
  let args: Record<string, unknown>;
  try {
    const parsed = JSON.parse(content) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    args = parsed as Record<string, unknown>;
  } catch {
    if (!content.trimStart().startsWith("{")) return undefined;
    return splitLinks(content).find((part) => part.url)?.url;
  }
  for (const key of ["url", "href", "command", "text"]) {
    const value = args[key];
    if (typeof value !== "string") continue;
    const link = splitLinks(value).find((part) => part.url)?.url;
    if (link) return link;
  }
  return undefined;
}

export async function openInBrowser(value: string): Promise<void> {
  const url = webUrl(value);
  if (!url) throw new Error("Only web links can be opened in the browser.");
  if (window.agentOS?.openExternal) {
    await window.agentOS.openExternal(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}
