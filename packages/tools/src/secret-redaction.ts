/**
 * Fast outbound secret redaction for cloud inference, logs, and traces.
 * Password pixels are masked separately via bounding boxes.
 */

export interface SecretRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const API_KEY =
  /\b(?:sk|rk|pk|api|key|token)[-_]?[A-Za-z0-9]{16,}\b|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bAIza[0-9A-Za-z\-_]{20,}\b|\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._\-+/=]{12,}/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b/g;
const CARD = /\b(?:\d[ -]*?){13,19}\b/g;
const ENV_LINE =
  /(?:^|\n)\s*(?:export\s+)?([A-Z][A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|API_KEY|PRIVATE_KEY|ACCESS_KEY)[A-Z0-9_]*)\s*=\s*([^\n]+)/g;
const PASSWORD_ASSIGN =
  /\b(password|passwd|passcode|pwd|otp|2fa|cvv|cvc|pin)\b(\s*[:=]\s*)([^\s,;]+)/gi;
const PEM = /-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/g;

function luhnOk(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = digits.charCodeAt(i) - 48;
    if (n < 0 || n > 9) return false;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function redactCards(text: string): string {
  return text.replace(CARD, (match) => {
    const digits = match.replace(/\D/g, "");
    if (digits.length < 13 || digits.length > 19) return match;
    if (!luhnOk(digits)) return match;
    return "[card]";
  });
}

/** Scrub API keys, bearer tokens, cards, password assignments, and .env secrets. */
export function redactSecrets(text: string): string {
  if (!text) return text;
  let out = text.replace(PEM, "[secret]");
  out = out.replace(JWT, "[secret]");
  out = out.replace(BEARER, "Bearer [secret]");
  out = out.replace(API_KEY, "[secret]");
  out = out.replace(ENV_LINE, (_m, key: string) => `${key}=[secret]`);
  out = out.replace(PASSWORD_ASSIGN, (_m, key: string, sep: string) => `${key}${sep}[secret]`);
  out = redactCards(out);
  return out;
}

export function redactUnknown(value: unknown): unknown {
  if (typeof value === "string") return redactSecrets(value);
  if (Array.isArray(value)) return value.map((item) => redactUnknown(item));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (/password|passwd|secret|token|otp|cvv|cvc|authorization/i.test(key)) {
        out[key] = "[secret]";
      } else {
        out[key] = redactUnknown(item);
      }
    }
    return out;
  }
  return value;
}

export function redactModelMessages<T extends { content: string; images?: unknown }>(
  messages: readonly T[],
  options: { dropImages?: boolean } = {},
): T[] {
  return messages.map((message) => ({
    ...message,
    content: redactSecrets(message.content),
    ...(options.dropImages ? { images: undefined } : {}),
  }));
}

export function isLoopbackProvider(providerId: string, baseUrl?: string): boolean {
  const id = providerId.toLowerCase();
  if (id.includes("ollama") || id.includes("mock")) return true;
  if (!baseUrl) return false;
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

/**
 * Paint solid masks over sensitive rectangles in a BGRA/RGBA bitmap.
 * Coordinates are pixels in the same buffer.
 */
export function maskSensitiveRects(
  pixels: Uint8Array | Buffer,
  width: number,
  height: number,
  rects: readonly SecretRect[],
  fill: readonly [number, number, number, number] = [18, 18, 18, 255],
): number {
  if (width <= 0 || height <= 0 || pixels.length < width * height * 4) return 0;
  let painted = 0;
  for (const rect of rects) {
    const x0 = Math.max(0, Math.floor(rect.x));
    const y0 = Math.max(0, Math.floor(rect.y));
    const x1 = Math.min(width, Math.ceil(rect.x + rect.w));
    const y1 = Math.min(height, Math.ceil(rect.y + rect.h));
    if (x1 <= x0 || y1 <= y0) continue;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const i = (y * width + x) * 4;
        pixels[i] = fill[0];
        pixels[i + 1] = fill[1];
        pixels[i + 2] = fill[2];
        pixels[i + 3] = fill[3];
      }
    }
    painted += 1;
  }
  return painted;
}

export function passwordRectsFromElements(
  elements: ReadonlyArray<{
    isPassword?: boolean;
    name?: string;
    role?: string;
    x: number;
    y: number;
    w: number;
    h: number;
  }>,
): SecretRect[] {
  return elements
    .filter(
      (el) =>
        el.isPassword === true ||
        (/\b(password|passcode|otp|cvv|cvc)\b/i.test(el.name ?? "") &&
          /edit|combobox|document/i.test(el.role ?? "Edit")),
    )
    .map((el) => ({ x: el.x, y: el.y, w: el.w, h: el.h }));
}
