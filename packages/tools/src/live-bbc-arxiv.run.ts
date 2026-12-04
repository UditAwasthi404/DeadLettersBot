/**
 * Live headless extraction: BBC Technology AI stories + arXiv cs.AI titles.
 * Run: bun packages/tools/src/live-bbc-arxiv.run.ts
 */
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrowserSession } from "./browser-tools.ts";

type ComputerResult = {
  ok?: boolean;
  outline?: string;
  text?: string;
  title?: string;
  url?: string;
  matches?: Array<{ name?: string; role?: string; ref?: string }>;
  matchCount?: number;
  poor?: boolean;
  pages?: number;
  error?: string;
  image?: unknown;
};

async function act(
  session: BrowserSession,
  args: Record<string, unknown>,
): Promise<ComputerResult> {
  const result = (await session.computer(args)) as ComputerResult;
  if (result.error) throw new Error(`${args.action}: ${result.error}`);
  if (result.ok === false)
    throw new Error(`${args.action} ok:false ${JSON.stringify(result).slice(0, 240)}`);
  return result;
}

function softAct(
  session: BrowserSession,
  args: Record<string, unknown>,
): Promise<ComputerResult | null> {
  return act(session, args).catch(() => null);
}

function cleanLine(line: string): string {
  return line
    .replace(/^\s*@e\d+\s+/, "")
    .replace(/^(?:link|heading|statictext|paragraph|listitem|disclosure)\s+/, "")
    .replace(/^"(.+)"(?:\s+\[[^\]]+\])?$/, "$1")
    .replace(/^image unavailable\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function headlinesFrom(text: string, limit: number): string[] {
  const lines = text
    .split(/\n+/)
    .map(cleanLine)
    .filter((line) => line.length >= 24 && line.length <= 180)
    .filter(
      (line) =>
        !/header\/nav\/footer|skip to main|help|login|menu|subscribe|cookie/i.test(line) &&
        !/^statictext\b/i.test(line),
    );
  const ai = /ai|artificial intelligence|machine learning|llm|chatgpt|openai|robot|model|chip/i;
  const preferred = lines.filter((line) => ai.test(line));
  const picked = (preferred.length >= Math.min(3, limit) ? preferred : lines).slice(0, limit);
  return [...new Set(picked)];
}

async function main(): Promise<void> {
  const session = new BrowserSession();
  await session.launchLocal();
  try {
    const bbcNav = await act(session, {
      action: "navigate",
      url: "https://www.bbc.com/news/technology",
    });
    console.log("BBC navigate", { ok: bbcNav.ok, title: bbcNav.title, url: bbcNav.url });

    const page1 = await act(session, { action: "snapshot", page: 1 });
    const find = await act(session, { action: "find", query: "AI", role: "link" });
    const read = await act(session, { action: "read", ref: "main" });
    const pages = Math.max(1, page1.pages ?? 1);
    const page2 =
      pages > 1 ? await softAct(session, { action: "snapshot", page: 2 }) : null;

    const fromFind = (find.matches ?? [])
      .map((match) => match.name?.trim() ?? "")
      .filter(Boolean);
    let bbcHeadlines = [
      ...new Set([
        ...fromFind.map(cleanLine),
        ...headlinesFrom(read.text ?? "", 12),
        ...headlinesFrom(page1.outline ?? "", 12),
        ...headlinesFrom(page2?.outline ?? "", 12),
        ...headlinesFrom(bbcNav.outline ?? "", 12),
      ]),
    ]
      .map(cleanLine)
      .filter((line) => /ai|artificial|robot|chip|model|llm|openai|tech/i.test(line))
      .filter((line) => !/^image unavailable$/i.test(line))
      .slice(0, 5);

    if (bbcHeadlines.length < 5) {
      for (const match of fromFind.map(cleanLine)) {
        if (match && !bbcHeadlines.includes(match)) bbcHeadlines.push(match);
        if (bbcHeadlines.length >= 5) break;
      }
    }
    bbcHeadlines = bbcHeadlines.slice(0, 5);

    console.log("BBC AI headlines:");
    for (const [index, line] of bbcHeadlines.entries()) {
      console.log(`  ${index + 1}. ${line}`);
    }

    const stories: Array<{ title: string; summary: string }> = [];
    for (const title of bbcHeadlines) {
      const hit = (find.matches ?? []).find((match) => match.name === title);
      if (hit?.ref) {
        await softAct(session, { action: "click", ref: hit.ref });
      }
      const body = await softAct(session, { action: "read", ref: "main" });
      stories.push({
        title,
        summary: (body?.text ?? title)
          .split("\n")
          .filter(Boolean)
          .slice(0, 4)
          .join(" ")
          .slice(0, 280),
      });
      await softAct(session, {
        action: "navigate",
        url: bbcNav.url || "https://www.bbc.com/technology",
      });
    }

    const arxiv = await act(session, {
      action: "navigate",
      url: "https://arxiv.org/list/cs.AI/recent",
    });
    console.log("arXiv navigate", { ok: arxiv.ok, title: arxiv.title, url: arxiv.url });
    if (/bbc/i.test(arxiv.title ?? "") || /BBC Technology/i.test(arxiv.outline ?? "")) {
      throw new Error("stale BBC outline after arXiv navigate");
    }
    const arxivSnap = await act(session, {
      action: "snapshot",
      expect: "Artificial Intelligence",
    });
    const arxivPages = Math.max(1, arxivSnap.pages ?? 1);
    const arxivExtra: string[] = [];
    for (let page = 1; page <= Math.min(arxivPages, 16); page += 1) {
      const snap = await softAct(session, { action: "snapshot", page });
      if (snap?.outline) arxivExtra.push(snap.outline);
    }
    const arxivRead = await softAct(session, { action: "read", ref: "main" });
    const fromPages = arxivExtra
      .join("\n")
      .split("\n")
      .map((line) => {
        const m = /statictext "([^"]{40,160})"/.exec(line);
        return m?.[1] ? cleanLine(m[1]) : "";
      })
      .filter(
        (name) =>
          name.length >= 40 &&
          !/showing first|Authors and titles|Skip to|pdf|html|other|arXiv:|entries \)|Computational Geometry|Computation and Language|Accepted at|Pages,|proceedings|Software Engineering/i.test(
            name,
          ) &&
          !(
            /^[A-Z][a-z]+(?: [A-Z][a-zA-Z.-]+){1,5}$/.test(name) && name.split(" ").length <= 6
          ),
      );
    const arxivTitles = [
      ...new Set([
        ...fromPages,
        ...headlinesFrom(arxivRead?.text ?? "", 12),
        ...headlinesFrom(arxiv.outline ?? "", 12),
      ]),
    ].slice(0, 5);
    console.log("arXiv paper titles:");
    for (const [index, line] of arxivTitles.entries()) {
      console.log(`  ${index + 1}. ${line}`);
    }

    const briefing = `<!doctype html><html><head><meta charset="utf-8"><title>AI briefing</title></head><body>
<h1>AI briefing</h1>
<h2>BBC Technology</h2>
<ol>${stories
      .map(
        (story) =>
          `<li><strong>${escapeHtml(story.title)}</strong><p>${escapeHtml(story.summary)}</p></li>`,
      )
      .join("\n")}</ol>
<h2>arXiv cs.AI</h2>
<ol>${arxivTitles.map((title) => `<li>${escapeHtml(title)}</li>`).join("\n")}</ol>
</body></html>`;
    const out = join(tmpdir(), "agentos-live-briefing.html");
    writeFileSync(out, briefing);
    console.log("briefing.html", out);
    console.log(JSON.stringify({ bbcHeadlines, arxivTitles, briefing: out }, null, 2));
    if (bbcHeadlines.length < 3) {
      throw new Error(`expected at least 3 BBC AI headlines, got ${bbcHeadlines.length}`);
    }
  } finally {
    await session.disconnect().catch(() => {});
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

await main();
