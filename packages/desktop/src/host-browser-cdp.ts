/**
 * Opt-in Playwright CDP attach for a focused Chrome/Edge started with a debugging port.
 * Off unless AGENTOS_HOST_BROWSER_CDP=1 and AGENTOS_HOST_BROWSER_CDP_URL is set.
 */

export function hostBrowserCdpEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.AGENTOS_HOST_BROWSER_CDP === "1" && Boolean(env.AGENTOS_HOST_BROWSER_CDP_URL?.trim());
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
  const endpoint = hostBrowserCdpUrl(env);
  if (!endpoint) return null;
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
