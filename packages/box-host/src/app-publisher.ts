import { BUCKETS, type BlobStore, type Database } from "@agentos/shared";
import { sql } from "drizzle-orm";
import { Hono } from "hono";

export interface AppBundleFile {
  path: string;
  content: string;
  contentType?: string;
}

export interface SecretFinding {
  path: string;
  rule: string;
  snippet: string;
}

export interface SecretScanResult {
  ok: boolean;
  findings: SecretFinding[];
}

const FORBIDDEN_FILE_PATTERNS = [
  /(?:^|\/)\.env(?:\..+)?$/i,
  /\.(?:pem|key|p12|pfx)$/i,
  /(?:^|\/)id_(?:rsa|ed25519|ecdsa)$/i,
  /(?:^|\/)credentials\.json$/i,
];

const SECRET_REGEX_RULES: ReadonlyArray<{ rule: string; regex: RegExp }> = [
  {
    rule: "pem_private_key",
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/,
  },
  { rule: "aws_access_key", regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { rule: "stripe_secret_key", regex: /\bsk_(?:live|test)_[0-9a-zA-Z]{16,}\b/ },
  { rule: "slack_token", regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/ },
  { rule: "github_pat", regex: /\bgh[pousr]_[0-9A-Za-z]{20,}\b/ },
  { rule: "google_api_key", regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { rule: "xai_api_key", regex: /\bxai-[0-9A-Za-z_-]{20,}\b/ },
  { rule: "anthropic_api_key", regex: /\bsk-ant-[0-9A-Za-z_-]{20,}\b/ },
];

function shannonEntropy(value: string): number {
  if (!value) return 0;
  const freq = new Map<string, number>();
  for (const ch of value) {
    freq.set(ch, (freq.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of freq.values()) {
    const p = count / value.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function collectRuntimeSecrets(extraSecrets?: readonly string[]): string[] {
  const keys = [
    process.env.JWT_SECRET,
    process.env.JWT_SECRET_PREVIOUS,
    process.env.XAI_API_KEY,
    process.env.OPENAI_API_KEY,
    process.env.ANTHROPIC_API_KEY,
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
    process.env.NVIDIA_API_KEY,
    process.env.NGC_API_KEY,
    process.env.GROQ_API_KEY,
    process.env.DEEPSEEK_API_KEY,
    process.env.CEREBRAS_API_KEY,
    process.env.TOGETHER_API_KEY,
    process.env.FIREWORKS_API_KEY,
    process.env.OPENROUTER_API_KEY,
    process.env.OPENAI_COMPATIBLE_API_KEY,
    process.env.INFERENCE_API_KEY,
    process.env.WHISPER_API_KEY,
    process.env.BRAVE_API_KEY,
    process.env.TAVILY_API_KEY,
    process.env.S3_SECRET_KEY,
    process.env.CLERK_SECRET_KEY,
    process.env.CONNECTOR_ENCRYPTION_KEY,
    ...(extraSecrets ?? []),
  ];
  return keys
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter((v) => v.length >= 8 && v !== "minio12345");
}

/**
 * Deterministic pre-publication secret scanner. Blocks `.env`/key files, configured
 * provider/JWT secrets, PEM blocks, cloud/API tokens, and high-entropy bearer strings.
 */
export function scanAppBundle(
  files: readonly AppBundleFile[],
  extraSecrets?: readonly string[],
): SecretScanResult {
  const findings: SecretFinding[] = [];
  const runtimeSecrets = collectRuntimeSecrets(extraSecrets);

  for (const file of files) {
    const normPath = file.path.replaceAll("\\", "/").replace(/^\/+/, "");
    for (const pat of FORBIDDEN_FILE_PATTERNS) {
      if (pat.test(normPath)) {
        findings.push({
          path: normPath,
          rule: "forbidden_secret_file",
          snippet: normPath,
        });
      }
    }

    const content = file.content ?? "";
    for (const secret of runtimeSecrets) {
      if (content.includes(secret)) {
        findings.push({
          path: normPath,
          rule: "configured_runtime_secret",
          snippet: `${secret.slice(0, 4)}…[redacted]`,
        });
      }
    }

    for (const { rule, regex } of SECRET_REGEX_RULES) {
      const match = regex.exec(content);
      if (match) {
        findings.push({
          path: normPath,
          rule,
          snippet: `${match[0].slice(0, 8)}…[redacted]`,
        });
      }
    }

    const bearerRegex = /\bBearer\s+([^\s'"`;]{28,})/g;
    let bm: RegExpExecArray | null = bearerRegex.exec(content);
    while (bm !== null) {
      const token = bm[1] ?? "";
      if (shannonEntropy(token) >= 3.8) {
        findings.push({
          path: normPath,
          rule: "high_entropy_bearer_token",
          snippet: `Bearer ${token.slice(0, 6)}…[redacted]`,
        });
      }
      bm = bearerRegex.exec(content);
    }
  }

  return { ok: findings.length === 0, findings };
}

export function normalizeAppSlug(raw: string): string | null {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  if (!/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(cleaned)) return null;
  return cleaned;
}

export function schemaIdentifierForSlug(slug: string): string {
  const valid = normalizeAppSlug(slug);
  if (!valid) throw new Error(`invalid app slug: ${slug}`);
  return `app_${valid.replaceAll("-", "_")}`;
}

export const APP_ISOLATION_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
};

function guessContentType(path: string, explicit?: string): string {
  if (explicit?.trim()) return explicit.trim();
  const lower = path.toLowerCase();
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html; charset=utf-8";
  if (lower.endsWith(".js") || lower.endsWith(".mjs"))
    return "application/javascript; charset=utf-8";
  if (lower.endsWith(".css")) return "text/css; charset=utf-8";
  if (lower.endsWith(".json")) return "application/json; charset=utf-8";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  return "text/plain; charset=utf-8";
}

function sanitizeAssetPath(raw: string): string | null {
  const norm = raw.replaceAll("\\", "/").replace(/^\/+/, "").trim();
  if (!norm || norm.includes("..") || norm.startsWith(".")) return null;
  if (!/^[A-Za-z0-9._/-]{1,180}$/.test(norm)) return null;
  return norm;
}

/**
 * Provision restricted `agentos_app_runner` Postgres role (revoking ALL access on `public`)
 * and grant privileges strictly on `app_<slug>`.
 */
export async function provisionAppDatabaseSchema(db: Database, slug: string): Promise<string> {
  const schemaIdent = schemaIdentifierForSlug(slug);
  await db.execute(
    sql.raw(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agentos_app_runner') THEN
          CREATE ROLE agentos_app_runner NOLOGIN;
        END IF;
      END
      $$;
    `),
  );
  await db.execute(sql.raw("REVOKE ALL ON SCHEMA public FROM agentos_app_runner"));
  await db.execute(sql.raw("REVOKE ALL ON ALL TABLES IN SCHEMA public FROM agentos_app_runner"));
  await db.execute(sql.raw(`CREATE SCHEMA IF NOT EXISTS ${schemaIdent}`));
  await db.execute(
    sql.raw(`
      CREATE TABLE IF NOT EXISTS ${schemaIdent}.records (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        collection TEXT NOT NULL DEFAULT 'default',
        data JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `),
  );
  await db.execute(sql.raw(`GRANT USAGE ON SCHEMA ${schemaIdent} TO agentos_app_runner`));
  await db.execute(
    sql.raw(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${schemaIdent} TO agentos_app_runner`,
    ),
  );
  return schemaIdent;
}

export interface PublishedAppManifest {
  accountId: string;
  botId: string;
  slug: string;
  title: string;
  schema: string;
  publishedAt: string;
  files: Array<{ path: string; contentType: string; bytes: number }>;
}

export function buildPublishedAppUrl(slug: string): string {
  const domain = process.env.AGENTOS_DOMAIN?.trim();
  if (domain && domain !== "localhost" && !domain.startsWith("127.")) {
    return `https://${slug}.apps.${domain}/`;
  }
  const appPort = Number(process.env.APP_HOST_PORT ?? 8790);
  return `http://127.0.0.1:${appPort}/apps/${slug}/`;
}

export async function publishHostedApp(input: {
  db: Database;
  blob: BlobStore;
  accountId: string;
  botId: string;
  slug: string;
  title: string;
  files: readonly AppBundleFile[];
}): Promise<
  | {
      ok: true;
      slug: string;
      url: string;
      schema: string;
      filesPublished: number;
    }
  | {
      ok: false;
      error: string;
      findings?: SecretFinding[];
    }
> {
  const slug = normalizeAppSlug(input.slug);
  if (!slug) {
    return {
      ok: false,
      error: "Invalid slug; use lowercase letters, digits, and hyphens (2-40 chars).",
    };
  }
  if (!input.files.length || input.files.length > 50) {
    return { ok: false, error: "Provide between 1 and 50 files in the app bundle." };
  }

  const scan = scanAppBundle(input.files);
  if (!scan.ok) {
    return {
      ok: false,
      error: `Secret scanner blocked publication (${scan.findings.length} finding(s)). Remove secrets before publishing.`,
      findings: scan.findings,
    };
  }

  // Verify slug ownership if already published
  const existingManifestBytes = await input.blob
    .get(BUCKETS.publishedApps, `${slug}/.manifest.json`)
    .catch(() => null);
  if (existingManifestBytes) {
    try {
      const existing = JSON.parse(
        new TextDecoder().decode(existingManifestBytes),
      ) as Partial<PublishedAppManifest>;
      if (existing.accountId && existing.accountId !== input.accountId) {
        return { ok: false, error: `Slug "${slug}" is already owned by another account.` };
      }
    } catch {}
  }

  const schema = await provisionAppDatabaseSchema(input.db, slug);
  const manifestFiles: PublishedAppManifest["files"] = [];

  for (const file of input.files) {
    const assetPath = sanitizeAssetPath(file.path);
    if (!assetPath) {
      return { ok: false, error: `Invalid asset path: ${file.path}` };
    }
    const contentType = guessContentType(assetPath, file.contentType);
    const encoded = new TextEncoder().encode(file.content);
    if (encoded.byteLength > 2 * 1024 * 1024) {
      return { ok: false, error: `Asset ${assetPath} exceeds 2 MiB limit.` };
    }
    await input.blob.put(BUCKETS.publishedApps, `${slug}/${assetPath}`, file.content, contentType);
    manifestFiles.push({ path: assetPath, contentType, bytes: encoded.byteLength });
  }

  const manifest: PublishedAppManifest = {
    accountId: input.accountId,
    botId: input.botId,
    slug,
    title: input.title.trim().slice(0, 120) || slug,
    schema,
    publishedAt: new Date().toISOString(),
    files: manifestFiles,
  };
  await input.blob.put(
    BUCKETS.publishedApps,
    `${slug}/.manifest.json`,
    JSON.stringify(manifest, null, 2),
    "application/json; charset=utf-8",
  );

  return {
    ok: true,
    slug,
    url: buildPublishedAppUrl(slug),
    schema,
    filesPublished: manifestFiles.length,
  };
}

/**
 * Isolated Hono app server for published apps.
 * Runs on dedicated port `APP_HOST_PORT` (default 8790) or `*.apps.<domain>` subdomain —
 * NEVER mounted on the primary `gateway.ts` control origin (`8787`).
 */
export function createIsolatedAppHost(deps: { db: Database; blob: BlobStore }): Hono {
  const app = new Hono();

  app.use("*", async (c, next) => {
    await next();
    for (const [header, value] of Object.entries(APP_ISOLATION_HEADERS)) {
      c.header(header, value);
    }
  });

  app.get("/health", (c) => c.json({ ok: true, service: "agentos-isolated-app-host" }));

  const resolveSubdomainSlug = (hostHeader: string | undefined): string | null => {
    if (!hostHeader) return null;
    const host = hostHeader.split(":")[0]?.toLowerCase() ?? "";
    const idx = host.indexOf(".apps.");
    if (idx <= 0) return null;
    return normalizeAppSlug(host.slice(0, idx));
  };

  const handleRecordsGet = async (slug: string, collection: string) => {
    const schemaIdent = schemaIdentifierForSlug(slug);
    return deps.db.transaction(async (tx) => {
      await tx.execute(sql.raw("SET LOCAL ROLE agentos_app_runner"));
      await tx.execute(sql.raw(`SET LOCAL search_path = ${schemaIdent}`));
      await tx.execute(sql.raw("SET LOCAL statement_timeout = '3000ms'"));
      const res = await tx.execute(
        sql`SELECT id, collection, data, created_at AS "createdAt" FROM records WHERE collection = ${collection} ORDER BY created_at DESC LIMIT 200`,
      );
      return Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? []);
    });
  };

  const handleRecordsPost = async (
    slug: string,
    collection: string,
    data: Record<string, unknown>,
  ) => {
    const schemaIdent = schemaIdentifierForSlug(slug);
    const jsonText = JSON.stringify(data);
    return deps.db.transaction(async (tx) => {
      await tx.execute(sql.raw("SET LOCAL ROLE agentos_app_runner"));
      await tx.execute(sql.raw(`SET LOCAL search_path = ${schemaIdent}`));
      await tx.execute(sql.raw("SET LOCAL statement_timeout = '3000ms'"));
      const res = await tx.execute(
        sql`INSERT INTO records (collection, data) VALUES (${collection}, ${jsonText}::jsonb) RETURNING id, collection, data, created_at AS "createdAt"`,
      );
      const rows = Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? []);
      return rows[0] ?? null;
    });
  };

  const serveAsset = async (slug: string, assetRelPath: string) => {
    const safePath = sanitizeAssetPath(assetRelPath || "index.html");
    if (!safePath) return null;
    const manifestRaw = await deps.blob
      .get(BUCKETS.publishedApps, `${slug}/.manifest.json`)
      .catch(() => null);
    if (!manifestRaw) return null;
    const manifest = JSON.parse(new TextDecoder().decode(manifestRaw)) as PublishedAppManifest;
    const entry = manifest.files.find((f) => f.path === safePath);
    if (!entry) return null;
    const bytes = await deps.blob.get(BUCKETS.publishedApps, `${slug}/${safePath}`);
    if (!bytes) return null;
    return { bytes, contentType: entry.contentType };
  };

  app.get("/apps/:slug/api/records", async (c) => {
    const slug = normalizeAppSlug(c.req.param("slug"));
    if (!slug) return c.json({ error: "invalid app slug" }, 400);
    const collection = (c.req.query("collection") ?? "default").slice(0, 64);
    const rows = await handleRecordsGet(slug, collection);
    return c.json({ items: rows });
  });

  app.post("/apps/:slug/api/records", async (c) => {
    const slug = normalizeAppSlug(c.req.param("slug"));
    if (!slug) return c.json({ error: "invalid app slug" }, 400);
    const body = (await c.req.json().catch(() => null)) as {
      collection?: unknown;
      data?: unknown;
    } | null;
    if (!body || typeof body.data !== "object" || body.data === null || Array.isArray(body.data)) {
      return c.json({ error: "data object is required" }, 400);
    }
    const collection =
      typeof body.collection === "string" && body.collection.trim()
        ? body.collection.trim().slice(0, 64)
        : "default";
    const created = await handleRecordsPost(slug, collection, body.data as Record<string, unknown>);
    return c.json({ item: created }, 201);
  });

  app.get("/apps/:slug", (c) => c.redirect(`/apps/${c.req.param("slug")}/`, 302));

  app.get("/apps/:slug/*", async (c) => {
    const slug = normalizeAppSlug(c.req.param("slug"));
    if (!slug) return c.text("Invalid app slug", 400);
    const prefix = `/apps/${c.req.param("slug")}/`;
    const reqPath = new URL(c.req.url).pathname;
    const rel = reqPath.startsWith(prefix) ? reqPath.slice(prefix.length) : "";
    const found = await serveAsset(slug, rel || "index.html");
    if (!found) return c.text("Not found", 404);
    c.header("Content-Type", found.contentType);
    return c.body(new Uint8Array(found.bytes));
  });

  // Subdomain routing (`<slug>.apps.<domain>`)
  app.get("/api/records", async (c) => {
    const slug = resolveSubdomainSlug(c.req.header("Host"));
    if (!slug) return c.json({ error: "unknown app host" }, 404);
    const collection = (c.req.query("collection") ?? "default").slice(0, 64);
    const rows = await handleRecordsGet(slug, collection);
    return c.json({ items: rows });
  });

  app.post("/api/records", async (c) => {
    const slug = resolveSubdomainSlug(c.req.header("Host"));
    if (!slug) return c.json({ error: "unknown app host" }, 404);
    const body = (await c.req.json().catch(() => null)) as {
      collection?: unknown;
      data?: unknown;
    } | null;
    if (!body || typeof body.data !== "object" || body.data === null || Array.isArray(body.data)) {
      return c.json({ error: "data object is required" }, 400);
    }
    const collection =
      typeof body.collection === "string" && body.collection.trim()
        ? body.collection.trim().slice(0, 64)
        : "default";
    const created = await handleRecordsPost(slug, collection, body.data as Record<string, unknown>);
    return c.json({ item: created }, 201);
  });

  app.get("/*", async (c) => {
    const slug = resolveSubdomainSlug(c.req.header("Host"));
    if (!slug) return c.text("Not found", 404);
    const rel = new URL(c.req.url).pathname.replace(/^\/+/, "");
    const found = await serveAsset(slug, rel || "index.html");
    if (!found) return c.text("Not found", 404);
    c.header("Content-Type", found.contentType);
    return c.body(new Uint8Array(found.bytes));
  });

  return app;
}
