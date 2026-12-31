export type NarrationEvent = {
  toolName?: string;
  action?: string;
  query?: string;
  url?: string;
  key?: string;
  text?: string;
  label?: string;
  paused?: boolean;
  pauseReason?: "password" | "2fa" | "payment" | "approval" | "user";
  stopped?: boolean;
  done?: boolean;
};

const PASSWORD = /\b(password|passwd|passcode|otp|2fa|two[- ]factor)\b/i;
const PAYMENT = /\b(payment|checkout|card number|cvv|billing)\b/i;

function clip(value: string, max = 40): string {
  const trimmed = value.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "") || "a page";
  } catch {
    const bare = url
      .replace(/^https?:\/\//i, "")
      .split(/[/?#]/)[0]
      ?.replace(/^www\./, "");
    return bare && bare.length <= 48 ? bare : "a page";
  }
}

function clickTarget(query: string): string {
  const target = clip(query);
  if (!target) return "Clicking…";
  if (/^(sign in|log in|login|submit|continue|next|ok|save)$/i.test(target)) {
    return `Clicking ${target}…`;
  }
  return `Clicking “${target}”…`;
}

/** Turn a tool/action event into one plain-English status line. */
export function narrateStep(event: NarrationEvent | string | null | undefined): string {
  if (!event) return "Working…";
  if (typeof event === "string") return narrateLabel(event);

  if (event.stopped) return "Stopped.";
  if (event.done) return "Done.";
  if (event.paused) {
    if (event.pauseReason === "password") return "Paused for password input…";
    if (event.pauseReason === "2fa") return "Paused for a 2FA code…";
    if (event.pauseReason === "payment") return "Paused for payment…";
    if (event.pauseReason === "approval") return "Waiting for your approval…";
    return "Paused. You can take over.";
  }

  if (event.label) return narrateLabel(event.label);

  const tool = (event.toolName ?? "").replace(/ result$/, "");
  const action = (event.action ?? "").toLowerCase();
  const query = event.query ?? "";
  const haystack = `${tool} ${action} ${query} ${event.text ?? ""} ${event.url ?? ""}`;

  if (PASSWORD.test(haystack)) return "Paused for password input…";
  if (PAYMENT.test(haystack) && (action === "type" || tool === "SecureHandoff")) {
    return "Paused for payment…";
  }

  if (tool === "SecureHandoff") return "Paused for password input…";
  if (tool === "RequestApproval" || tool === "Approval required") {
    return "Waiting for your approval…";
  }

  if (tool === "HostComputer" || tool === "Computer") {
    if (action === "launch") {
      if (/notepad/i.test(query) || /notepad/i.test(event.text ?? "")) return "Opening Notepad…";
      return query ? `Opening ${clip(query)}…` : "Opening an app…";
    }
    if (action === "navigate" || action === "new_tab") {
      return event.url ? `Opening ${hostOf(event.url)}…` : "Opening browser…";
    }
    if (action === "click" || action === "double_click") return clickTarget(query);
    if (action === "type") {
      if ((event.text ?? "").includes("DeadLettersBot is ready.")) return "Typing one line…";
      return "Typing…";
    }
    if (action === "key") return `Pressing ${event.key || "a key"}…`;
    if (action === "scroll" || action === "scroll_until") return "Scrolling…";
    if (action === "screenshot" || action === "look" || action === "find") {
      return query ? `Looking for “${clip(query)}”…` : "Looking at the screen…";
    }
    if (action === "windows" || action === "focus") return "Switching windows…";
    if (tool === "HostComputer" && action === "run") return "Running a command…";
    if (tool === "HostComputer") return "Working on this PC…";
    return "Using the computer…";
  }

  if (tool === "BrowserNavigate") {
    return event.url ? `Opening ${hostOf(event.url)}…` : "Opening browser…";
  }
  if (tool === "BrowserClick") return clickTarget(query);
  if (tool === "BrowserType") return "Typing…";
  if (tool === "BrowserScreenshot") return "Looking at the screen…";
  if (tool === "SearchWeb" || tool === "WebSearch") {
    return query ? `Searching “${clip(query)}”…` : "Searching the web…";
  }
  if (tool === "FetchURL") {
    return event.url ? `Reading ${hostOf(event.url)}…` : "Reading a page…";
  }
  if (tool === "WriteFile" || tool === "AppendFile") return "Saving a file…";

  return tool ? `Working on ${tool}…` : "Working…";
}

export function narrateLabel(label: string): string {
  const text = label.trim();
  if (!text) return "Working…";
  if (PASSWORD.test(text)) return "Paused for password input…";
  if (/^opening notepad/i.test(text)) return "Opening Notepad…";
  if (/^opening (the )?browser/i.test(text) || /^opening a page/i.test(text)) {
    return text.endsWith("…") || text.endsWith("...") ? text.replace(/\.\.\.$/, "…") : `${text}…`;
  }
  if (/clicking sign in/i.test(text)) return "Clicking Sign in…";
  if (/paused for password/i.test(text)) return "Paused for password input…";
  return text;
}

export function narrateTool(toolName: string | undefined, params: unknown): string {
  const args =
    params && typeof params === "object"
      ? (params as {
          action?: unknown;
          query?: unknown;
          key?: unknown;
          url?: unknown;
          text?: unknown;
          app?: unknown;
          target?: unknown;
        })
      : {};
  return narrateStep({
    toolName,
    action: typeof args.action === "string" ? args.action : undefined,
    query:
      typeof args.query === "string"
        ? args.query
        : typeof args.app === "string"
          ? args.app
          : typeof args.target === "string"
            ? args.target
            : undefined,
    url: typeof args.url === "string" ? args.url : undefined,
    key: typeof args.key === "string" ? args.key : undefined,
    text: typeof args.text === "string" ? args.text : undefined,
  });
}
