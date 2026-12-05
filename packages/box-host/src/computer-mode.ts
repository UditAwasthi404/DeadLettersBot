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

/** Real browser steps that prove the agent operated the computer. */
export function countBrowserActions(log: readonly ToolLogEntry[]): number {
  let count = 0;
  for (const entry of log) {
    if (!entry.ok) continue;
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
    if (!entry.ok) return false;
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
  if (claimsBrowser && browserActions === 0) {
    notes.push("Claimed browser/desktop work, but no successful browser tool calls were logged");
  }
  if (/\bfetchurl\b|\bfetched the (?:page|url|html)\b/i.test(lower) && browserActions === 0) {
    notes.push("Fallback used: text fetch instead of browser step");
  }
  const browserErrors = log.filter(
    (entry) =>
      !entry.ok &&
      (entry.name === "Computer" || entry.name.startsWith("Browser")) &&
      entry.error,
  );
  if (browserErrors.length && /done|completed|finished|briefing is ready/i.test(summary)) {
    notes.push(
      browserFailureMessage(browserErrors[browserErrors.length - 1]?.error ?? "browser error"),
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

export function enforceHonestSummary(
  summary: string,
  log: readonly ToolLogEntry[],
  opts: { computerMode: boolean; browserConnectFailed?: string | null },
): { content: string; blocked: boolean; notes: string[] } {
  const notes = honestReportNotes(summary, log);
  if (opts.browserConnectFailed) {
    notes.unshift(browserFailureMessage(opts.browserConnectFailed));
  }
  if (!opts.computerMode) return { content: summary, blocked: false, notes };

  const browserActions = countBrowserActions(log);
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

  if (notes.length) {
    return {
      content: `${summary.trim()}\n\n${notes.join("\n")}`,
      blocked: false,
      notes,
    };
  }
  return { content: summary, blocked: false, notes };
}
