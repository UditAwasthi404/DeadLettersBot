export function trimApiKey(raw: string): string {
  return raw
    .trim()
    .replace(/^['"]+|['"]+$/g, "")
    .trim();
}

export function detectProviderFromKey(raw: string): string {
  const key = trimApiKey(raw);
  if (key.startsWith("sk-ant-")) return "anthropic";
  if (key.startsWith("xai-")) return "xai";
  if (key.startsWith("AIza")) return "google";
  if (key.startsWith("sk-")) return "openai";
  return "";
}
