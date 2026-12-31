/**
 * Colab Fast session settings. The API key is encrypted with the connector key
 * and is never written to logs or returned by the gateway.
 */
import { decryptConnectorSecret, encryptConnectorSecret } from "@agentos/connectors";
import { type Database, accounts } from "@agentos/shared";
import { eq } from "drizzle-orm";

export type ColabFastPublicSettings = {
  baseURL: string;
  model: string;
  reasoningEffort: string;
  keySet: boolean;
};

const EFFORTS = new Set(["none", "off", "low", "high", "xhigh"]);

function encryptionKey(): string {
  return process.env.CONNECTOR_ENCRYPTION_KEY?.replaceAll("\r", "").trim() ?? "";
}

export function applyColabFastEnv(settings: {
  baseURL?: string;
  model?: string;
  reasoningEffort?: string;
  apiKey?: string;
}): void {
  if (settings.baseURL !== undefined) process.env.COLAB_FAST_BASE_URL = settings.baseURL;
  if (settings.model !== undefined) process.env.COLAB_FAST_MODEL = settings.model;
  if (settings.reasoningEffort !== undefined) {
    process.env.COLAB_FAST_REASONING_EFFORT = settings.reasoningEffort === "off" ? "none" : settings.reasoningEffort;
  }
  if (settings.apiKey !== undefined) process.env.COLAB_FAST_API_KEY = settings.apiKey;
}

export function publicColabFastSettings(): ColabFastPublicSettings {
  return {
    baseURL: process.env.COLAB_FAST_BASE_URL?.trim() ?? "",
    model: process.env.COLAB_FAST_MODEL?.trim() || "RadixArk/Qwen4-35B-A3B-NVFP4",
    reasoningEffort: process.env.COLAB_FAST_REASONING_EFFORT?.trim() || "none",
    keySet: Boolean(process.env.COLAB_FAST_API_KEY?.trim()),
  };
}

export function normalizeColabFastInput(body: {
  baseURL?: unknown;
  model?: unknown;
  reasoningEffort?: unknown;
  apiKey?: unknown;
}): { ok: true; value: { baseURL?: string; model?: string; reasoningEffort?: string; apiKey?: string } } | { ok: false; error: string } {
  const value: { baseURL?: string; model?: string; reasoningEffort?: string; apiKey?: string } = {};
  if (body.baseURL !== undefined) {
    if (typeof body.baseURL !== "string" || body.baseURL.trim().length > 500) {
      return { ok: false, error: "baseURL must be a URL of 500 characters or fewer" };
    }
    const baseURL = body.baseURL.trim();
    if (baseURL && !/^https:\/\//i.test(baseURL) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(baseURL)) {
      return { ok: false, error: "baseURL must be an https URL" };
    }
    value.baseURL = baseURL;
  }
  if (body.model !== undefined) {
    if (typeof body.model !== "string" || body.model.trim().length > 200) {
      return { ok: false, error: "model must be 200 characters or fewer" };
    }
    value.model = body.model.trim();
  }
  if (body.reasoningEffort !== undefined) {
    if (typeof body.reasoningEffort !== "string" || !EFFORTS.has(body.reasoningEffort)) {
      return { ok: false, error: "reasoningEffort must be off, low, high, or xhigh" };
    }
    value.reasoningEffort = body.reasoningEffort === "off" ? "none" : body.reasoningEffort;
  }
  if (body.apiKey !== undefined) {
    if (typeof body.apiKey !== "string" || body.apiKey.length > 500) {
      return { ok: false, error: "apiKey must be 500 characters or fewer" };
    }
    value.apiKey = body.apiKey.trim();
  }
  return { ok: true, value };
}

export async function loadLatestColabFastSettings(db: Database): Promise<void> {
  const [row] = await db
    .select({ id: accounts.id, colabFast: accounts.colabFast })
    .from(accounts)
    .limit(1);
  if (row?.colabFast?.baseURL || row?.colabFast?.apiKeyCiphertext) {
    await loadColabFastSettings(db, row.id);
  }
}

export async function loadColabFastSettings(db: Database, accountId: string): Promise<void> {
  const key = encryptionKey();
  const [row] = await db
    .select({ colabFast: accounts.colabFast })
    .from(accounts)
    .where(eq(accounts.id, accountId))
    .limit(1);
  const stored = row?.colabFast ?? {};
  let apiKey = "";
  if (stored.apiKeyCiphertext && key) {
    try {
      apiKey = await decryptConnectorSecret(stored.apiKeyCiphertext, key);
    } catch {
      apiKey = "";
    }
  }
  applyColabFastEnv({
    baseURL: stored.baseURL ?? process.env.COLAB_FAST_BASE_URL ?? "",
    model: stored.model ?? process.env.COLAB_FAST_MODEL ?? "",
    reasoningEffort: stored.reasoningEffort ?? process.env.COLAB_FAST_REASONING_EFFORT ?? "none",
    ...(apiKey ? { apiKey } : {}),
  });
}

export async function saveColabFastSettings(
  db: Database,
  accountId: string,
  input: { baseURL?: string; model?: string; reasoningEffort?: string; apiKey?: string },
): Promise<ColabFastPublicSettings> {
  const key = encryptionKey();
  if (input.apiKey && !key) throw new Error("CONNECTOR_ENCRYPTION_KEY is not configured");
  const [row] = await db
    .select({ colabFast: accounts.colabFast })
    .from(accounts)
    .where(eq(accounts.id, accountId))
    .limit(1);
  const current = row?.colabFast ?? {};
  const next = {
    baseURL: input.baseURL ?? current.baseURL ?? "",
    model: input.model ?? current.model ?? "RadixArk/Qwen4-35B-A3B-NVFP4",
    reasoningEffort: input.reasoningEffort ?? current.reasoningEffort ?? "none",
    apiKeyCiphertext:
      input.apiKey !== undefined
        ? input.apiKey
          ? await encryptConnectorSecret(input.apiKey, key)
          : ""
        : (current.apiKeyCiphertext ?? ""),
  };
  await db.update(accounts).set({ colabFast: next, updatedAt: new Date() }).where(eq(accounts.id, accountId));
  applyColabFastEnv({
    baseURL: next.baseURL,
    model: next.model,
    reasoningEffort: next.reasoningEffort,
    ...(input.apiKey !== undefined ? { apiKey: input.apiKey } : {}),
  });
  return publicColabFastSettings();
}
