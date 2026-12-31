/**
 * Typed open resolver for On-PC launches.
 * Off unless AGENTOS_HOST_TYPED_OPEN=1.
 * Never builds a command line. Ambiguous names return candidates and do not launch.
 */

export type OpenKind = "app" | "folder" | "url" | "mailto";

export interface OpenCandidate {
  kind: OpenKind;
  name: string;
  launchTarget: string;
}

export type OpenResolution =
  | { ok: true; candidate: OpenCandidate }
  | { ok: false; reason: "invalid" | "ambiguous" | "missing"; candidates: OpenCandidate[] };

const SHELL = /[\r\n\0|&;<>`$]/;

export function typedOpenEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.AGENTOS_HOST_TYPED_OPEN === "1";
}

function clean(value: string): string | null {
  const text = value.trim();
  if (!text || text.length > 300 || SHELL.test(text)) return null;
  return text;
}

function norm(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Classify one requested open. The catalog is supplied by the caller. */
export function resolveOpenTarget(raw: string, catalog: readonly OpenCandidate[]): OpenResolution {
  const value = clean(raw);
  if (!value) return { ok: false, reason: "invalid", candidates: [] };
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        return { ok: false, reason: "invalid", candidates: [] };
      }
      return { ok: true, candidate: { kind: "url", name: url.href, launchTarget: url.href } };
    } catch {
      return { ok: false, reason: "invalid", candidates: [] };
    }
  }
  if (/^mailto:/i.test(value)) {
    if (!/^mailto:[^?\s]+$/i.test(value)) return { ok: false, reason: "invalid", candidates: [] };
    return { ok: true, candidate: { kind: "mailto", name: value, launchTarget: value } };
  }
  const wanted = norm(value);
  const matches = catalog.filter((item) => norm(item.name) === wanted || norm(item.launchTarget) === wanted);
  if (matches.length === 1) return { ok: true, candidate: matches[0]! };
  if (matches.length > 1) return { ok: false, reason: "ambiguous", candidates: matches.slice(0, 6) };
  const partial = catalog.filter((item) => norm(item.name).startsWith(wanted) || norm(item.name).includes(wanted));
  if (partial.length === 1) return { ok: true, candidate: partial[0]! };
  if (partial.length > 1) return { ok: false, reason: "ambiguous", candidates: partial.slice(0, 6) };
  return { ok: false, reason: "missing", candidates: [] };
}

/** Known aliases. Unknown names stay on the existing launch path. */
export function defaultOpenCatalog(home = ""): OpenCandidate[] {
  const root = home.replace(/[\\/]+$/, "");
  return [
    { kind: "app", name: "Notepad", launchTarget: "notepad.exe" },
    { kind: "app", name: "Calculator", launchTarget: "calc.exe" },
    { kind: "app", name: "File Explorer", launchTarget: "explorer.exe" },
    { kind: "app", name: "Settings", launchTarget: "ms-settings:" },
    ...(root
      ? [
          { kind: "folder" as const, name: "Documents", launchTarget: `${root}\\Documents` },
          { kind: "folder" as const, name: "Desktop", launchTarget: `${root}\\Desktop` },
          { kind: "folder" as const, name: "Downloads", launchTarget: `${root}\\Downloads` },
        ]
      : []),
  ];
}

/** Rewrite a launch request only when the flag is on. Flag off leaves the request unchanged. */
export function applyTypedOpen(
  raw: unknown,
  catalog: readonly OpenCandidate[],
  env: Record<string, string | undefined> = process.env,
): { ok: true; request: unknown } | { ok: false; error: string } {
  if (!typedOpenEnabled(env) || !raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: true, request: raw };
  }
  const record = raw as Record<string, unknown>;
  if (record.action === "batch" && Array.isArray(record.actions)) {
    const actions = [];
    for (const item of record.actions) {
      const next = applyTypedOpen(item, catalog, env);
      if (!next.ok) return next;
      actions.push(next.request);
    }
    return { ok: true, request: { ...record, actions } };
  }
  if (record.action !== "launch" || typeof record.target !== "string") return { ok: true, request: raw };
  const resolved = resolveOpenTarget(record.target, catalog);
  if (!resolved.ok && resolved.reason === "missing") return { ok: true, request: raw };
  if (!resolved.ok) {
    const names = resolved.candidates.map((item) => item.name).join(", ");
    return {
      ok: false,
      error:
        resolved.reason === "ambiguous"
          ? `Open target is ambiguous: ${names}.`
          : "Open target is not a known app, folder, or URL.",
    };
  }
  return { ok: true, request: { ...record, target: resolved.candidate.launchTarget } };
}
