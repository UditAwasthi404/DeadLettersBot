import { execFile } from "node:child_process";
import { ipcMain } from "electron";
import { detectProviderFromKey, trimApiKey } from "./features/onboarding/key-utils";
import { detectOllama } from "./features/onboarding/ollama-detect";

function detectDocker(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile("docker", ["info", "--format", "{{.ServerVersion}}"], { timeout: 2500 }, (error) => {
      resolve(!error);
    });
  });
}

const PROBE_MS = 8000;

async function probeCloudKey(rawKey: string, providerHint: string) {
  const key = trimApiKey(rawKey);
  const provider = providerHint || detectProviderFromKey(key) || "openai";
  if (!key) {
    return {
      ok: false as const,
      errorClass: "auth" as const,
      message: "Paste an API key to continue.",
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_MS);
  try {
    if (provider === "anthropic") {
      const response = await fetch("https://api.anthropic.com/v1/models", {
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
        signal: controller.signal,
      });
      if (response.status === 401 || response.status === 403) {
        return {
          ok: false as const,
          errorClass: "auth" as const,
          message: "That key was rejected. Check the key and the provider.",
        };
      }
      if (response.status === 429) {
        return {
          ok: false as const,
          errorClass: "rate_limit" as const,
          message: "The provider asked us to wait. Try again in a moment.",
        };
      }
      if (!response.ok) {
        return {
          ok: false as const,
          errorClass: "unknown" as const,
          message: "The provider could not be reached.",
        };
      }
      return { ok: true as const, provider, model: "claude-sonnet-4-5" };
    }
    if (provider === "google") {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`,
        { signal: controller.signal },
      );
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        return {
          ok: false as const,
          errorClass: "auth" as const,
          message: "That key was rejected. Check the key and the provider.",
        };
      }
      if (!response.ok) {
        return {
          ok: false as const,
          errorClass: "unknown" as const,
          message: "The provider could not be reached.",
        };
      }
      return { ok: true as const, provider, model: "gemini-2.0-flash" };
    }
    const base =
      provider === "xai" ? "https://api.x.ai/v1/models" : "https://api.openai.com/v1/models";
    const response = await fetch(base, {
      headers: { Authorization: `Bearer ${key}` },
      signal: controller.signal,
    });
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false as const,
        errorClass: "auth" as const,
        message: "That key was rejected. Check the key and the provider.",
      };
    }
    if (response.status === 429) {
      return {
        ok: false as const,
        errorClass: "rate_limit" as const,
        message: "The provider asked us to wait. Try again in a moment.",
      };
    }
    if (!response.ok) {
      return {
        ok: false as const,
        errorClass: "unknown" as const,
        message: "The provider could not be reached.",
      };
    }
    return {
      ok: true as const,
      provider,
      model: provider === "xai" ? "grok-3" : "gpt-4.1-mini",
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return {
        ok: false as const,
        errorClass: "timeout" as const,
        message: "The check timed out. Try again.",
      };
    }
    return {
      ok: false as const,
      errorClass: "offline" as const,
      message:
        "This PC is offline and no local model is running. Connect to the internet, or start Ollama, then retry.",
    };
  } finally {
    clearTimeout(timer);
  }
}

export function registerOnboardingIpc(): void {
  ipcMain.handle("onboarding:detectOllama", () => detectOllama());
  ipcMain.handle("onboarding:detectDocker", () => detectDocker());
  ipcMain.handle("onboarding:probeKey", (_event, key: unknown, provider: unknown) =>
    probeCloudKey(String(key ?? ""), String(provider ?? "")),
  );
}
