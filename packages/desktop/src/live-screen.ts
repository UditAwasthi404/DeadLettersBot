/**
 * Live screen frames leave the device only after a trusted mask.
 * Capture itself stays in the host session and requires host opt-in.
 */

export function liveScreenGate(
  env: Record<string, string | undefined>,
  optedIn: boolean,
): { ok: true } | { ok: false; error: string } {
  if (env.AGENTOS_GEMINI_LIVE !== "1") return { ok: false, error: "live mode is off" };
  if (!optedIn) return { ok: false, error: "host control is off, so the screen was not captured" };
  return { ok: true };
}

export function maskedFrameMayLeave(input: {
  maskOk: boolean;
  jpegBytes: number;
}): { ok: true } | { ok: false; error: string } {
  if (!input.maskOk) return { ok: false, error: "screen masking is uncertain" };
  if (input.jpegBytes <= 0 || input.jpegBytes > 120_000) {
    return { ok: false, error: "masked screen frame is missing or too large" };
  }
  return { ok: true };
}
