export const PASTE_TEXT_CHAR_LIMIT = 2_000;
export const PASTE_TEXT_LINE_LIMIT = 40;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_PROMPT_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export type PasteKind = "inline" | "text-chip" | "files" | "link";

export type PromptExtra = {
  kind?: string;
  text?: string;
  name?: string;
  uri?: string;
};

export function lineCount(text: string): number {
  if (!text) return 0;
  return text.split(/\r\n|\n|\r/).length;
}

export function pastedTextLabel(text: string): string {
  const lines = lineCount(text);
  return `Pasted text · ${lines} line${lines === 1 ? "" : "s"}`;
}

export function isLoneUrl(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || /[\r\n]/.test(trimmed)) return false;
  return /^https?:\/\/\S+$/i.test(trimmed);
}

/** Files win. Shift keeps long text inline. A lone URL becomes a link chip. */
export function classifyPaste(input: {
  shiftKey: boolean;
  plainText: string;
  fileCount: number;
}): PasteKind {
  if (input.fileCount > 0) return "files";
  const text = input.plainText ?? "";
  if (!text) return "inline";
  if (input.shiftKey) return "inline";
  if (isLoneUrl(text)) return "link";
  if (text.length > PASTE_TEXT_CHAR_LIMIT || lineCount(text) > PASTE_TEXT_LINE_LIMIT) {
    return "text-chip";
  }
  return "inline";
}

export function attachmentRejectReason(
  name: string,
  size: number,
  usedBytes: number,
): string | null {
  if (size < 1) return `${name || "That file"} is empty.`;
  if (size > MAX_ATTACHMENT_BYTES)
    return `${name || "That file"} is over 10 MB. Try a smaller file.`;
  if (usedBytes + size > MAX_PROMPT_ATTACHMENT_BYTES) {
    return "Those files together are over 25 MB.";
  }
  return null;
}

/** Grow with the text, then scroll once the box is about 40% of the window. */
export function composerBoxHeight(scrollHeight: number, viewportHeight: number): number {
  const cap = Math.max(160, Math.round(viewportHeight * 0.4));
  return Math.min(cap, Math.max(40, scrollHeight));
}

export function composeOutgoingPrompt(draft: string, extras: readonly PromptExtra[]): string {
  const parts = [draft.trim()];
  for (const extra of extras) {
    const text = extra.text?.trim();
    if (!text) continue;
    if (extra.kind !== "text" && extra.kind !== "link") continue;
    if (draft.includes(text)) continue;
    parts.push(text);
  }
  return parts.filter(Boolean).join("\n\n");
}

export function visibleOutgoingText(draft: string, extras: readonly PromptExtra[]): string {
  const labels = extras
    .filter(
      (extra) =>
        extra.kind === "text" ||
        extra.kind === "link" ||
        extra.kind === "image" ||
        extra.kind === "file",
    )
    .map((extra) => extra.name || extra.text || "")
    .filter(Boolean);
  return [draft.trim(), ...labels].filter(Boolean).join("\n");
}

export function draftStorageKey(conversationId: string): string {
  return `agentos:draft:${conversationId}`;
}

export function hostFromUrl(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}
