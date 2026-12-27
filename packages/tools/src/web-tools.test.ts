import { afterEach, describe, expect, test } from "bun:test";
import {
  assertPublicHttpUrl,
  fetchURL,
  isBlockedIp,
  parseDuckDuckGoHtml,
  searchWeb,
  setPublicHttpRequesterForTests,
} from "./web-tools.ts";

describe("public URL guard", () => {
  test("blocks loopback, link-local, and rewritten private addresses", async () => {
    expect(isBlockedIp("8.8.8.8")).toBe(false);
    expect(isBlockedIp("127.0.0.1")).toBe(true);
    expect(isBlockedIp("::ffff:7f00:1")).toBe(true);
    for (const url of [
      "http://127.0.0.1/latest/meta-data",
      "http://2130706433/",
      "http://169.254.169.254/",
      "http://10.1.2.3/",
      "http://[::1]/",
      "http://localhost:8787/health",
      "file:///etc/passwd",
      "http://user:pass@example.com/",
    ]) {
      const result = await fetchURL(url);
      expect(result).toMatchObject({ error: expect.any(String) });
      expect(String((result as { error: string }).error).toLowerCase()).not.toContain(
        "econnrefused",
      );
    }
  });

  test("accepts a public address literal without contacting it", async () => {
    const url = await assertPublicHttpUrl("https://8.8.8.8/dns-query");
    expect(url.hostname).toBe("8.8.8.8");
  });

  test("does not follow a redirect onto the host network", async () => {
    setPublicHttpRequesterForTests(async (target) => {
      if (target.address === "127.0.0.1" || target.url.hostname === "127.0.0.1")
        throw new Error("redirect target was fetched");
      return {
        status: 302,
        headers: { location: "http://127.0.0.1/" },
        text: "",
      };
    });
    try {
      const result = await fetchURL("https://8.8.8.8/start");
      expect(result).toEqual({ error: "URL targets a private or local network address" });
    } finally {
      setPublicHttpRequesterForTests(null);
    }
  });
});

const DDG_HTML = `<html><body>
  <div class="result result--ad">
    <a class="result__a" href="//duckduckgo.com/y.js?ad_domain=ads.example&u3=x">Sponsored</a>
    <a class="result__snippet" href="//duckduckgo.com/y.js?ad_domain=ads.example">Buy now</a>
  </div>
  <div class="result">
    <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.espncricinfo.com%2Flive&amp;rut=abc">Live <b>score</b> - Cricinfo</a>
    <a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.espncricinfo.com%2Flive">Ball by ball <b>commentary</b>.</a>
  </div>
  <div class="result">
    <a class="result__a" href="https://example.org/direct">Direct link</a>
  </div>
</body></html>`;

describe("web search backends", () => {
  const saved = {
    fetch: globalThis.fetch,
    brave: process.env.BRAVE_API_KEY,
    tavily: process.env.TAVILY_API_KEY,
    fallback: process.env.WEB_SEARCH_FALLBACK,
  };
  const restore = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  afterEach(() => {
    globalThis.fetch = saved.fetch;
    restore("BRAVE_API_KEY", saved.brave);
    restore("TAVILY_API_KEY", saved.tavily);
    restore("WEB_SEARCH_FALLBACK", saved.fallback);
  });

  function useSearchEnv(env: { brave?: string; tavily?: string; fallback?: string }) {
    restore("BRAVE_API_KEY", env.brave);
    restore("TAVILY_API_KEY", env.tavily);
    restore("WEB_SEARCH_FALLBACK", env.fallback);
  }

  function mockFetch(handler: (url: string, init?: RequestInit) => Response): string[] {
    const hosts: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      hosts.push(new URL(url).hostname);
      return handler(url, init);
    }) as typeof fetch;
    return hosts;
  }

  test("parses DuckDuckGo HTML, unwraps redirect links, and drops ads", () => {
    expect(parseDuckDuckGoHtml(DDG_HTML)).toEqual([
      {
        title: "Live score - Cricinfo",
        url: "https://www.espncricinfo.com/live",
        snippet: "Ball by ball commentary.",
      },
      { title: "Direct link", url: "https://example.org/direct", snippet: "" },
    ]);
  });

  test("uses keyless DuckDuckGo when no search key is set", async () => {
    useSearchEnv({});
    const hosts = mockFetch(() => new Response(DDG_HTML, { status: 200 }));
    const result = (await searchWeb("cricket score")) as { results: unknown[]; source: string };
    expect(hosts).toEqual(["html.duckduckgo.com"]);
    expect(result.source).toBe("web_search");
    expect(result.results).toHaveLength(2);
  });

  test("prefers Tavily over the keyless fallback when TAVILY_API_KEY is set", async () => {
    useSearchEnv({ tavily: "tvly-test" });
    let auth = "";
    const hosts = mockFetch((_url, init) => {
      auth = new Headers(init?.headers).get("authorization") ?? "";
      return Response.json({ results: [{ title: "T", url: "https://t.example", content: "c" }] });
    });
    const result = (await searchWeb("q")) as { results: unknown[] };
    expect(hosts).toEqual(["api.tavily.com"]);
    expect(auth).toBe("Bearer tvly-test");
    expect(result.results).toEqual([{ title: "T", url: "https://t.example", snippet: "c" }]);
  });

  test("falls through to the next backend when one errors", async () => {
    useSearchEnv({ brave: "brave-key" });
    const hosts = mockFetch((url) =>
      url.includes("brave.com")
        ? new Response("quota", { status: 429 })
        : new Response(DDG_HTML, { status: 200 }),
    );
    const result = (await searchWeb("q")) as { results: unknown[] };
    expect(hosts).toEqual(["api.search.brave.com", "html.duckduckgo.com"]);
    expect(result.results).toHaveLength(2);
  });

  test("reports a configuration error when every backend is disabled", async () => {
    useSearchEnv({ fallback: "off" });
    const hosts = mockFetch(() => new Response("", { status: 500 }));
    const result = (await searchWeb("q")) as { error: string };
    expect(hosts).toEqual([]);
    expect(result.error).toMatch(/not configured/);
  });
});
