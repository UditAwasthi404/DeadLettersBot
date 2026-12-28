import { detectProviderFromKey, trimApiKey } from "./key-utils.ts";
import { type OllamaDetectResult, detectOllama } from "./ollama-detect.ts";

export type BrainMode = "local" | "cloud";
export type { OllamaDetectResult };
export { detectOllama, detectProviderFromKey, trimApiKey };

export type KeyProbeResult =
  | { ok: true; provider: string; model: string }
  | {
      ok: false;
      errorClass: "auth" | "rate_limit" | "offline" | "timeout" | "unknown";
      message: string;
    };

export const ONBOARDING_STORAGE_KEY = "dlb:onboarding";
export const ONBOARDING_STEP_KEY = "dlb:onboarding-step";
export const ONBOARDING_PROBE_KEY = "dlb:onboarding-probe";

export function readOnboardingStatus(): "done" | "skipped" | "pending" {
  try {
    const value = localStorage.getItem(ONBOARDING_STORAGE_KEY);
    if (value === "done" || value === "skipped") return value;
    if (localStorage.getItem("agentos:onboarded") === "1") return "done";
    return "pending";
  } catch {
    return "pending";
  }
}

export function writeOnboardingStatus(status: "done" | "skipped"): void {
  try {
    localStorage.setItem(ONBOARDING_STORAGE_KEY, status);
    localStorage.setItem("agentos:onboarded", "1");
    localStorage.removeItem(ONBOARDING_STEP_KEY);
  } catch {
    // Ignore private-mode storage failures.
  }
}

export function readOnboardingStep(): 1 | 2 | 3 {
  try {
    const raw = Number(localStorage.getItem(ONBOARDING_STEP_KEY));
    if (raw === 2 || raw === 3) return raw;
  } catch {
    // ignore
  }
  return 1;
}

export function writeOnboardingStep(step: 1 | 2 | 3): void {
  try {
    localStorage.setItem(ONBOARDING_STEP_KEY, String(step));
  } catch {
    // ignore
  }
}

export function persistProbe(payload: { mode: BrainMode; provider: string; model: string }): void {
  try {
    localStorage.setItem(ONBOARDING_PROBE_KEY, JSON.stringify({ ...payload, at: Date.now() }));
  } catch {
    // ignore
  }
}
