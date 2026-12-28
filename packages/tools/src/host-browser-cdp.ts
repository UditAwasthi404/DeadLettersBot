/**
 * Default-on Chromium CDP helpers for host browser steps.
 * AGENTOS_HOST_BROWSER_CDP=0 disables attach. A fixed URL is optional.
 */

export const HOST_CDP_PORTS = [9222, 9229, 9333] as const;
export const HOST_CDP_DEFAULT_PORT = 9222;

export function hostBrowserCdpEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.AGENTOS_HOST_BROWSER_CDP !== "0";
}

export function hostBrowserCdpUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const url = env.AGENTOS_HOST_BROWSER_CDP_URL?.trim() ?? "";
  return url || null;
}

export function looksLikeChromiumWindow(title: string, app = ""): boolean {
  const hay = `${title} ${app}`.toLowerCase();
  return (
    hay.includes("chrome") ||
    hay.includes("chromium") ||
    hay.includes("edge") ||
    hay.includes("brave") ||
    hay.includes("msedge")
  );
}

export function chromiumDebugArgs(port = HOST_CDP_DEFAULT_PORT): string {
  return `--remote-debugging-port=${port}`;
}

export function withChromiumDebuggingPort(command: string, port = HOST_CDP_DEFAULT_PORT): string {
  if (/--remote-debugging-port=\d+/.test(command)) return command;
  if (!/\b(msedge|chrome|brave|chromium)\b/i.test(command) && !/Start-Process/i.test(command)) {
    return command;
  }
  if (/\b(msedge|chrome|brave|chromium)\b/i.test(command)) {
    return command.replace(
      /\b(msedge|chrome|brave|chromium)\b/i,
      `$1 '${chromiumDebugArgs(port)}'`,
    );
  }
  return command;
}

export async function discoverHostBrowserCdpUrl(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const fixed = hostBrowserCdpUrl(env);
  if (fixed) return fixed;
  for (const port of HOST_CDP_PORTS) {
    const endpoint = `http://127.0.0.1:${port}`;
    try {
      const response = await fetchImpl(`${endpoint}/json/version`, {
        signal: AbortSignal.timeout(250),
      });
      if (response.ok) return endpoint;
    } catch {
      // Port closed; try the next candidate.
    }
  }
  return null;
}

export interface HostCdpAction {
  action: "click" | "type" | "snapshot";
  element?: string;
  text?: string;
}

export async function tryHostBrowserCdp(
  frontWindow: string,
  action: HostCdpAction,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ ok: boolean; summary: string; outline?: string } | null> {
  if (!hostBrowserCdpEnabled(env)) return null;
  if (!looksLikeChromiumWindow(frontWindow)) return null;
  const endpoint = await discoverHostBrowserCdpUrl(env);
  if (!endpoint) {
    return {
      ok: false,
      summary: "No Chromium debugging port is open; falling back to UIA.",
    };
  }
  try {
    const { chromium } = await import("playwright");
    const browser = await chromium.connectOverCDP(endpoint);
    try {
      const context = browser.contexts()[0];
      const page = context?.pages()[0];
      if (!page) return { ok: false, summary: "CDP attached but no page was open." };
      if (action.action === "snapshot") {
        const snapshot = await page.accessibility.snapshot().catch(() => null);
        const outline = snapshot
          ? JSON.stringify(snapshot).slice(0, 4000)
          : await page
              .locator("body")
              .innerText()
              .catch(() => "");
        return {
          ok: true,
          summary: "Read the host browser accessibility tree over CDP.",
          outline: outline.slice(0, 4000),
        };
      }
      if (action.action === "click" && action.element) {
        await page.getByText(action.element, { exact: false }).first().click({ timeout: 4_000 });
        return { ok: true, summary: `Clicked "${action.element}" in the host browser over CDP.` };
      }
      if (action.action === "type" && action.text) {
        if (action.element) {
          await page.getByLabel(action.element, { exact: false }).first().fill(action.text);
        } else {
          await page.keyboard.type(action.text);
        }
        return { ok: true, summary: "Typed into the host browser over CDP." };
      }
      return { ok: false, summary: "CDP attach does not handle that host action." };
    } finally {
      await browser.close().catch(() => undefined);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      summary: `CDP attach failed (${message.slice(0, 160)}); falling back to UIA.`,
    };
  }
}
