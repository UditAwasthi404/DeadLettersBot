/**
 * Default-on Chromium CDP helpers for host browser steps.
 * AGENTOS_HOST_BROWSER_CDP=0 disables attach. A fixed URL is optional.
 */

import type { Browser, Locator, Page } from "playwright";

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

const PAGE_PROBE_TIMEOUT_MS = 1_500;
const CONTROL_TIMEOUT_MS = 4_000;
const MAX_CONTROL_MATCHES = 20;

/** A string expression so this module typechecks without the DOM lib. */
const PAGE_STATE_EXPRESSION = `({
  visibilityState: document.visibilityState,
  hidden: document.hidden,
  focused: document.hasFocus(),
  title: document.title,
  url: location.href
})`;

type AriaRole = Parameters<Page["getByRole"]>[0];

const CLICK_ROLES: readonly AriaRole[] = [
  "button",
  "link",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "tab",
  "checkbox",
  "radio",
  "switch",
  "option",
  "treeitem",
  "combobox",
  "textbox",
  "searchbox",
  "spinbutton",
  "slider",
];

const TYPE_ROLES: readonly AriaRole[] = ["textbox", "searchbox", "combobox", "spinbutton"];

interface PageProbe {
  page: Page;
  readable: boolean;
  visible: boolean;
  focused: boolean;
  title: string;
  url: string;
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("CDP probe timed out")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function openPages(browser: Browser): Page[] {
  return browser
    .contexts()
    .flatMap((context) => context.pages())
    .filter((page) => !page.isClosed() && !page.url().startsWith("devtools://"));
}

async function probePage(page: Page): Promise<PageProbe> {
  const url = page.url();
  try {
    const state = (await withTimeout(
      page.evaluate(PAGE_STATE_EXPRESSION),
      PAGE_PROBE_TIMEOUT_MS,
    )) as Record<string, unknown> | null;
    if (!state || typeof state.visibilityState !== "string" || typeof state.hidden !== "boolean") {
      throw new Error("CDP page state unavailable");
    }
    return {
      page,
      readable: true,
      visible: state.visibilityState === "visible" && state.hidden === false,
      focused: state.focused === true,
      title: typeof state.title === "string" ? state.title : "",
      url: typeof state.url === "string" && state.url ? state.url : url,
    };
  } catch {
    const title = await withTimeout(page.title(), PAGE_PROBE_TIMEOUT_MS).catch(() => null);
    return {
      page,
      readable: false,
      visible: false,
      focused: false,
      title: title ?? "",
      url,
    };
  }
}

function normalizeTitle(value: string): string {
  return value
    .replace(/\u200b|\ufeff/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Length of the page title when the front window title begins with it, else 0. */
function titleMatch(front: string, candidate: string): number {
  const title = normalizeTitle(candidate);
  if (!title) return 0;
  if (front === title) return title.length;
  if (!front.startsWith(title)) return 0;
  const rest = front.slice(title.length);
  if (/^ [-–—|] /.test(rest)) return title.length;
  if (/^ and \d+ more (pages?|tabs?)\b/.test(rest)) return title.length;
  return 0;
}

function pageTitleMatch(front: string, probe: PageProbe): number {
  if (normalizeTitle(probe.title)) return titleMatch(front, probe.title);
  const bare = probe.url.replace(/^[a-z]+:\/\//i, "").replace(/\/$/, "");
  return titleMatch(front, probe.url) || titleMatch(front, bare);
}

function isGenericBrowserTitle(front: string): boolean {
  return /^(google chrome|chrome|chromium|microsoft edge|msedge|edge|brave)( browser)?$/.test(
    front,
  );
}

/**
 * The one tab that is visible and agrees with the front window title.
 * Returns null when that tab cannot be identified uniquely.
 */
async function foregroundPage(pages: Page[], frontWindow: string): Promise<Page | null> {
  const front = normalizeTitle(frontWindow);
  const probes = (await Promise.all(pages.map(probePage))).map((probe) => ({
    ...probe,
    match: pageTitleMatch(front, probe),
  }));
  const visible = probes.filter((probe) => probe.visible);
  if (!visible.length) return null;

  const best = Math.max(0, ...probes.map((probe) => probe.match));
  let pool: typeof probes;
  if (best > 0) {
    const named = probes.filter((probe) => probe.match === best);
    if (named.some((probe) => !probe.readable)) return null;
    pool = named.filter((probe) => probe.visible);
  } else {
    if (!isGenericBrowserTitle(front)) return null;
    if (probes.some((probe) => !probe.readable)) return null;
    pool = visible;
  }

  if (pool.length === 1) return pool[0]?.page ?? null;
  const focused = pool.filter((probe) => probe.focused);
  return focused.length === 1 ? (focused[0]?.page ?? null) : null;
}

type ControlMatch = { kind: "one"; locator: Locator } | { kind: "none" } | { kind: "many" };

async function visibleMatches(locator: Locator): Promise<Locator[] | "many"> {
  const count = await locator.count();
  if (count === 0) return [];
  if (count > MAX_CONTROL_MATCHES) return "many";
  const items = count === 1 ? [locator] : await locator.all();
  const visible: Locator[] = [];
  for (const item of items) {
    if (await item.isVisible()) visible.push(item);
    if (visible.length > 1) return "many";
  }
  return visible;
}

async function uniqueControl(locators: Locator[]): Promise<ControlMatch> {
  const found: Locator[] = [];
  for (const matches of await Promise.all(locators.map(visibleMatches))) {
    if (matches === "many") return { kind: "many" };
    found.push(...matches);
    if (found.length > 1) return { kind: "many" };
  }
  const [locator] = found;
  return locator ? { kind: "one", locator } : { kind: "none" };
}

async function firstControlMatch(tiers: Array<() => Locator[]>): Promise<ControlMatch> {
  for (const tier of tiers) {
    const match = await uniqueControl(tier());
    if (match.kind !== "none") return match;
  }
  return { kind: "none" };
}

function clickControl(page: Page, name: string): Promise<ControlMatch> {
  return firstControlMatch([
    () => CLICK_ROLES.map((role) => page.getByRole(role, { name, exact: true })),
    () => [page.getByLabel(name, { exact: true })],
    () => [page.getByText(name, { exact: true })],
  ]);
}

function typeControl(page: Page, name: string): Promise<ControlMatch> {
  return firstControlMatch([
    () => [page.getByLabel(name, { exact: true })],
    () => TYPE_ROLES.map((role) => page.getByRole(role, { name, exact: true })),
    () =>
      typeof page.getByPlaceholder === "function"
        ? [page.getByPlaceholder(name, { exact: true })]
        : [],
  ]);
}

function controlRefusal(name: string, match: ControlMatch): { ok: false; summary: string } {
  return {
    ok: false,
    summary:
      match.kind === "many"
        ? `More than one control is named "${name}" in the host browser; falling back to UIA.`
        : `No control is named exactly "${name}" in the host browser; falling back to UIA.`,
  };
}

export async function inspectHostCdpSensitive(
  frontWindow: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ sensitive: boolean; reason: "password" | "2fa" | "payment" | null; detail: string }> {
  const idle = { sensitive: false, reason: null, detail: "" };
  if (!hostBrowserCdpEnabled(env) || !looksLikeChromiumWindow(frontWindow)) return idle;
  const endpoint = await discoverHostBrowserCdpUrl(env);
  if (!endpoint) return idle;
  try {
    const { chromium } = await import("playwright");
    const browser = await chromium.connectOverCDP(endpoint);
    try {
      const page = await foregroundPage(openPages(browser), frontWindow);
      if (!page) return idle;
      const url = page.url();
      const title = await page.title().catch(() => frontWindow);
      if (
        (await page
          .locator('input[type="password"]')
          .count()
          .catch(() => 0)) > 0
      ) {
        return { sensitive: true, reason: "password", detail: "input[type=password]" };
      }
      if (
        (await page
          .locator('input[autocomplete="one-time-code"]')
          .count()
          .catch(() => 0)) > 0
      ) {
        return { sensitive: true, reason: "2fa", detail: "autocomplete=one-time-code" };
      }
      if (
        (await page
          .locator('input[autocomplete="cc-number"], input[autocomplete="cc-csc"]')
          .count()
          .catch(() => 0)) > 0
      ) {
        return { sensitive: true, reason: "payment", detail: "autocomplete=cc-number|cc-csc" };
      }
      const blob = `${title} ${url}`;
      if (/\b(2fa|mfa|otp|one[-\s]?time|verification code)\b/i.test(blob)) {
        return { sensitive: true, reason: "2fa", detail: "2FA URL or title" };
      }
      if (/\b(checkout|payment|billing|card number)\b/i.test(blob)) {
        return { sensitive: true, reason: "payment", detail: "payment URL or title" };
      }
      if (/\b(password|sign[\s-]?in|log[\s-]?in)\b/i.test(blob)) {
        return { sensitive: true, detail: "credential URL or title", reason: "password" };
      }
      return idle;
    } finally {
      await browser.close().catch(() => undefined);
    }
  } catch {
    return idle;
  }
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
    return { ok: false, summary: "No Chromium debugging port is open; falling back to UIA." };
  }
  try {
    const { chromium } = await import("playwright");
    const browser = await chromium.connectOverCDP(endpoint);
    try {
      const pages = openPages(browser);
      if (!pages.length) return { ok: false, summary: "CDP attached but no page was open." };
      const page = await foregroundPage(pages, frontWindow);
      if (!page) {
        return {
          ok: false,
          summary: "Could not identify the foreground browser tab; falling back to UIA.",
        };
      }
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
      const name = action.element?.trim() ?? "";
      if (action.action === "click" && name) {
        const match = await clickControl(page, name);
        if (match.kind !== "one") return controlRefusal(name, match);
        await match.locator.click({ timeout: CONTROL_TIMEOUT_MS });
        return { ok: true, summary: `Clicked "${action.element}" in the host browser over CDP.` };
      }
      if (action.action === "type" && action.text) {
        if (action.element) {
          const match = name ? await typeControl(page, name) : ({ kind: "none" } as const);
          if (match.kind !== "one") return controlRefusal(action.element, match);
          await match.locator.fill(action.text, { timeout: CONTROL_TIMEOUT_MS });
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
