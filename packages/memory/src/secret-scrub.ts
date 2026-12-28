/** Local secret scrubber so memory persistence never stores credentials. */

const API_KEY =
  /\b(?:sk|rk|pk|api|key|token)[-_]?[A-Za-z0-9]{16,}\b|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bAIza[0-9A-Za-z\-_]{20,}\b|\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._\-+/=]{12,}/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b/g;
const PASSWORD_ASSIGN =
  /\b(password|passwd|passcode|pwd|otp|2fa|cvv|cvc|pin)\b(\s*[:=]\s*)([^\s,;]+)/gi;
const PEM = /-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/g;

export function scrubMemorySecrets(text: string): string {
  if (!text) return text;
  let out = text.replace(PEM, "[secret]");
  out = out.replace(JWT, "[secret]");
  out = out.replace(BEARER, "Bearer [secret]");
  out = out.replace(API_KEY, "[secret]");
  out = out.replace(PASSWORD_ASSIGN, (_m, key: string, sep: string) => `${key}${sep}[secret]`);
  return out;
}

export function looksLikeSecret(text: string): boolean {
  return scrubMemorySecrets(text) !== text;
}
