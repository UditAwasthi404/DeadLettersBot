import { describe, expect, test } from "bun:test";
import type { BlobStore, Database } from "@agentos/shared";
import {
  APP_ISOLATION_HEADERS,
  createIsolatedAppHost,
  normalizeAppSlug,
  publishHostedApp,
  scanAppBundle,
  schemaIdentifierForSlug,
} from "./app-publisher.ts";

function createMemoryBlob(): BlobStore {
  const map = new Map<string, Uint8Array>();
  return {
    async put(bucket: string, key: string, body: string | Uint8Array) {
      const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
      map.set(`${bucket}:${key}`, bytes);
    },
    async get(bucket: string, key: string) {
      return map.get(`${bucket}:${key}`) ?? null;
    },
  } as unknown as BlobStore;
}

describe("Phase 5A Origin-Isolated Hosted Apps (PublishApp)", () => {
  test("scanAppBundle blocks .env files, configured runtime secrets, PEM keys, API tokens, and high-entropy bearers", () => {
    const clean = scanAppBundle([
      {
        path: "index.html",
        content: "<!doctype html><html><body><h1>Sales Tracker</h1></body></html>",
      },
      {
        path: "app.js",
        content: "fetch('./api/records').then(r => r.json());",
      },
    ]);
    expect(clean.ok).toBe(true);
    expect(clean.findings).toHaveLength(0);

    const dirty = scanAppBundle(
      [
        { path: ".env.production", content: "FOO=bar" },
        {
          path: "leak.js",
          content: [
            "const aws = 'AKIAIOSFODNN7EXAMPLE';",
            "const jwt = 'my-super-secret-jwt-value-999';",
            "const key = '-----BEGIN RSA PRIVATE KEY-----';",
            "const hdr = 'Bearer aB3$kP9!mZ2@qR7#xL5^wN8&vT4*yH6(jC1)';",
          ].join("\n"),
        },
      ],
      ["my-super-secret-jwt-value-999"],
    );
    expect(dirty.ok).toBe(false);
    const rules = dirty.findings.map((f) => f.rule);
    expect(rules).toContain("forbidden_secret_file");
    expect(rules).toContain("aws_access_key");
    expect(rules).toContain("configured_runtime_secret");
    expect(rules).toContain("pem_private_key");
    expect(rules).toContain("high_entropy_bearer_token");
  });

  test("provisions restricted agentos_app_runner role, serves assets with strict CSP, and scopes /api/records to app_<slug>", async () => {
    expect(normalizeAppSlug("Sales Tracker 2026!")).toBe("sales-tracker-2026");
    expect(schemaIdentifierForSlug("sales-tracker")).toBe("app_sales_tracker");

    const executedSql: string[] = [];
    const mockDb = {
      async execute(query: { queryChunks?: unknown[] }) {
        const text = JSON.stringify(query);
        executedSql.push(text);
        return [];
      },
      async transaction<T>(fn: (tx: Database) => Promise<T>): Promise<T> {
        const tx = {
          async execute(query: unknown) {
            executedSql.push(JSON.stringify(query));
            return [{ id: "rec-1", collection: "leads", data: { company: "Acme" } }];
          },
        } as unknown as Database;
        return fn(tx);
      },
    } as unknown as Database;

    const blob = createMemoryBlob();
    const published = await publishHostedApp({
      db: mockDb,
      blob,
      accountId: "acc-1",
      botId: "bot-1",
      slug: "sales-tracker",
      title: "Sales Tracker",
      files: [
        {
          path: "index.html",
          content: "<!doctype html><title>Sales Tracker</title><script src='./app.js'></script>",
        },
        {
          path: "app.js",
          content: "console.log('isolated origin ok');",
        },
      ],
    });

    expect(published.ok).toBe(true);
    if (!published.ok) throw new Error("publish failed");
    expect(published.url).toBe("http://127.0.0.1:8790/apps/sales-tracker/");
    expect(published.schema).toBe("app_sales_tracker");
    expect(
      executedSql.some((s) => s.includes("REVOKE ALL ON SCHEMA public FROM agentos_app_runner")),
    ).toBe(true);
    expect(
      executedSql.some((s) =>
        s.includes("GRANT USAGE ON SCHEMA app_sales_tracker TO agentos_app_runner"),
      ),
    ).toBe(true);

    const appHost = createIsolatedAppHost({ db: mockDb, blob });
    const htmlRes = await appHost.request("http://127.0.0.1:8790/apps/sales-tracker/");
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("Content-Security-Policy")).toBe(
      APP_ISOLATION_HEADERS["Content-Security-Policy"] ?? "",
    );
    expect(htmlRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(htmlRes.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
    expect(await htmlRes.text()).toContain("<title>Sales Tracker</title>");

    // Also supports `<slug>.apps.<domain>` subdomain routing and SET LOCAL ROLE inside transaction
    const subRes = await appHost.request(
      "http://sales-tracker.apps.example.com/api/records?collection=leads",
      {
        headers: { Host: "sales-tracker.apps.example.com" },
      },
    );
    expect(subRes.status).toBe(200);
    expect(await subRes.json()).toEqual({
      items: [{ id: "rec-1", collection: "leads", data: { company: "Acme" } }],
    });
    expect(executedSql.some((s) => s.includes("SET LOCAL ROLE agentos_app_runner"))).toBe(true);
    expect(executedSql.some((s) => s.includes("SET LOCAL search_path = app_sales_tracker"))).toBe(
      true,
    );
  });
});
