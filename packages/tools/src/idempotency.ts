/**
 * C4 — Idempotency guard before re-submit after timeout.
 * Scan confirmation text / sent state so we do not double-submit.
 */

const CONFIRMATION =
  /\b(thank you|thanks for|submitted|submission received|order (placed|confirmed)|payment (successful|complete)|email sent|message sent|successfully sent|your (order|request|response) has been|confirmation (number|email|code))\b/i;

const SENT_COMPOSER =
  /\b(message sent|delivered|sent just now|sending\b)/i;

const ALREADY_DONE =
  /\b(already (submitted|sent|paid|registered)|duplicate|you have already)\b/i;

export interface IdempotencyScan {
  /** Do not re-submit; treat as success or skip. */
  skipResubmit: boolean;
  reason: string;
  matched?: string;
}

/** Scan page text / outline before retrying a submit-like action after timeout. */
export function scanIdempotency(
  text: string,
  opts?: { action?: string; targetName?: string },
): IdempotencyScan {
  const blob = text.slice(0, 20_000);
  const submitLike =
    !opts?.action ||
    /submit|send|click/i.test(opts.action) ||
    /\b(submit|send|pay|purchase|checkout|confirm|place order)\b/i.test(opts.targetName ?? "");

  if (!submitLike) {
    return { skipResubmit: false, reason: "action is not submit-like" };
  }

  const already = blob.match(ALREADY_DONE);
  if (already) {
    return {
      skipResubmit: true,
      reason: "Page says the action was already completed.",
      matched: already[0],
    };
  }
  const conf = blob.match(CONFIRMATION);
  if (conf) {
    return {
      skipResubmit: true,
      reason: "Confirmation text present; do not re-submit.",
      matched: conf[0],
    };
  }
  const sent = blob.match(SENT_COMPOSER);
  if (sent) {
    return {
      skipResubmit: true,
      reason: "Composer shows sent/delivered state.",
      matched: sent[0],
    };
  }
  return { skipResubmit: false, reason: "no confirmation detected" };
}

/** True when a timeout recovery should call scanIdempotency first. */
export function shouldGuardResubmit(errorClass: string, action: string): boolean {
  return (
    (errorClass === "timeout" || errorClass === "unknown") &&
    /\b(type|click|key|submit|fill_form|set_field)\b/i.test(action)
  );
}
