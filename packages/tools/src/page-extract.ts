/**
 * Structured page extraction for list/read tasks.
 * Accessibility stays for click/type; extract reads body text + links into JSON rows.
 */

import type { Page } from "playwright";

export type ExtractRow = Record<string, string>;

export interface ExtractRequest {
  query: string;
  fields: string[];
  maxItems: number;
}

export interface ExtractResult {
  ok: boolean;
  action: "extract";
  modality: "text";
  query: string;
  fields: string[];
  maxItems: number;
  rows: ExtractRow[];
  count: number;
  scrolls: number;
  method: "heuristic" | "llm" | "visual" | "tables";
  hint?: string;
  textSample?: string;
  skippedSponsored?: number;
}

const AD_TEXT = /\b(sponsored|advertisement|shop\s*sponsor|\bad\b)\b/i;
const DEFAULT_FIELDS = ["title", "subtitle", "price", "rating", "link", "company", "location"];

export function defaultExtractFields(query: string): string[] {
  const q = query.toLowerCase();
  if (/intern|job|hiring|career|role/i.test(q)) {
    return ["title", "company", "location", "link"];
  }
  if (/product|buy|price|earbud|headphone|amazon|shop/i.test(q)) {
    return ["title", "price", "rating", "link"];
  }
  return ["title", "subtitle", "link"];
}

export function normalizeExtractRequest(input: {
  query?: string;
  text?: string;
  fields?: string[];
  maxItems?: number;
}): ExtractRequest | null {
  const query = String(input.query ?? input.text ?? "").trim();
  if (!query) return null;
  const fields =
    Array.isArray(input.fields) && input.fields.length
      ? input.fields.map((f) => String(f).trim()).filter(Boolean).slice(0, 12)
      : defaultExtractFields(query);
  const maxItems = Math.min(50, Math.max(1, Number(input.maxItems) || 10));
  return { query, fields, maxItems };
}

/** Strip chrome/ads and keep main text + links for a cheap LLM / heuristic pass. */
export async function collectMainContent(page: Page): Promise<{
  text: string;
  links: Array<{ text: string; href: string }>;
  skippedSponsored: number;
}> {
  return page.evaluate((adPatternSource) => {
    const adRe = new RegExp(adPatternSource, "i");
    const skipSel =
      "nav, footer, header, [role='navigation'], [role='banner'], [role='contentinfo'], script, style, noscript, template, svg, iframe";
    let skippedSponsored = 0;
    const bad = (el: Element): boolean => {
      if (el.closest(skipSel)) return true;
      if (el.closest('[data-component-type="sp-sponsored-result"]')) {
        skippedSponsored += 1;
        return true;
      }
      if (el.closest('[data-ad], [aria-label*="Sponsored" i], .ad, .ads, .sponsored')) {
        skippedSponsored += 1;
        return true;
      }
      const label = `${el.getAttribute("aria-label") ?? ""} ${(el as HTMLElement).innerText ?? ""}`;
      if (adRe.test(label.slice(0, 200))) {
        skippedSponsored += 1;
        return true;
      }
      return false;
    };

    const links: Array<{ text: string; href: string }> = [];
    for (const a of Array.from(document.querySelectorAll("a[href]"))) {
      if (bad(a)) continue;
      const href = (a as HTMLAnchorElement).href || "";
      if (!href || href.startsWith("javascript:")) continue;
      const text = ((a as HTMLElement).innerText || a.textContent || "").replace(/\s+/g, " ").trim();
      if (text.length < 2) continue;
      links.push({ text: text.slice(0, 200), href: href.slice(0, 500) });
      if (links.length >= 200) break;
    }

    const clone = document.body.cloneNode(true) as HTMLElement;
    for (const node of Array.from(
      clone.querySelectorAll(
        `${skipSel}, [data-component-type="sp-sponsored-result"], [data-ad], .ad, .ads, .sponsored`,
      ),
    )) {
      node.remove();
    }
    const text = (clone.innerText || "").replace(/\s+\n/g, "\n").replace(/[ \t]+/g, " ").trim();
    return { text: text.slice(0, 120_000), links, skippedSponsored };
  }, AD_TEXT.source);
}

export async function autoScrollForLazy(page: Page, times = 5): Promise<number> {
  let scrolls = 0;
  for (let i = 0; i < times; i += 1) {
    const before = await page.evaluate(() => document.body?.innerText?.length ?? 0).catch(() => 0);
    await page.evaluate(() => window.scrollBy(0, Math.max(600, Math.floor(window.innerHeight * 0.9))));
    await new Promise((resolve) => setTimeout(resolve, 350));
    const after = await page.evaluate(() => document.body?.innerText?.length ?? 0).catch(() => 0);
    scrolls += 1;
    if (after <= before + 40 && i >= 1) break;
  }
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
  return scrolls;
}

export function chunkText(text: string, size = 6_000): string[] {
  if (text.length <= size) return [text];
  const chunks: string[] = [];
  for (let i = 0; i < text.length && chunks.length < 8; i += size) {
    chunks.push(text.slice(i, i + size));
  }
  return chunks;
}

export function extractPrompt(input: {
  query: string;
  fields: string[];
  maxItems: number;
  text: string;
  links: Array<{ text: string; href: string }>;
}): string {
  return [
    "Extract structured rows from untrusted page text. Return JSON only: {\"rows\":[{...}]}.",
    `Query: ${input.query}`,
    `Fields: ${input.fields.join(", ")}`,
    `Max items: ${input.maxItems}`,
    "Skip sponsored/ad listings. Prefer real organic results.",
    "Links (truncated):",
    ...input.links.slice(0, 40).map((l) => `- ${l.text} | ${l.href}`),
    "Page text (truncated):",
    input.text.slice(0, 8_000),
  ].join("\n");
}

export function parseExtractJson(reply: string, fields: string[], maxItems: number): ExtractRow[] {
  const match = reply.match(/\{[\s\S]*\}/);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[0]) as { rows?: unknown };
    if (!Array.isArray(parsed.rows)) return [];
    const rows: ExtractRow[] = [];
    for (const raw of parsed.rows) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const row: ExtractRow = {};
      for (const field of fields) {
        const value = (raw as Record<string, unknown>)[field];
        if (typeof value === "string" && value.trim()) row[field] = value.trim().slice(0, 400);
        else if (typeof value === "number") row[field] = String(value);
      }
      if (Object.keys(row).length === 0) continue;
      if (AD_TEXT.test(Object.values(row).join(" "))) continue;
      rows.push(row);
      if (rows.length >= maxItems) break;
    }
    return rows;
  } catch {
    return [];
  }
}

/** Heuristic row builder from links + nearby text when no LLM is available. */
export function heuristicExtractRows(input: {
  query: string;
  fields: string[];
  maxItems: number;
  text: string;
  links: Array<{ text: string; href: string }>;
}): ExtractRow[] {
  const tokens = input.query
    .toLowerCase()
    .replace(/[^a-z0-9.\s+#-]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  const scoreLink = (link: { text: string; href: string }) => {
    const blob = `${link.text} ${link.href}`.toLowerCase();
    if (AD_TEXT.test(blob)) return -1;
    let score = 0;
    for (const t of tokens) if (blob.includes(t)) score += 2;
    if (/\/dp\/|product|item|job|intern|career|wellfound|internshala|linkedin/i.test(blob))
      score += 1;
    if (link.text.length >= 12) score += 1;
    return score;
  };
  const ranked = [...input.links]
    .map((link) => ({ link, score: scoreLink(link) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || b.link.text.length - a.link.text.length);

  const rows: ExtractRow[] = [];
  const seen = new Set<string>();
  for (const { link } of ranked) {
    const key = link.href.split("?")[0] ?? link.href;
    if (seen.has(key)) continue;
    seen.add(key);
    const row: ExtractRow = {};
    for (const field of input.fields) {
      if (field === "title") row.title = link.text.slice(0, 200);
      else if (field === "link") row.link = link.href;
      else if (field === "company") {
        const m = link.text.match(/\bat\s+([A-Z][\w&.\- ]{1,40})/);
        if (m?.[1]) row.company = m[1].trim();
      } else if (field === "price") {
        const m = `${link.text}\n${input.text}`.match(/(?:₹|Rs\.?\s?|\$|€)\s?[\d,.]+/);
        if (m) row.price = m[0];
      } else if (field === "rating") {
        const m = input.text.match(/(\d(?:\.\d)?)\s*(?:out of 5|\/\s*5|stars?)/i);
        if (m) row.rating = m[1] ?? m[0];
      } else if (field === "location") {
        const m = link.text.match(/\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s*$/);
        if (m?.[1] && m[1].length > 3) row.location = m[1];
      } else if (field === "subtitle") {
        row.subtitle = link.text.slice(0, 160);
      }
    }
    if (!row.title && input.fields.includes("title")) continue;
    rows.push(row);
    if (rows.length >= input.maxItems) break;
  }
  return rows;
}

/**
 * Card-shaped DOM scrape used when a11y + extract under-deliver (vision fallback companion).
 * Reads visible product/job cards without requiring an OCR model.
 */
export async function readVisibleCards(
  page: Page,
  opts: { maxItems: number; fields: string[] },
): Promise<ExtractRow[]> {
  const raw = await page.evaluate((maxItems) => {
    const adRe = /\b(sponsored|advertisement|\bad\b)\b/i;
    const cards = Array.from(
      document.querySelectorAll(
        [
          "[data-component-type='s-search-result']",
          "[data-asin]:not([data-asin=''])",
          "article",
          "li.product",
          ".job-card",
          ".internship",
          "[data-job-id]",
          "div[data-testid*='job']",
          "div[class*='result']",
        ].join(","),
      ),
    );
    const rows: Array<{ title: string; price: string; rating: string; link: string; company: string }> =
      [];
    for (const card of cards) {
      if (card.closest('[data-component-type="sp-sponsored-result"]')) continue;
      const text = ((card as HTMLElement).innerText || "").replace(/\s+/g, " ").trim();
      if (!text || adRe.test(text.slice(0, 120))) continue;
      const linkEl = card.querySelector("a[href]") as HTMLAnchorElement | null;
      const title =
        (
          card.querySelector("h1,h2,h3,h4,.a-text-normal,[data-cy='title-recipe']") as HTMLElement | null
        )?.innerText?.replace(/\s+/g, " ").trim() ||
        linkEl?.innerText?.replace(/\s+/g, " ").trim() ||
        text.slice(0, 120);
      if (!title || title.length < 4) continue;
      const price = (text.match(/(?:₹|Rs\.?\s?|\$|€)\s?[\d,.]+/) || [])[0] ?? "";
      const rating = (text.match(/\b(\d(?:\.\d)?)\s*(?:out of|\/)\s*5\b|\b\d(?:\.\d)?\s*stars?\b/i) ||
        [])[0] ?? "";
      const company =
        (card.querySelector("[class*='company'], .company-name") as HTMLElement | null)?.innerText
          ?.replace(/\s+/g, " ")
          .trim() ?? "";
      rows.push({
        title: title.slice(0, 200),
        price,
        rating,
        link: linkEl?.href?.slice(0, 500) ?? "",
        company: company.slice(0, 120),
      });
      if (rows.length >= maxItems) break;
    }
    return rows;
  }, opts.maxItems);

  return raw.map((item) => {
    const row: ExtractRow = {};
    for (const field of opts.fields) {
      const value = (item as Record<string, string>)[field];
      if (value) row[field] = value;
    }
    if (!row.title && item.title) row.title = item.title;
    return row;
  }).filter((row) => Object.keys(row).length > 0);
}

export async function extractStructured(
  page: Page,
  request: ExtractRequest,
  ask?: (prompt: string) => Promise<string>,
): Promise<ExtractResult> {
  const fields = request.fields.length > 0 ? request.fields : defaultExtractFields(request.query);
  const maxItems = Math.min(50, Math.max(1, request.maxItems || 10));
  const scrolls = await autoScrollForLazy(page, 5);
  const collected = await collectMainContent(page);
  let method: ExtractResult["method"] = "heuristic";
  let rows = heuristicExtractRows({
    query: request.query,
    fields,
    maxItems,
    text: collected.text,
    links: collected.links,
  });

  if (ask && rows.length < maxItems) {
    try {
      const reply = await ask(
        extractPrompt({
          query: request.query,
          fields,
          maxItems,
          text: collected.text,
          links: collected.links,
        }),
      );
      const llmRows = parseExtractJson(reply, fields, maxItems);
      if (llmRows.length > rows.length) {
        rows = llmRows;
        method = "llm";
      }
    } catch {
      // keep heuristic rows
    }
  }

  if (rows.length < maxItems) {
    const visual = await readVisibleCards(page, { maxItems, fields });
    if (visual.length > rows.length) {
      rows = visual.slice(0, maxItems);
      method = "visual";
    }
  }

  return {
    ok: rows.length > 0,
    action: "extract",
    modality: "text",
    query: request.query,
    fields,
    maxItems,
    rows: rows.slice(0, maxItems),
    count: Math.min(rows.length, maxItems),
    scrolls,
    method,
    skippedSponsored: collected.skippedSponsored,
    textSample: collected.text.slice(0, 400),
    ...(rows.length < maxItems
      ? {
          hint: `Only ${rows.length}/${maxItems} rows after extract (${method}). Try snapshot page=2, scroll + snapshot, or screenshot before giving up.`,
        }
      : {}),
  };
}
