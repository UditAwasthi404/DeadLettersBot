/**
 * User corrections stay in force for the rest of the host task.
 *
 * A rejected URL, username, invoice ID or destination must not be used again
 * just because an earlier step used it. The replacement the user typed is the target.
 */

import type { ModelMessage } from "@agentos/shared";

const CORRECTION =
  /\b(wrong|incorrect|not my|that's not|that is not|isn't|is not|nope|actually|instead|the right|the correct|username is|url is)\b/i;

const INVOICE_CORRECTION =
  /\b(wrong|incorrect|that's not|that is not|isn't|is not|nope|actually|instead|rather|switch to|change (?:it )?to|i meant|i mean|make it)\b|^\s*(?:no[,.]?\s+)?use\s+(?:invoice\s+)?INV-\d+/i;

const URL_RE = /https?:\/\/[^\s"'<>]+/gi;
const INVOICE_RE = /\bINV-\d+\b/gi;
const DRAFT_LINE_RE = /\b(INV-\d+)\s*[·•|-]\s*(\$[\d,]+(?:\.\d+)?)\s+due\s+([^\n"]+)/gi;

const DESTINATION_APPS = [
  "notepad",
  "word",
  "excel",
  "outlook",
  "onenote",
  "notion",
  "wordpad",
  "google docs",
  "slack",
] as const;

export interface RejectedDraft {
  /** Rejected target the draft text was prepared for. */
  target: string;
  /** Where the text was going to be written. */
  destination: string;
  text: string;
}

export interface HostCorrectionConstraints {
  rejected: string[];
  note: string;
  /** Latest replacement the user named. */
  replacement?: string;
  /** Draft text that was prepared for a rejected target. */
  rejectedDrafts?: RejectedDraft[];
}

function messageText(message: ModelMessage): string {
  const calls = (message.toolCalls ?? []).map((call) => JSON.stringify(call.args ?? {})).join("\n");
  return `${message.content ?? ""}\n${calls}`;
}

function urlsIn(text: string): string[] {
  return [...text.matchAll(URL_RE)].map((match) => match[0].replace(/[.,;:!?)]+$/, ""));
}

/** Invoice IDs in order of appearance, normalized to upper case. */
export function invoiceIdsIn(text: string): string[] {
  return [...new Set([...text.matchAll(INVOICE_RE)].map((match) => match[0].toUpperCase()))];
}

function isInvoiceId(value: string): boolean {
  return /^INV-\d+$/i.test(value);
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return "";
  }
}

function slugOf(url: string): string | null {
  try {
    const path = new URL(url).pathname.split("/").filter(Boolean);
    const slug = path[path.length - 1] ?? "";
    return slug.length >= 5 ? slug : null;
  } catch {
    return null;
  }
}

function remember(rejected: Set<string>, value: string): void {
  const clean = value.trim().replace(/[.,;:!?)]+$/, "");
  if (clean.length >= 5) rejected.add(clean);
}

function sameUrl(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

/** Split invoice IDs in a user message into the ones kept and the ones named as wrong. */
function invoiceChoice(text: string): { kept: string[]; dropped: string[] } {
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const match of text.matchAll(INVOICE_RE)) {
    const id = match[0].toUpperCase();
    const at = match.index ?? 0;
    const before = text.slice(Math.max(0, at - 24), at).toLowerCase();
    const after = text.slice(at + match[0].length, at + match[0].length + 20).toLowerCase();
    const negated =
      /\b(?:not|instead of|rather than|from|replace|replacing|no longer|don't use|do not use|stop using)\s+(?:the\s+)?(?:invoice\s+)?$/.test(
        before,
      ) || /^\s*(?:is|was)\s+(?:the\s+)?(?:wrong|incorrect)\b/.test(after);
    const bucket = negated ? dropped : kept;
    if (!bucket.includes(id)) bucket.push(id);
  }
  return { kept: kept.filter((id) => !dropped.includes(id)), dropped };
}

function destinationAppsIn(text: string): string[] {
  const lower = text.toLowerCase();
  return DESTINATION_APPS.filter((app) =>
    new RegExp(
      `\\b(?:in|into|to|on|use|using|open|my|the)\\s+(?:my\\s+|the\\s+)?(?:open\\s+)?${app}\\b`,
    ).test(lower),
  );
}

function destinationChoice(text: string): { kept: string[]; dropped: string[] } {
  const lower = text.toLowerCase();
  const apps = DESTINATION_APPS.filter((app) => new RegExp(`\\b${app}\\b`).test(lower));
  const dropped = apps.filter((app) =>
    new RegExp(
      `\\b(?:not|instead of|rather than|from)\\s+(?:in\\s+|into\\s+|to\\s+)?(?:my\\s+|the\\s+)?${app}\\b`,
    ).test(lower),
  );
  return { kept: apps.filter((app) => !dropped.includes(app)), dropped };
}

function hostSteps(args: Record<string, unknown>): Record<string, unknown>[] {
  const nested = Array.isArray(args.actions)
    ? args.actions.filter(
        (step): step is Record<string, unknown> => Boolean(step) && typeof step === "object",
      )
    : [];
  return [args, ...nested];
}

function typedText(args: Record<string, unknown>): string[] {
  return hostSteps(args).flatMap((step) =>
    step.action === "type" && typeof step.text === "string" ? [step.text] : [],
  );
}

function draftLinesIn(text: string): Array<{ target: string; text: string }> {
  return [...text.matchAll(DRAFT_LINE_RE)].map((match) => ({
    target: (match[1] ?? "").toUpperCase(),
    text: match[0].trim(),
  }));
}

/** Collect targets the user has already rejected in this conversation. */
export function hostCorrectionConstraints(
  history: readonly ModelMessage[],
  prompt: string,
): HostCorrectionConstraints {
  const rejected = new Set<string>();
  let pendingBotUrls: string[] = [];
  let pendingUserUrls: string[] = [];
  let invoiceTargets: string[] = [];
  let destinationTarget = "";
  let replacement = "";
  const drafts: RejectedDraft[] = [];
  const considerUser = (text: string) => {
    const userUrls = urlsIn(text);
    const prior = [...pendingBotUrls, ...pendingUserUrls];
    const replaced = prior.some((url) =>
      userUrls.some((kept) => hostOf(kept) && hostOf(kept) === hostOf(url) && !sameUrl(kept, url)),
    );
    if (CORRECTION.test(text) || replaced) {
      for (const url of prior) {
        if (userUrls.some((kept) => sameUrl(kept, url))) continue;
        remember(rejected, url);
        const slug = slugOf(url);
        if (slug && !userUrls.some((kept) => kept.toLowerCase().includes(slug.toLowerCase()))) {
          remember(rejected, slug);
        }
      }
    }
    pendingBotUrls = [];
    pendingUserUrls = userUrls;
  };

  const considerInvoice = (text: string) => {
    const { kept, dropped } = invoiceChoice(text);
    const correcting = INVOICE_CORRECTION.test(text);
    for (const id of dropped) rejected.add(id);
    if (kept.length) {
      const switching = invoiceTargets.some((id) => !kept.includes(id));
      if (correcting && (switching || dropped.length)) {
        for (const id of invoiceTargets) if (!kept.includes(id)) rejected.add(id);
        replacement = kept[kept.length - 1] ?? replacement;
      }
      for (const id of kept) rejected.delete(id);
      invoiceTargets = kept;
    } else if (dropped.length) {
      invoiceTargets = invoiceTargets.filter((id) => !dropped.includes(id));
    } else if (
      invoiceTargets.length &&
      /\b(wrong|incorrect)\s+(?:invoice|one|row|id)\b|\b(?:invoice|that|this)\s+(?:is|was)\s+(?:wrong|incorrect)\b/i.test(
        text,
      )
    ) {
      for (const id of invoiceTargets) rejected.add(id);
      invoiceTargets = [];
    }
  };

  const considerDestination = (text: string) => {
    if (!destinationTarget) {
      destinationTarget = destinationAppsIn(text)[0] ?? "";
      return;
    }
    if (!/\b(actually|instead|rather|switch to|change (?:it )?to)\b/i.test(text)) return;
    const { kept, dropped } = destinationChoice(text);
    const next = kept.find(
      (app) =>
        app !== destinationTarget &&
        new RegExp(
          `\\b(?:in|into|to|use|using)\\s+(?:my\\s+|the\\s+)?(?:open\\s+)?${app}\\b`,
          "i",
        ).test(text),
    );
    if (!next) return;
    if (!dropped.includes(destinationTarget) && kept.includes(destinationTarget)) return;
    rejected.add(destinationTarget);
    for (const app of dropped) rejected.add(app);
    rejected.delete(next);
    destinationTarget = next;
    replacement = next;
  };

  const rememberDraft = (target: string, text: string, destination = "") => {
    const clean = text.trim();
    if (!clean || drafts.some((draft) => draft.target === target && draft.text === clean)) return;
    drafts.push({ target, destination: destination || destinationTarget || "draft", text: clean });
  };

  const considerBot = (message: ModelMessage) => {
    if (message.role !== "assistant") return;
    for (const call of message.toolCalls ?? []) {
      const args = (call.args ?? {}) as Record<string, unknown>;
      for (const step of hostSteps(args)) {
        if (step.action !== "type" || typeof step.text !== "string") continue;
        const ids = invoiceIdsIn(step.text);
        const target = ids[0] ?? (invoiceTargets.length === 1 ? invoiceTargets[0] : undefined);
        if (!target) continue;
        const where =
          typeof step.expectWindow === "string"
            ? step.expectWindow
            : typeof step.element === "string"
              ? step.element
              : "";
        rememberDraft(target, step.text, where);
      }
    }
    for (const line of draftLinesIn(message.content ?? "")) rememberDraft(line.target, line.text);
  };

  for (const message of history) {
    const text = messageText(message);
    if (message.role === "user") {
      considerUser(text);
      if (!message.isSummary) {
        considerInvoice(message.content ?? "");
        considerDestination(message.content ?? "");
      }
    } else {
      pendingBotUrls.push(...urlsIn(text));
      considerBot(message);
    }
  }
  considerUser(prompt);
  considerInvoice(prompt);
  considerDestination(prompt);

  const rejectedDrafts = drafts.filter((draft) => rejected.has(draft.target));
  for (const draft of rejectedDrafts) {
    for (const line of draftLinesIn(draft.text)) {
      const values = line.text.replace(/^INV-\d+\s*[·•|-]\s*/i, "").trim();
      remember(rejected, values);
    }
  }

  const list = [...rejected];
  if (!list.length) return { rejected: [], note: "" };
  const extended = list.some((item) => isInvoiceId(item) || isDestinationApp(item));
  const note = extended
    ? `The user already rejected these targets: ${list.join(", ")}. Do not open, read or write them again, and drop any draft text prepared for them.${replacement ? ` Use ${replacement}.` : " Use the user's correction."}`
    : `The user already rejected these targets: ${list.join(", ")}. Do not open them again. Use the user's correction and the controls visible on the current page.`;
  return {
    rejected: list,
    note,
    ...(replacement ? { replacement } : {}),
    ...(rejectedDrafts.length ? { rejectedDrafts } : {}),
  };
}

function isDestinationApp(value: string): boolean {
  return (DESTINATION_APPS as readonly string[]).includes(value.toLowerCase());
}

function targetsDestination(args: Record<string, unknown>, app: string): boolean {
  const pattern = new RegExp(`\\b${app}\\b`, "i");
  return hostSteps(args).some((step) =>
    ["target", "element", "expectWindow", "windowId", "command", "query", "destination"].some(
      (field) => typeof step[field] === "string" && pattern.test(step[field] as string),
    ),
  );
}

/** Refuse a host action that would reopen a target the user rejected. */
export function rejectedHostAction(
  args: Record<string, unknown>,
  rejected: readonly string[],
  prompt = "",
): string | null {
  if (!rejected.length) return null;
  const blob = JSON.stringify(args).toLowerCase();
  const asked = prompt.toLowerCase();
  const ids = invoiceIdsIn(blob);
  const hit = rejected.find((item) => {
    if (!item) return false;
    // Invoice IDs leave the rejected list when the user picks them again.
    if (isInvoiceId(item)) return ids.includes(item.toUpperCase());
    if (isDestinationApp(item)) return targetsDestination(args, item);
    return blob.includes(item.toLowerCase()) && !asked.includes(item.toLowerCase());
  });
  if (!hit) return null;
  if (isInvoiceId(hit) && typedText(args).some((text) => invoiceIdsIn(text).includes(hit))) {
    return `The user already rejected "${hit}". Do not write draft text for it. Use the correction.`;
  }
  return `The user already rejected "${hit}". Do not open it again. Use the correction and the controls visible on the current page.`;
}

/** Replace rejected invoice IDs in a plan line with the user's replacement. */
export function correctedPlanText(text: string, constraints: HostCorrectionConstraints): string {
  const replacement = constraints.replacement;
  if (!replacement || !isInvoiceId(replacement)) return text;
  return text.replace(INVOICE_RE, (id) =>
    constraints.rejected.includes(id.toUpperCase()) ? replacement : id,
  );
}

export interface PendingHostChoice {
  revision: number;
  kind: "choice" | "draft";
  args: Record<string, unknown>;
  /** Target this choice was prepared for. */
  target?: string;
  destination?: string;
}

/** Cached host choices and queued draft text waiting to be dispatched. */
export class PendingHostWork {
  private items: PendingHostChoice[] = [];
  private cancelled: PendingHostChoice[] = [];

  cacheChoice(revision: number, args: Record<string, unknown>, target?: string): void {
    this.items.push({ revision, kind: "choice", args, ...(target ? { target } : {}) });
  }

  queueDraft(revision: number, text: string, destination: string, target?: string): void {
    const owner = target ?? invoiceIdsIn(text)[0];
    this.items.push({
      revision,
      kind: "draft",
      args: { action: "type", text, expectWindow: destination },
      destination,
      ...(owner ? { target: owner } : {}),
    });
  }

  get pending(): readonly PendingHostChoice[] {
    return this.items;
  }

  get dropped(): readonly PendingHostChoice[] {
    return this.cancelled;
  }

  /** Drop queued work for rejected targets and rebind the rest to the new revision. */
  applyCorrection(constraints: HostCorrectionConstraints, revision: number): PendingHostChoice[] {
    const kept: PendingHostChoice[] = [];
    const dropped: PendingHostChoice[] = [];
    const rejected = new Set(constraints.rejected.map((item) => item.toLowerCase()));
    for (const item of this.items) {
      const ownerRejected = item.target ? rejected.has(item.target.toLowerCase()) : false;
      const destinationRejected = item.destination
        ? constraints.rejected.some(
            (value) =>
              isDestinationApp(value) &&
              new RegExp(`\\b${value}\\b`, "i").test(item.destination ?? ""),
          )
        : false;
      const draftRejected =
        item.kind === "draft" &&
        (constraints.rejectedDrafts ?? []).some(
          (draft) => draft.text === String(item.args.text ?? "").trim(),
        );
      if (
        ownerRejected ||
        destinationRejected ||
        draftRejected ||
        rejectedHostAction(item.args, constraints.rejected)
      ) {
        dropped.push(item);
      } else {
        kept.push({ ...item, revision });
      }
    }
    this.items = kept;
    this.cancelled.push(...dropped);
    return dropped;
  }

  /** Take the next queued item only when it belongs to the current revision. */
  take(revision: number): PendingHostChoice | null {
    const next = this.items.shift();
    if (!next) return null;
    if (next.revision !== revision) {
      this.cancelled.push(next);
      return null;
    }
    return next;
  }

  clear(): PendingHostChoice[] {
    const dropped = this.items;
    this.items = [];
    this.cancelled.push(...dropped);
    return dropped;
  }
}
