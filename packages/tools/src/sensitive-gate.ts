/**
 * Structural password / 2FA / payment detection before type, click, or submit.
 */

import type { SensitiveReason } from "@agentos/shared";

export interface SensitiveObservation {
  action?: string;
  windowTitle?: string;
  url?: string;
  domain?: string;
  elementName?: string;
  elementRole?: string;
  isPassword?: boolean;
  inputType?: string;
  autocomplete?: string;
  text?: string;
  command?: string;
  submit?: boolean;
}

export interface SensitiveGateHit {
  sensitive: boolean;
  reason: SensitiveReason | null;
  skipScreenshot: boolean;
  detail: string;
}

const PASSWORD_TITLE = /password|passcode|sign[\s-]?in|log[\s-]?in|credential|unlock/i;
const TWO_FACTOR =
  /\b(2fa|mfa|otp|one[-\s]?time(?:\s+code)?|authenticator|verification code|security code|two[-\s]?factor)\b/i;
const PAYMENT =
  /\b(checkout|payment|pay now|purchase|billing|cart|credit card|card number|cvv|cvc|place order)\b/i;
const DESTRUCTIVE =
  /\b(rm\s+-rf|remove-item|format\s+|reg(?:edit)?\s+delete|drop\s+table|permanently delete)\b/i;
const PASSWORD_AUTOCOMPLETE = /^(current-password|new-password|one-time-code)$/i;
const PAYMENT_AUTOCOMPLETE = /^(cc-number|cc-csc|cc-exp|cc-exp-month|cc-exp-year|cc-name)$/i;

function hostOf(url?: string, domain?: string): string {
  if (domain?.trim()) return domain.trim().toLowerCase();
  if (!url) return "";
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

export function detectSensitiveSurface(input: SensitiveObservation): SensitiveGateHit {
  const action = (input.action ?? "").toLowerCase();
  const mutating =
    action === "type" ||
    action === "click" ||
    action === "double_click" ||
    action === "key" ||
    action === "submit" ||
    input.submit === true;
  const blob = [
    input.windowTitle,
    input.url,
    input.domain,
    input.elementName,
    input.text,
    input.command,
    hostOf(input.url, input.domain),
  ]
    .filter(Boolean)
    .join(" ");

  if (input.isPassword === true || (input.inputType ?? "").toLowerCase() === "password") {
    return {
      sensitive: true,
      reason: "password",
      skipScreenshot: true,
      detail: "Password field detected (UIA IsPassword or input type=password).",
    };
  }
  const autocomplete = (input.autocomplete ?? "").trim();
  if (PASSWORD_AUTOCOMPLETE.test(autocomplete) || autocomplete.toLowerCase() === "one-time-code") {
    const reason: SensitiveReason = /one-time-code/i.test(autocomplete) ? "2fa" : "password";
    return {
      sensitive: true,
      reason,
      skipScreenshot: true,
      detail: `Sensitive autocomplete="${autocomplete}".`,
    };
  }
  if (PAYMENT_AUTOCOMPLETE.test(autocomplete)) {
    return {
      sensitive: true,
      reason: "payment",
      skipScreenshot: true,
      detail: `Payment autocomplete="${autocomplete}".`,
    };
  }
  if (mutating && TWO_FACTOR.test(blob)) {
    return {
      sensitive: true,
      reason: "2fa",
      skipScreenshot: true,
      detail: "2FA / OTP surface detected from URL, title, or control name.",
    };
  }
  if (mutating && (PASSWORD_TITLE.test(input.windowTitle ?? "") || PASSWORD_TITLE.test(blob))) {
    return {
      sensitive: true,
      reason: "password",
      skipScreenshot: true,
      detail: "Credential or sign-in surface detected.",
    };
  }
  if (mutating && PAYMENT.test(blob)) {
    return {
      sensitive: true,
      reason: "payment",
      skipScreenshot: true,
      detail: "Payment or checkout surface detected.",
    };
  }
  if (
    DESTRUCTIVE.test(blob) ||
    DESTRUCTIVE.test(input.command ?? "") ||
    DESTRUCTIVE.test(input.text ?? "")
  ) {
    return {
      sensitive: true,
      reason: "destructive",
      skipScreenshot: false,
      detail: "Destructive command or control detected.",
    };
  }
  return { sensitive: false, reason: null, skipScreenshot: false, detail: "" };
}

export function sensitiveStepCacheable(input: SensitiveObservation): boolean {
  return !detectSensitiveSurface(input).sensitive;
}
