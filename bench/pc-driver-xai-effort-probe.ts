#!/usr/bin/env bun
/**
 * Ask xAI which reasoning_effort values grok-4.7 accepts.
 * Prints status and error text only. Never prints the API key.
 */
const key = process.env.XAI_API_KEY;
if (!key) {
  console.log(JSON.stringify({ ok: false, error: "missing-key" }));
  process.exit(1);
}

const cases = [
  { model: "grok-4.7", effort: null },
  { model: "grok-4.7", effort: "none" },
  { model: "grok-4.7", effort: "low" },
  { model: "grok-4.7", effort: "high" },
  { model: "grok-4.3", effort: "none" },
];

const results = [];
for (const item of cases) {
  const body: Record<string, unknown> = {
    model: item.model,
    stream: false,
    max_tokens: 16,
    messages: [{ role: "user", content: "Reply with the single word ok." }],
  };
  if (item.effort) body.reasoning_effort = item.effort;
  const started = Date.now();
  try {
    const response = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
    const text = await response.text();
    let model: string | null = null;
    let error: string | null = null;
    try {
      const parsed = JSON.parse(text) as { model?: string; error?: string; code?: string };
      model = typeof parsed.model === "string" ? parsed.model : null;
      error = typeof parsed.error === "string" ? parsed.error.slice(0, 180) : null;
    } catch {
      error = "unparsed";
    }
    results.push({
      model: item.model,
      effort: item.effort,
      status: response.status,
      responseModel: model,
      error,
      ms: Date.now() - started,
    });
  } catch (err) {
    results.push({
      model: item.model,
      effort: item.effort,
      status: null,
      responseModel: null,
      error: err instanceof Error ? err.name : "error",
      ms: Date.now() - started,
    });
  }
}
console.log(JSON.stringify(results));
