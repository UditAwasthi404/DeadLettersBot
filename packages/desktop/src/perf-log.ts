/**
 * Content-free, bounded lines for the local runs.jsonl. Mirrors the run log in
 * packages/box-host/src/run-trace.ts, which Electron main cannot import.
 */

const TIMING_SECRET_PATTERNS = [
  /\b(?:sk|rk|pk|api|key|token)[-_]?[A-Za-z0-9]{16,}\b/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bAIza[0-9A-Za-z\-_]{20,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\b(?:gsk|xai|ghp|gho|github_pat|nvapi)[-_][A-Za-z0-9_-]{16,}/,
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\bBearer\s+[A-Za-z0-9._\-+/=]{12,}/i,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b/,
  /(?:^|\n)\s*(?:export\s+)?[A-Z][A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|API_KEY|PRIVATE_KEY|ACCESS_KEY)[A-Z0-9_]*\s*=\s*[^\n]+/,
  /\b(?:password|passwd|passcode|pwd|otp|2fa|cvv|cvc|pin)\b\s*[:=]\s*[^\s,;]+/i,
  /-----BEGIN [A-Z ]+-----/,
];

function timingLuhn(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function timingStringHasSecret(text: string): boolean {
  // A UUID can contain a digit run that happens to pass the card checksum.
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) return false;
  if (TIMING_SECRET_PATTERNS.some((pattern) => pattern.test(text))) return true;
  for (const match of text.match(/\b(?:\d[ -]*?){13,19}\b/g) ?? []) {
    const digits = match.replace(/\D/g, "");
    if (digits.length >= 13 && digits.length <= 19 && timingLuhn(digits)) return true;
  }
  return false;
}

const RUN_LOG_LIMIT = 32_000;
const RUN_LOG_CONTENT =
  /^(?:prompt|promptPreview|taskPrompt|userPrompt|screenText|ocrText|text|value|fieldValue|draftText|output|content|args|frontWindow|windowTitle|hwnd|handle|windowHandle|nativeHandle|identity)$/i;

function scrubRunLog(value: unknown, depth = 0): unknown {
  if (depth > 12) return undefined;
  if (typeof value === "string") {
    return timingStringHasSecret(value) ? "[redacted]" : value;
  }
  if (Array.isArray(value)) return value.map((item) => scrubRunLog(item, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (RUN_LOG_CONTENT.test(key) || item === undefined) continue;
      out[key] = scrubRunLog(item, depth + 1);
    }
    return out;
  }
  return value;
}

const runLogSize = (value: unknown) => JSON.stringify(value)?.length ?? 0;

/** Keep scalars and summaries, then as many leading details as fit. */
function boundRunLog(record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { truncated: true, droppedDetails: 0 };
  const lists: Array<{ target: Record<string, unknown>; key: string; items: unknown[] }> = [];
  let dropped = 0;
  let budget = RUN_LOG_LIMIT - 200;

  const keep = (target: Record<string, unknown>, key: string, value: unknown, cap: number) => {
    const size = runLogSize(value) + key.length + 4;
    if (size > cap || size > budget || Object.keys(target).length > 64) {
      dropped += Array.isArray(value) ? Math.max(1, value.length) : 1;
      return;
    }
    target[key] = value;
    budget -= size;
  };
  const place = (target: Record<string, unknown>, key: string, value: unknown) => {
    if (key.length > 64) {
      dropped += 1;
    } else if (Array.isArray(value)) {
      if (lists.length >= 16) dropped += Math.max(1, value.length);
      else {
        target[key] = [];
        budget -= key.length + 6;
        lists.push({ target, key, items: value });
      }
    } else {
      keep(target, key, value, typeof value === "string" ? 256 : 8_000);
    }
  };

  // Summaries first so details can never crowd them out.
  if (record.stages !== undefined) keep(out, "stages", record.stages, 12_000);
  for (const [key, value] of Object.entries(record)) {
    if (key === "stages" || key === "truncated" || key === "droppedDetails") continue;
    if (key === "turn" && value && typeof value === "object" && !Array.isArray(value)) {
      const turn: Record<string, unknown> = {};
      out.turn = turn;
      for (const [inner, item] of Object.entries(value)) place(turn, inner, item);
    } else {
      place(out, key, value);
    }
  }
  // Interleave so one long list cannot starve the others.
  const open = lists.map((list) => ({ ...list, next: 0 }));
  for (let progress = true; progress; ) {
    progress = false;
    for (const list of open) {
      if (list.next >= list.items.length) continue;
      const item = list.items[list.next];
      const size = runLogSize(item) + 1;
      if (size > budget) {
        dropped += list.items.length - list.next;
        list.next = list.items.length;
        continue;
      }
      (list.target[list.key] as unknown[]).push(item);
      budget -= size;
      list.next += 1;
      progress = true;
    }
  }
  out.droppedDetails = dropped;
  return out;
}

export function perfLogLine(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const safe = scrubRunLog(value) as Record<string, unknown>;
  const line = `${JSON.stringify(safe)}\n`;
  return line.length > RUN_LOG_LIMIT ? `${JSON.stringify(boundRunLog(safe))}\n` : line;
}
