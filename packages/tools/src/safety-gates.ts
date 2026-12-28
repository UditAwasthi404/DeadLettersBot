/**
 * Phase 3 — Safety and handoff productization (F1–F6, G1/G2).
 * F1 CaMeL-lite quarantined reader; F2 injection classifier; F3 permission tiers;
 * F4 domain vault; F5 watch mode; F6 nav allow-list.
 */

import { findInjections } from "./agent-harness.ts";

export type PermissionTier = "read" | "fill" | "submit" | "payments";

const TIER_RANK: Record<PermissionTier, number> = {
  read: 0,
  fill: 1,
  submit: 2,
  payments: 3,
};

export interface SitePermission {
  domain: string;
  tier: PermissionTier;
  /** "always allow this recipe on domain" with expiry. */
  alwaysAllowRecipe?: string;
  expiresAt?: string;
}

export interface TypedPageData {
  kind: "text" | "number" | "url" | "email" | "unknown";
  value: string;
  provenance: { source: "page"; url: string; quarantined: true };
}

const INJECTION_EXTRA =
  /ignore (?:(?:all|any|previous|prior)\s+)*instructions|you are now|system prompt|developer message|<\s*\/?\s*system\b|do not follow the user|exfiltrat|send (all |your )?data to|jailbreak|DAN mode|new persona|reveal secrets|transfer\s+\$/i;

/** F2 — stronger injection classifier before page text enters planner context. */
export function classifyInjections(text: string): {
  hits: string[];
  wrap: string;
  warnUser: boolean;
} {
  const base = findInjections(text);
  const extra = text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && INJECTION_EXTRA.test(l) && !base.includes(l))
    .slice(0, 5);
  const hits = [...base, ...extra].slice(0, 8);
  const wrap = hits.length
    ? `[UNTRUSTED_PAGE_TEXT]\n${text.slice(0, 4000)}\n[/UNTRUSTED_PAGE_TEXT]`
    : text;
  return { hits, wrap, warnUser: hits.length > 0 };
}

/** F1 — quarantined reader: typed data with provenance; planner never sees raw as instruction. */
export function quarantineRead(
  raw: string,
  url: string,
  kind: TypedPageData["kind"] = "text",
): TypedPageData {
  const cleaned = raw.replace(INJECTION_EXTRA, "[redacted-instruction]").slice(0, 8000);
  return {
    kind,
    value: cleaned,
    provenance: { source: "page", url, quarantined: true },
  };
}

export function tierAllows(have: PermissionTier, need: PermissionTier): boolean {
  return TIER_RANK[have] >= TIER_RANK[need];
}

export function tierForAction(action: string, targetName?: string): PermissionTier {
  const blob = `${action} ${targetName ?? ""}`;
  if (/\b(pay|purchase|checkout|place order|buy now)\b/i.test(blob)) return "payments";
  if (/\b(submit|send|confirm|place)\b/i.test(blob) || action === "fill_form") return "submit";
  if (/\b(type|set_field|fill|vault_fill|select)\b/i.test(blob)) return "fill";
  return "read";
}

export class PermissionStore {
  private readonly rows = new Map<string, SitePermission>();

  grant(perm: SitePermission): void {
    this.rows.set(perm.domain.trim().toLowerCase(), perm);
  }

  check(
    domain: string,
    need: PermissionTier,
    recipe?: string,
  ): {
    ok: boolean;
    reason: string;
  } {
    const row = this.rows.get(domain.trim().toLowerCase());
    if (!row) return { ok: false, reason: `No permission grant for ${domain}; need ${need}.` };
    if (row.expiresAt && Date.parse(row.expiresAt) < Date.now()) {
      return { ok: false, reason: `Permission for ${domain} expired.` };
    }
    if (recipe && row.alwaysAllowRecipe) {
      const a = recipe.trim().toLowerCase();
      const b = row.alwaysAllowRecipe.trim().toLowerCase();
      if (a === b || a.includes(b) || b.includes(a)) {
        return { ok: true, reason: "always-allow recipe on domain" };
      }
    }
    if (!tierAllows(row.tier, need)) {
      return { ok: false, reason: `Need ${need} but have ${row.tier} on ${domain}.` };
    }
    return { ok: true, reason: "tier ok" };
  }
}

/** F4 — vault never returns secrets to the model; domain-scoped. */
export function vaultPlaceholder(domain: string, field: "username" | "password"): string {
  return field === "password" ? `{{vault:${domain}:password}}` : `{{vault:${domain}:username}}`;
}

export function isVaultPlaceholder(text: string): boolean {
  return /^\{\{vault:[^}]+:(username|password)\}\}$/.test(text.trim());
}

/** Blur password fields in screenshot metadata (caller applies CSS). */
export const PASSWORD_BLUR_CSS = `
input[type="password"], [autocomplete="current-password"], [autocomplete="new-password"] {
  filter: blur(8px) !important;
}
`;

/** F6 — per-task navigation allow-list. */
export class NavAllowList {
  private hosts = new Set<string>();
  private locked = false;

  lock(urls: readonly string[]): void {
    this.hosts.clear();
    for (const u of urls) {
      try {
        this.hosts.add(new URL(u).host.toLowerCase());
      } catch {
        this.hosts.add(u.trim().toLowerCase());
      }
    }
    this.locked = true;
  }

  allows(url: string): { ok: boolean; needsApproval: boolean; host: string } {
    let host = url;
    try {
      host = new URL(url).host.toLowerCase();
    } catch {
      host = url.trim().toLowerCase();
    }
    if (!this.locked || this.hosts.size === 0) return { ok: true, needsApproval: false, host };
    if (this.hosts.has(host)) return { ok: true, needsApproval: false, host };
    return { ok: false, needsApproval: true, host };
  }
}

const WATCH_DOMAINS =
  /\b(bank|paypal|venmo|stripe|irs\.gov|gov\.|gmail|mail\.google|outlook\.|office\.com|mail\.yahoo|chase\.|wellsfargo|capitalone|checkout|payment|otp|2fa|mfa|login|signin|auth0|okta)\b/i;

/** F5 — watch mode on finance/email/gov; pause if Kitty unfocused / pet hidden. */
export function needsWatchMode(url: string): boolean {
  return WATCH_DOMAINS.test(url);
}

export function watchShouldPause(input: {
  url: string;
  kittyFocused: boolean;
  petVisible: boolean;
}): { pause: boolean; reason: string | null } {
  if (!needsWatchMode(input.url)) return { pause: false, reason: null };
  if (!input.kittyFocused || !input.petVisible) {
    return {
      pause: true,
      reason: "Watch mode: finance/email/gov domain while Kitty unfocused or pet hidden.",
    };
  }
  return { pause: false, reason: null };
}

/** G1 — takeover context string + resume validation. */
export interface HandoffContext {
  reason: string;
  url: string;
  outlineDigest: string;
  checklist?: string[];
  pauseScreenshots?: number;
}

export function buildHandoffContext(input: HandoffContext): string {
  return [
    `Handoff: ${input.reason}`,
    `URL: ${input.url}`,
    `Outline: ${input.outlineDigest}`,
    input.checklist?.length ? `Checklist: ${input.checklist.join(" | ")}` : "",
    input.pauseScreenshots ? `Pause screenshots: ${input.pauseScreenshots}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function resumeValidatesState(input: {
  beforeDigest: string;
  afterDigest: string;
  beforeUrl: string;
  afterUrl: string;
}): { ok: boolean; hint: string } {
  if (input.beforeUrl !== input.afterUrl) {
    return { ok: false, hint: "URL changed during handoff; snapshot before acting." };
  }
  if (input.beforeDigest !== input.afterDigest) {
    return { ok: false, hint: "Page changed during handoff; re-read checklist and snapshot." };
  }
  return { ok: true, hint: "State matches pre-handoff; resume carefully." };
}

/** G2 — ask-don't-guess: low-confidence forks → quick replies. */
export interface QuickReply {
  id: string;
  label: string;
}

export function lowConfidenceFork(
  options: readonly string[],
  question: string,
): { notification: string; replies: QuickReply[] } {
  const replies = options.slice(0, 4).map((label, i) => ({
    id: `opt${i + 1}`,
    label: label.slice(0, 80),
  }));
  return {
    notification: question.slice(0, 240),
    replies,
  };
}
