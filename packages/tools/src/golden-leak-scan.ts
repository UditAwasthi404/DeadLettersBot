// SPDX-License-Identifier: Apache-2.0
// Adapted from OpenMausBot: evals/golden/redact/leak-scan.ts.
// Findings contain categories and paths only, never the matched text.

export interface LeakFinding {
  category: string;
  occurrences: number;
  path?: string;
}

const PATTERNS: Array<{ category: string; pattern: RegExp }> = [
  { category: "email", pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
  { category: "url", pattern: /https?:\/\/\S+|\bwww\.[A-Za-z0-9-]+\.[A-Za-z]{2,}\S*/ },
  {
    category: "absolute-path",
    pattern:
      /(?:^|[\s"'(=,])(?:\/(?:Users|home|private|var|tmp|opt|etc|root)\/[A-Za-z0-9@._-]+(?:\/[A-Za-z0-9@._-]+)*)|[A-Za-z]:\\(?:Users|Windows|Program Files)/,
  },
  { category: "ipv4", pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/ },
  {
    category: "secret-or-id",
    pattern: /\b[A-Za-z0-9_-]{24,}\b|\b(?:sk|ghp|gho|tok|key)[-_:][A-Za-z0-9_-]{8,}\b/,
  },
  { category: "hex-blob", pattern: /\b[0-9a-fA-F]{16,}\b/ },
];

function strings(value: unknown, path = "$", out: Array<{ path: string; value: string }> = []) {
  if (typeof value === "string") out.push({ path, value });
  else if (Array.isArray(value)) {
    for (const [index, entry] of value.entries()) strings(entry, `${path}[${index}]`, out);
  } else if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) strings(entry, `${path}.${key}`, out);
  }
  return out;
}

export function scanGoldenStrings(value: unknown): LeakFinding[] {
  const counts = new Map<string, { occurrences: number; path: string }>();
  for (const item of strings(value))
    for (const { category, pattern } of PATTERNS) {
      const count = item.value.match(new RegExp(pattern.source, "g"))?.length ?? 0;
      if (count) {
        const row = counts.get(category) ?? { occurrences: 0, path: item.path };
        row.occurrences += count;
        counts.set(category, row);
      }
    }
  return [...counts].map(([category, row]) => ({ category, ...row }));
}

export function scanGoldenJson(json: string): LeakFinding[] {
  return PATTERNS.flatMap(({ category, pattern }) => {
    const occurrences = json.match(new RegExp(pattern.source, "g"))?.length ?? 0;
    return occurrences ? [{ category, occurrences }] : [];
  });
}

export function survivingSourceText(sourceTexts: string[], redactedJson: string): string[] {
  const redacted = redactedJson.toLowerCase();
  return sourceTexts
    .map((text) => text.toLowerCase().replaceAll(/\s+/g, " ").trim())
    .filter((text) => text.length >= 8 && redacted.includes(text));
}
