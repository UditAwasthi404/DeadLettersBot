/** Computer-mode policy: force real browser/desktop tools and honest reporting. */

const COMPUTER_MODE_TASK =
  /\b(computer|browser|desktop|tab|tabs?|editor|terminal|scroll|navigate|open\b|click|type\b|screenshot|briefing|web\s*page|website|chrome|firefox)\b/i;

/** Tools that substitute for real browsing / on-desktop editing. */
export const COMPUTER_MODE_BLOCKED_TOOLS = new Set([
  "FetchURL",
  "SearchWeb",
  "WriteFile",
  "AppendFile",
]);

export type ToolLogEntry = {
  name: string;
  args?: Record<string, unknown>;
  ok: boolean;
  error?: string;
  /** Observed page text from the tool result, used to check final claims. */
  result?: string;
  /**
   * Explicit boolean from the Computer result; a batch carries the verdict of its own steps.
   * Absent means this row did not record a check (look/screenshot cache). False means it did not land.
   */
  verified?: boolean;
  /** Computer result.ok when it was a boolean. ok:false without an error still did not land. */
  resultOk?: boolean;
};

export function isComputerModeTask(prompt: string): boolean {
  return COMPUTER_MODE_TASK.test(prompt);
}

export function computerModeBlockReason(toolName: string): string | null {
  if (!COMPUTER_MODE_BLOCKED_TOOLS.has(toolName)) return null;
  return (
    `Computer mode is active: ${toolName} cannot substitute for browser/desktop steps. ` +
    `Use Computer (navigate, new_tab, scroll, type) on the live agent screen instead.`
  );
}

export function isBrowserDisconnectError(result: unknown): boolean {
  if (!result || typeof result !== "object") return false;
  const error = String((result as { error?: unknown }).error ?? "").toLowerCase();
  if (!error) return false;
  return (
    error.includes("browser page not connected") ||
    error.includes("browser session not available") ||
    error.includes("target closed") ||
    error.includes("target page, context or browser has been closed") ||
    error.includes("browser has been closed") ||
    error.includes("couldn’t connect to the browser") ||
    error.includes("couldn't connect to the browser") ||
    error.includes("could not connect to the browser")
  );
}

export function browserFailureMessage(reason: string): string {
  const cleaned = reason.trim() || "unknown error";
  return `I couldn't connect to the browser: ${cleaned}`;
}

export function filterCatalogForComputerMode<T extends { name: string }>(
  catalog: readonly T[],
  computerMode: boolean,
): T[] {
  if (!computerMode) return [...catalog];
  return catalog.filter((tool) => !COMPUTER_MODE_BLOCKED_TOOLS.has(tool.name));
}

/** HostComputer steps on the user's real computer. They are not VM browser calls. */
export function countHostActions(log: readonly ToolLogEntry[]): number {
  let count = 0;
  for (const entry of log) {
    if (!entry.ok || entry.resultOk === false) continue;
    if (entry.name === "HostComputer") count += 1;
  }
  return count;
}

/** Real browser steps that prove the agent operated the VM browser. */
export function countBrowserActions(log: readonly ToolLogEntry[]): number {
  let count = 0;
  for (const entry of log) {
    if (!entry.ok || entry.resultOk === false) continue;
    if (entry.name === "Computer") {
      const action = String(entry.args?.action ?? "");
      if (
        action === "navigate" ||
        action === "new_tab" ||
        action === "scroll" ||
        action === "click" ||
        action === "type" ||
        action === "screenshot"
      ) {
        count += 1;
      }
      continue;
    }
    if (
      entry.name === "BrowserNavigate" ||
      entry.name === "BrowserScroll" ||
      entry.name === "BrowserClick" ||
      entry.name === "BrowserType" ||
      entry.name === "BrowserScreenshot"
    ) {
      count += 1;
    }
  }
  return count;
}

export function successfulNavigateCount(log: readonly ToolLogEntry[]): number {
  return log.filter((entry) => {
    if (!entry.ok || entry.resultOk === false) return false;
    if (entry.name === "BrowserNavigate") return true;
    return entry.name === "Computer" && String(entry.args?.action ?? "") === "navigate";
  }).length;
}

export function detectFallbacks(log: readonly ToolLogEntry[]): string[] {
  const browserOk = countBrowserActions(log) > 0;
  const lines: string[] = [];
  for (const entry of log) {
    if (!entry.ok) continue;
    if (entry.name === "FetchURL") {
      lines.push(
        browserOk
          ? "Fallback used: FetchURL instead of browser navigate"
          : "Fallback used: FetchURL instead of browser step",
      );
    }
    if (entry.name === "SearchWeb") {
      lines.push("Fallback used: SearchWeb instead of browser step");
    }
    if (entry.name === "WriteFile" || entry.name === "AppendFile") {
      lines.push(`Fallback used: ${entry.name} instead of editor/terminal on the desktop`);
    }
  }
  return [...new Set(lines)];
}

/**
 * Compare a claimed final summary against the tool log.
 * Returns honesty notes that must be surfaced to the user.
 */
export function honestReportNotes(summary: string, log: readonly ToolLogEntry[]): string[] {
  const notes = detectFallbacks(log);
  const lower = summary.toLowerCase();
  const claimsBrowser =
    /\b(opened|navigated|browsed|scrolled|tab|browser|screenshot|read(?:ing)?\s+stor)/i.test(
      summary,
    );
  const browserActions = countBrowserActions(log);
  const hostActions = countHostActions(log);
  if (claimsBrowser && browserActions === 0 && hostActions === 0) {
    notes.push("Claimed browser/desktop work, but no successful browser tool calls were logged");
  }
  if (/\bfetchurl\b|\bfetched the (?:page|url|html)\b/i.test(lower) && browserActions === 0) {
    notes.push("Fallback used: text fetch instead of browser step");
  }
  // Only connection failures read as "couldn't connect"; a failed last step is judged by the verdict.
  const disconnects = log.filter(
    (entry) =>
      !entry.ok &&
      (entry.name === "Computer" || entry.name.startsWith("Browser")) &&
      entry.error &&
      isBrowserDisconnectError({ error: entry.error }),
  );
  if (disconnects.length && /done|completed|finished|briefing is ready/i.test(summary)) {
    notes.push(
      browserFailureMessage(disconnects[disconnects.length - 1]?.error ?? "browser error"),
    );
  }
  const evidence = log
    .map((entry) => entry.result ?? "")
    .filter(Boolean)
    .join("\n");
  if (evidence) {
    const evidenceLower = evidence.toLowerCase();
    for (const match of summary.matchAll(/"([^"]{4,160})"/g)) {
      const quote = match[1] ?? "";
      if (!evidenceLower.includes(quote.toLowerCase())) {
        notes.push(`Claimed "${quote}" but it was not in the observed page state`);
      }
    }
    if (
      /\b(submitted the form|purchase complete|order placed|email sent)\b/i.test(summary) &&
      !/\b(submitted|thanks|confirmation|sent)\b/i.test(evidence)
    ) {
      notes.push("Claimed an irreversible result that the page observations do not show");
    }
  }
  return [...new Set(notes)];
}

/** Plan text and the tab list never judge the task. */
const META_ACTIONS = new Set(["plan", "tabs"]);

/**
 * Actions that look at or move around the page without producing the task result.
 * Their verified flag counts only when the model asked them to check something
 * (expect, or the needle of wait_for/scroll_until); otherwise a wait or zoom
 * would launder an earlier verified:false.
 */
const OBSERVE_ACTIONS = new Set([
  "snapshot",
  "look",
  "screenshot",
  "zoom",
  "find",
  "read",
  "reader",
  "extract",
  "wait",
  "wait_for",
  "scroll",
  "scroll_until",
  "hover",
  "move",
  "focus",
  "marks",
  "form_model",
  "clipboard",
  "print_pdf",
  "read_pdf",
  "desktop",
  "dismiss_overlays",
]);

const NEEDLE_ACTIONS = new Set(["wait_for", "scroll_until"]);

/** set_field and fill_form return ok only after their own readback matched. */
const READBACK_ACTIONS = new Set(["set_field", "fill_form"]);

export type ComputerVerdictState = "verified" | "unverified" | "failed" | "unknown" | "none";

export interface ComputerVerdict {
  state: ComputerVerdictState;
  action?: string;
}

type VerdictRow = {
  args?: Record<string, unknown>;
  ok: boolean;
  verified?: boolean;
  resultOk?: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function plannedSteps(args: Record<string, unknown> | undefined): Record<string, unknown>[] {
  return Array.isArray(args?.actions) ? args.actions.filter(isRecord) : [];
}

function computerAction(args: Record<string, unknown> | undefined): string {
  if (plannedSteps(args).length > 0) return "batch";
  return String(args?.action ?? "");
}

function stepChecks(action: string, args: Record<string, unknown>): boolean {
  if (typeof args.expect === "string" && args.expect.trim()) return true;
  if (!NEEDLE_ACTIONS.has(action)) return false;
  return [args.text, args.query].some((value) => typeof value === "string" && value.trim() !== "");
}

function isObservation(action: string, args: Record<string, unknown>): boolean {
  if (action !== "batch") return OBSERVE_ACTIONS.has(action);
  return plannedSteps(args).every((step) => {
    const stepAction = String(step.action ?? "");
    return META_ACTIONS.has(stepAction) || OBSERVE_ACTIONS.has(stepAction);
  });
}

function hasCheck(action: string, args: Record<string, unknown>): boolean {
  if (action !== "batch") return stepChecks(action, args);
  return plannedSteps(args).some((step) => stepChecks(String(step.action ?? ""), step));
}

function rowVerdict(row: VerdictRow): Exclude<ComputerVerdictState, "none"> | null {
  const args = row.args ?? {};
  const action = computerAction(args);
  if (META_ACTIONS.has(action)) return null;
  const explicit = typeof row.verified === "boolean" ? row.verified : undefined;
  if (isObservation(action, args)) {
    if (!hasCheck(action, args)) return null;
    if (explicit !== undefined) return explicit ? "verified" : "unverified";
    // wait_for / scroll_until report finding their needle through ok.
    if (!NEEDLE_ACTIONS.has(action)) return null;
    return row.ok && row.resultOk !== false ? "verified" : "unverified";
  }
  if (explicit !== undefined) return explicit ? "verified" : "unverified";
  if (!row.ok || row.resultOk === false) return "failed";
  if (READBACK_ACTIONS.has(action)) return "verified";
  // Arming a dialog is setup; the click that opens it carries the verdict.
  if (action === "dialog") return null;
  return "unknown";
}

/**
 * Walk back to the latest Computer row that judges the task. Rows that omit
 * verified never count as a pass: a failed step reads as failed and any other
 * mutating step reads as unknown, so an older verified:true cannot cover it.
 */
export function latestComputerVerdict(log: readonly ToolLogEntry[]): ComputerVerdict {
  for (let index = log.length - 1; index >= 0; index -= 1) {
    const entry = log[index];
    if (!entry || entry.name !== "Computer") continue;
    const state = rowVerdict(entry);
    if (state) return { state, action: computerAction(entry.args) };
  }
  return { state: "none" };
}

/**
 * Tool-log flags from a raw tool result. Only real booleans are recorded, and a
 * batch is judged by walking back over its own steps instead of trusting the
 * last step's flag on the root.
 */
export function computerResultFlags(
  args: Record<string, unknown> | undefined,
  result: unknown,
): { verified?: boolean; resultOk?: boolean } {
  if (!isRecord(result)) return {};
  const flags: { verified?: boolean; resultOk?: boolean } = {};
  if (typeof result.ok === "boolean") flags.resultOk = result.ok;
  if (result.action === "batch" && Array.isArray(result.steps)) {
    const planned = plannedSteps(args);
    for (let index = result.steps.length - 1; index >= 0; index -= 1) {
      const step = result.steps[index];
      if (!isRecord(step)) continue;
      const plannedStep = planned[index] ?? {};
      const state = rowVerdict({
        args: { ...plannedStep, action: String(plannedStep.action ?? step.action ?? "") },
        ok: !("error" in step && step.error !== undefined),
        ...(typeof step.ok === "boolean" ? { resultOk: step.ok } : {}),
        ...(typeof step.verified === "boolean" ? { verified: step.verified } : {}),
      });
      if (!state) continue;
      if (state === "verified") flags.verified = true;
      else if (state === "unverified" || state === "failed") flags.verified = false;
      break;
    }
    return flags;
  }
  if (typeof result.verified === "boolean") flags.verified = result.verified;
  return flags;
}

const NEGATED_PHRASE =
  /(?:\b(?:not|never|no longer)|n['’]t)\s+(?:(?:yet|been|be|fully|actually|successfully|really)\s+)*[a-z]+/gi;
const SUCCESS_CLAIM =
  /\b(done|complete[ds]?|finished|success(?:ful(?:ly)?)?|submitted|sent|posted|published|booked|purchased|ordered|placed|paid|saved|created|added|updated|changed|deleted|removed|uploaded|downloaded|filled|signed (?:in|up)|logged in|registered|subscribed|confirmed|scheduled|all set|went through|is live)\b/i;
const FAILURE_ADMISSION =
  /\b(could not|cannot|unable|failed|fails|failing|not able|not verified|unverified|not confirmed|blocked|stuck|gave up|incomplete|partial(?:ly)?|remaining|still (?:need|needs|pending|to do)|left to do)\b|\b(?:couldn|can|didn|wasn|weren|isn|hasn|haven|won)['’]t\b/i;
const STRONG_COMPLETION =
  /\b(done|completed|finished|all set|success(?:fully)?|task (?:is )?complete)\b/i;

/**
 * True when the summary claims the task (or a step) succeeded. An honest report
 * that admits failure is not a claim unless it also says the task is done.
 */
export function summaryClaimsSuccess(summary: string): boolean {
  const affirmative = summary.replace(NEGATED_PHRASE, " ");
  if (!SUCCESS_CLAIM.test(affirmative)) return false;
  if (FAILURE_ADMISSION.test(summary) && !STRONG_COMPLETION.test(affirmative)) return false;
  return true;
}

function unverifiedNote(verdict: ComputerVerdict): string {
  const action = verdict.action ? ` (${verdict.action})` : "";
  if (verdict.state === "failed") {
    return `Last computer action${action} failed, so the claimed result is not verified — do not end the turn yet`;
  }
  if (verdict.state === "unknown") {
    return `Last computer action${action} did not report verified, so the claimed result is not verified — check it with snapshot + expect first`;
  }
  return "Last computer action was not verified — do not end the turn yet";
}

/** How many times one turn may be held open because the claimed result was not verified. */
export const MAX_UNVERIFIED_TURN_HOLDS = 2;

export const UNVERIFIED_TURN_NUDGE =
  "Your last computer action is not verified, so do not claim success yet. Prove the result: take a snapshot (or wait_for) with expect set to text or a URL fragment that only appears when it worked, and end the turn once verified is true. If it cannot be done, SendToUser an honest report of what is not done instead of claiming success.";

export const TRUNCATED_SNAPSHOT_NUDGE =
  "The last accessibility snapshot was truncated (PAGE p/N, more content below). Before giving up, call Computer snapshot with the next page (or scroll + snapshot), then extract, then screenshot. Do not stop after page 1 alone.";

export const MAX_TRUNCATION_TURN_HOLDS = 2;

/** Hold the turn open for an unverified success claim, at most MAX_UNVERIFIED_TURN_HOLDS times. */
export function shouldHoldTurnForUnverified(input: {
  unverified?: boolean;
  endTurn: boolean;
  computerMode: boolean;
  holds: number;
}): boolean {
  return (
    input.unverified === true &&
    input.endTurn &&
    input.computerMode &&
    input.holds < MAX_UNVERIFIED_TURN_HOLDS
  );
}

/** True when a tool-result outline still has unread snapshot pages. */
export function logHasUnreadSnapshotPage(log: readonly ToolLogEntry[]): boolean {
  for (let i = log.length - 1; i >= 0; i -= 1) {
    const entry = log[i];
    if (!entry || entry.name !== "Computer") continue;
    const action = String(entry.args?.action ?? "");
    if (
      action &&
      action !== "snapshot" &&
      action !== "look" &&
      action !== "find" &&
      action !== "read"
    )
      continue;
    if (/PAGE\s+\d+\/\d+,\s+more content below/i.test(entry.result ?? "")) return true;
    // Keep scanning older snapshots if this observe row had no outline.
  }
  return false;
}

const GIVE_UP_READ =
  /\b(cannot extract|can't extract|could not extract|stopped\.|only shows sponsored|accessibility tree only|give up|gave up|unable to (?:find|extract|list))\b/i;

/** End-turn give-up while unread snapshot pages remain → nudge instead of stopping. */
export function shouldNudgeTruncatedSnapshot(input: {
  summary: string;
  endTurn: boolean;
  computerMode: boolean;
  log: readonly ToolLogEntry[];
  holds: number;
}): boolean {
  if (!input.computerMode || !input.endTurn) return false;
  if (input.holds >= MAX_TRUNCATION_TURN_HOLDS) return false;
  if (!logHasUnreadSnapshotPage(input.log)) return false;
  return GIVE_UP_READ.test(input.summary) || /sponsored ads/i.test(input.summary);
}

/** "See the full list on the site" with no concrete rows. */
export function isSiteEscapeAnswer(summary: string): boolean {
  return (
    /\b(full list|complete list|see (?:the )?(?:full )?list|more (?:results|listings)|check (?:the )?site)\b/i.test(
      summary,
    ) &&
    /\b(on the site|on the page|on indeed|on linkedin|on the website|visit the (?:site|page))\b/i.test(
      summary,
    )
  );
}

/** User asked for N items; summary must return about N rows or state a concrete shortfall reason. */
export function requestedItemCount(prompt: string): number | null {
  const match =
    prompt.match(/\b(?:top|find|list|get|show|give(?:\s+me)?)\s+(\d{1,2})\b/i) ||
    prompt.match(
      /\b(\d{1,2})\s+(?:items?|results?|products?|jobs?|internships?|listings?|earbuds?)\b/i,
    );
  if (!match?.[1]) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) && n >= 2 && n <= 50 ? n : null;
}

function countedDataRows(summary: string): number {
  const lines = summary
    .split(/\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  let rows = 0;
  for (const line of lines) {
    if (/^\|?\s*-{2,}/.test(line)) continue;
    if (/^\|?\s*(?:title|company|price|rating|link|#)\s*\|/i.test(line)) continue;
    if (/^\d+[\).:-]\s+\S+/.test(line)) rows += 1;
    else if (/^\|\s*[^|]+\|\s*[^|]+\|/.test(line)) rows += 1;
    else if (/^[-*•]\s+\S+/.test(line)) rows += 1;
  }
  return rows;
}

export function listAnswerIncomplete(summary: string, userPrompt?: string): string | null {
  if (isSiteEscapeAnswer(summary)) {
    return 'Rejected thin answer: pointed at "the site" without listing the requested rows';
  }
  const needed = userPrompt ? requestedItemCount(userPrompt) : null;
  if (!needed) return null;
  const rows = countedDataRows(summary);
  if (rows >= needed) return null;
  if (
    /\b(?:only|just|found)\s+\d+\b/i.test(summary) &&
    /\b(?:available|results?|listings?|matches)\b/i.test(summary)
  ) {
    return null;
  }
  if (rows === 0 && /\b(table|title|company|price|link)\b/i.test(summary)) {
    // Might be prose listing — still require a shortfall reason when zero structured rows.
  }
  if (rows < needed) {
    return `Rejected incomplete list: asked for ${needed} items but only found ${rows} rows without a stated shortfall reason`;
  }
  return null;
}

export function enforceHonestSummary(
  summary: string,
  log: readonly ToolLogEntry[],
  opts: { computerMode: boolean; browserConnectFailed?: string | null; userPrompt?: string },
): { content: string; blocked: boolean; notes: string[]; unverified?: boolean } {
  const notes = honestReportNotes(summary, log);
  if (opts.browserConnectFailed) {
    notes.unshift(browserFailureMessage(opts.browserConnectFailed));
  }
  if (!opts.computerMode) return { content: summary, blocked: false, notes };

  const browserActions = countBrowserActions(log);
  const hostActions = countHostActions(log);
  if (hostActions > 0 && !opts.browserConnectFailed) {
    const kept = notes.filter((note) => !/no successful browser tool calls/i.test(note));
    return {
      content: kept.length ? `${summary.trim()}\n\n${kept.join("\n")}` : summary,
      blocked: false,
      notes: kept,
    };
  }
  const navigates = successfulNavigateCount(log);
  if (opts.browserConnectFailed || (browserActions === 0 && notes.length > 0)) {
    const body = [
      opts.browserConnectFailed
        ? browserFailureMessage(opts.browserConnectFailed)
        : "I couldn't finish the computer task in the real browser.",
      ...notes.filter((note) => !note.startsWith("I couldn't connect")),
      "",
      "I did not complete this through a substitute path.",
    ]
      .filter(Boolean)
      .join("\n");
    return { content: body, blocked: true, notes };
  }

  if (navigates === 0 && /browser|tab|scroll|bbc|website|http/i.test(summary)) {
    notes.push("No successful browser navigate was logged");
    return {
      content: `${summary.trim()}\n\n${notes.map((note) => note).join("\n")}`,
      blocked: true,
      notes,
    };
  }

  const listNote = listAnswerIncomplete(summary, opts.userPrompt);
  if (listNote) {
    notes.push(listNote);
    return {
      content: `${summary.trim()}\n\n${notes.join("\n")}`,
      blocked: true,
      notes,
      unverified: true,
    };
  }

  const verdict = latestComputerVerdict(log);
  if (verdict.state !== "verified" && verdict.state !== "none" && summaryClaimsSuccess(summary)) {
    notes.push(unverifiedNote(verdict));
    return {
      content: `${summary.trim()}\n\n${notes.join("\n")}`,
      blocked: true,
      notes,
      unverified: true,
    };
  }

  if (notes.length) {
    return {
      content: `${summary.trim()}\n\n${notes.join("\n")}`,
      blocked: false,
      notes,
    };
  }
  return { content: summary, blocked: false, notes };
}
