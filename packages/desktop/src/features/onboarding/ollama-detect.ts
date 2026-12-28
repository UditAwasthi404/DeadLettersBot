export type OllamaDetectResult =
  | { ok: true; model: string }
  | { ok: false; reason: "no_ollama" | "no_model" | "offline" | "timeout" };

export async function detectOllama(
  fetchImpl: typeof fetch = fetch,
  baseUrl = "http://127.0.0.1:11434",
): Promise<OllamaDetectResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetchImpl(`${baseUrl.replace(/\/$/, "")}/api/tags`, {
      signal: controller.signal,
    });
    if (!response.ok) return { ok: false, reason: "no_ollama" };
    const body = (await response.json()) as { models?: Array<{ name?: string }> };
    const model = body.models?.find((row) => row.name)?.name;
    if (!model) return { ok: false, reason: "no_model" };
    return { ok: true, model };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return { ok: false, reason: "timeout" };
    return { ok: false, reason: "no_ollama" };
  } finally {
    clearTimeout(timer);
  }
}
