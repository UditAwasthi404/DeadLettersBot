/**
 * Phase 6 — Product / monetization / deferred XL (J1–J6, H3, H5).
 */

export type PetMood = "idle" | "thinking" | "approval" | "stuck" | "done" | "handoff";

export type AgentUiState =
  | "idle"
  | "planning"
  | "acting"
  | "validating"
  | "awaiting_approval"
  | "stuck"
  | "handoff"
  | "done";

/** J1 — Pet moods ↔ agent states. */
export function petMoodFor(state: AgentUiState): PetMood {
  switch (state) {
    case "planning":
    case "acting":
    case "validating":
      return "thinking";
    case "awaiting_approval":
      return "approval";
    case "stuck":
      return "stuck";
    case "handoff":
      return "handoff";
    case "done":
      return "done";
    default:
      return "idle";
  }
}

export type PricingTier = "free" | "pro" | "team";

/** J5 — Pricing tiers + waitlist copy (no payment processor). */
export const PRICING_COPY: Record<
  PricingTier,
  { name: string; blurb: string; waitlist: boolean }
> = {
  free: {
    name: "Free",
    blurb: "Local Kitty with tree-first Computer-use and pet companion.",
    waitlist: false,
  },
  pro: {
    name: "Pro",
    blurb: "Frontier planning, action cache, recipes, and run videos. Join the waitlist.",
    waitlist: true,
  },
  team: {
    name: "Team",
    blurb: "Shared recipes, allow-lists, and audit timelines. Join the waitlist.",
    waitlist: true,
  },
};

export function waitlistCopy(tier: PricingTier): string {
  const row = PRICING_COPY[tier];
  if (!row.waitlist) return `${row.name}: ${row.blurb}`;
  return `${row.name}: ${row.blurb} Add your email to the waitlist — no payment required to join.`;
}

/** J3 — Scheduled/background runs (local scheduler + tray). */
export interface ScheduledRun {
  id: string;
  cron: string;
  task: string;
  enabled: boolean;
}

export class LocalScheduler {
  private jobs = new Map<string, ScheduledRun>();

  upsert(job: ScheduledRun): void {
    this.jobs.set(job.id, job);
  }

  list(): ScheduledRun[] {
    return [...this.jobs.values()];
  }

  due(now: Date, lastFire: Record<string, number>): ScheduledRun[] {
    // Minimal: fire enabled jobs at most once per hour when cron is "hourly".
    const out: ScheduledRun[] = [];
    for (const job of this.jobs.values()) {
      if (!job.enabled) continue;
      const last = lastFire[job.id] ?? 0;
      if (job.cron === "hourly" && now.getTime() - last >= 3_600_000) out.push(job);
      if (job.cron === "daily" && now.getTime() - last >= 86_400_000) out.push(job);
    }
    return out;
  }
}

/** J4 — BYOK + local-model mode polish. */
export function byokMode(settings?: {
  providerId?: string;
  model?: string;
  apiKeyPresent?: boolean;
  local?: boolean;
}): { mode: "cloud_byok" | "local" | "hosted"; hint: string } {
  if (settings?.local || settings?.providerId === "ollama" || settings?.providerId === "local") {
    return { mode: "local", hint: "Local-model mode: no cloud keys required." };
  }
  if (settings?.apiKeyPresent) {
    return { mode: "cloud_byok", hint: "BYOK: using your provider key." };
  }
  return { mode: "hosted", hint: "Hosted inference (if configured)." };
}

/** J6 — Shareable run videos with kitty watermark metadata. */
export function videoWatermarkMeta(runId: string): {
  watermark: string;
  label: string;
} {
  return {
    watermark: "nimbus-kitty",
    label: `Kitty run ${runId.slice(0, 12)}`,
  };
}

/** J2 — Recipe marketplace share/import stubs. */
export interface MarketplaceRecipe {
  id: string;
  domain: string;
  sentence: string;
  steps: unknown[];
  author?: string;
}

export function exportRecipe(recipe: MarketplaceRecipe): string {
  return JSON.stringify({ ...recipe, format: "kitty-recipe/v1" }, null, 2);
}

export function importRecipe(json: string): MarketplaceRecipe | null {
  try {
    const row = JSON.parse(json) as MarketplaceRecipe & { format?: string };
    if (!row.domain || !row.sentence) return null;
    return {
      id: row.id || `imp-${Date.now()}`,
      domain: row.domain,
      sentence: row.sentence,
      steps: Array.isArray(row.steps) ? row.steps : [],
      author: row.author,
    };
  } catch {
    return null;
  }
}

/** H3 — PiP agent desktop (RDP/virtual desktop) — parked stub. */
export function pipDesktopStub(): { status: "parked"; issue: string; note: string } {
  return {
    status: "parked",
    issue: "H3-pip-desktop",
    note: "PiP/RDP virtual desktop deferred until Electron UIA path is solid.",
  };
}

/** H5 — Rust/Tauri UIA port — parked stub. */
export function rustUiaStub(): { status: "parked"; issue: string; note: string } {
  return {
    status: "parked",
    issue: "H5-rust-uia",
    note: "Rust/Tauri UIA port after Electron windows-desktop patterns are proven.",
  };
}
