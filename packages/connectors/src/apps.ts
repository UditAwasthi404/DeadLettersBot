/**
 * Catalog connectors: Google Workspace extras reached through OAuth, and services
 * the user links by pasting a personal API token. Every host is fixed here, so
 * neither the model nor the stored credential can point a request elsewhere.
 */

type Args = Record<string, unknown>;
// biome-ignore lint/suspicious/noExplicitAny: third-party JSON is projected field by field
type Json = any;
type Creds = Record<string, string>;

const RESPONSE_CHARS = 12_000;
const TIMEOUT_MS = 20_000;

export type ConnectorField = {
  key: string;
  label: string;
  placeholder?: string;
  secret?: boolean;
};

export type AppConnectorInfo = {
  id: string;
  label: string;
  auth: "oauth" | "token";
  /** Words in a request that point at this service. */
  aliases: string[];
  fields: ConnectorField[];
  actions: Array<{ name: string; params: string }>;
};

type RequestOptions = {
  method?: string;
  query?: Record<string, unknown>;
  body?: unknown;
  headers?: Record<string, string>;
  text?: boolean;
};

type Ctx = {
  args: Args;
  creds: Creds;
  http: (path: string, options?: RequestOptions) => Promise<Json>;
};

type Action = { params: string; run: (ctx: Ctx) => Promise<unknown> };

type App = {
  label: string;
  aliases?: string[];
  base: string | ((creds: Creds) => string);
  headers?: (creds: Creds) => Record<string, string>;
  /** Omitted for OAuth services. */
  token?: {
    fields?: ConnectorField[];
    normalize?: (creds: Creds) => Creds;
    verify: (ctx: Ctx) => Promise<unknown>;
  };
  /** Some APIs report failure inside a 200 response. */
  check?: (payload: Json) => void;
  actions: Record<string, Action>;
};

/* ---------- argument helpers ---------- */

function str(args: Args, key: string, max = 500): string {
  const value = args[key];
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" && typeof value !== "number")
    throw new Error(`${key} must be text`);
  return String(value).trim().slice(0, max);
}

function need(args: Args, key: string, max = 500): string {
  const value = str(args, key, max);
  if (!value) throw new Error(`${key} is required`);
  return value;
}

function body(args: Args, key = "body", max = 20_000): string {
  const value = args[key] ?? args.text ?? args.content ?? args.message;
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new Error(`${key} is required`);
  return text.slice(0, max);
}

/** One URL path segment. Dot segments would climb out of the intended resource. */
function seg(value: string, key: string): string {
  if (!value) throw new Error(`${key} is required`);
  if (/^\.+$/.test(value) || /\p{Cc}/u.test(value)) throw new Error(`${key} is invalid`);
  return encodeURIComponent(value);
}

function id(args: Args, key: string): string {
  return seg(need(args, key, 300), key);
}

function num(args: Args, key: string): string {
  const value = need(args, key, 20).replace(/^#/, "");
  if (!/^\d+$/.test(value)) throw new Error(`${key} must be a number`);
  return value;
}

function limit(args: Args, fallback = 20, max = 50): number {
  const value = Number(args.limit ?? args.maxResults ?? fallback);
  return Number.isFinite(value) ? Math.max(1, Math.min(max, Math.floor(value))) : fallback;
}

function obj(args: Args, key: string): Args {
  let value = args[key];
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      value = undefined;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`${key} must be an object`);
  return value as Args;
}

function opt(key: string, value: unknown): Args {
  return value === "" || value === undefined || value === null ? {} : { [key]: value };
}

function list(value: unknown): Json[] {
  return Array.isArray(value) ? value : [];
}

function clip(value: unknown, max = 600): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function pick(source: Json, ...keys: string[]): Args {
  const out: Args = {};
  for (const key of keys) {
    const value = source?.[key];
    if (value !== undefined && value !== null && value !== "")
      out[key] = typeof value === "string" ? clip(value) : value;
  }
  return out;
}

function act(params: string, run: Action["run"]): Action {
  return { params, run };
}

function basic(user: string, secret: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(`${user}:${secret}`))
    binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function stripHtml(html: unknown): string {
  return String(html ?? "")
    .replace(/<\/(p|h\d|li|tr|div)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* ---------- Google ---------- */

const DRIVE = "https://www.googleapis.com/drive/v3/files";

function googleId(args: Args, key: string): string {
  const value = need(args, key, 500);
  const fromUrl = /\/d\/([\w-]+)/.exec(value)?.[1];
  return seg(fromUrl ?? value, key);
}

function driveList(kind: string): Action {
  return act("query?, limit?", async ({ args, http }) => {
    const query = str(args, "query", 200).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const q = `mimeType='application/vnd.google-apps.${kind}' and trashed=false${query ? ` and name contains '${query}'` : ""}`;
    const data = await http(DRIVE, {
      query: {
        q,
        pageSize: limit(args),
        orderBy: "modifiedTime desc",
        fields: "files(id,name,modifiedTime,webViewLink)",
      },
    });
    return list(data.files);
  });
}

function docText(content: unknown): string {
  return list(content)
    .map((node) => {
      if (node.paragraph)
        return list(node.paragraph.elements)
          .map((part) => part.textRun?.content ?? "")
          .join("");
      if (node.table)
        return `${list(node.table.tableRows)
          .map((row) =>
            list(row.tableCells)
              .map((cell) => docText(cell.content).trim())
              .join(" | "),
          )
          .join("\n")}\n`;
      return "";
    })
    .join("");
}

function sheetValues(args: Args): unknown[][] {
  let values = args.values;
  if (typeof values === "string") {
    try {
      values = JSON.parse(values);
    } catch {
      values = undefined;
    }
  }
  if (!Array.isArray(values) || !values.length) throw new Error("values must be a list of rows");
  const rows = Array.isArray(values[0]) ? values : [values];
  if (!rows.every(Array.isArray)) throw new Error("values must be a list of rows");
  return rows.slice(0, 1000) as unknown[][];
}

function slideText(elements: unknown): string[] {
  return list(elements).flatMap((element) => {
    if (element.elementGroup) return slideText(element.elementGroup.children);
    if (element.table)
      return list(element.table.tableRows).map((row) =>
        list(row.tableCells)
          .map((cell) => slideText([{ shape: { text: cell.text } }]).join(" "))
          .join(" | "),
      );
    const text = list(element.shape?.text?.textElements)
      .map((part) => part.textRun?.content ?? "")
      .join("")
      .trim();
    return text ? [text] : [];
  });
}

const PERSON_FIELDS = "names,emailAddresses,phoneNumbers,organizations";

function person(p: Json): Args {
  return {
    contactId: p.resourceName,
    name: p.names?.[0]?.displayName,
    emails: list(p.emailAddresses).map((e) => e.value),
    phones: list(p.phoneNumbers).map((e) => e.value),
    organization: p.organizations?.[0]?.name,
  };
}

function taskPath(args: Args): string {
  return `/lists/${seg(str(args, "listId") || "@default", "listId")}/tasks`;
}

/* ---------- other providers' helpers ---------- */

function repo(args: Args): string {
  const match = /^(?:https?:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(
    need(args, "repo"),
  );
  if (!match?.[1] || !match[2]) throw new Error('repo must look like "owner/name"');
  return `/repos/${seg(match[1], "repo")}/${seg(match[2], "repo")}`;
}

function filePath(args: Args): string {
  return need(args, "path", 1000)
    .split("/")
    .filter(Boolean)
    .map((part) => seg(part, "path"))
    .join("/");
}

function state(args: Args, allowed: string[], fallback: string): string {
  const value = str(args, "state").toLowerCase();
  return allowed.includes(value) ? value : fallback;
}

function ghIssue(i: Json): Args {
  return {
    ...pick(i, "number", "title", "state", "updated_at", "html_url"),
    author: i.user?.login,
    labels: list(i.labels).map((l) => l.name),
    ...(i.pull_request ? { pullRequest: true } : {}),
  };
}

function glProject(args: Args): string {
  return `/projects/${id(args, "project")}`;
}

function glIssue(i: Json): Args {
  return {
    ...pick(i, "iid", "title", "state", "updated_at", "web_url"),
    author: i.author?.username,
  };
}

function notionId(args: Args, key: string): string {
  const value = need(args, key, 500);
  const match = /([0-9a-f]{32}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(?:[?#/]|$)/i.exec(
    value,
  );
  return seg(match?.[1] ?? value, key);
}

const richText = (value: unknown) =>
  list(value)
    .map((part) => part.plain_text ?? part.text?.content ?? "")
    .join("");

const toRich = (text: string) =>
  (text.match(/[\s\S]{1,2000}/g) ?? []).slice(0, 50).map((content) => ({
    type: "text",
    text: { content },
  }));

const paragraphs = (text: string) =>
  text
    .split(/\n+/)
    .filter((line) => line.trim())
    .slice(0, 100)
    .map((line) => ({
      object: "block",
      type: "paragraph",
      paragraph: { rich_text: toRich(line) },
    }));

function notionTitle(item: Json): string {
  if (Array.isArray(item.title)) return richText(item.title);
  const prop = Object.values<Json>(item.properties ?? {}).find((p) => p?.type === "title");
  return richText(prop?.title) || "Untitled";
}

function notionProps(item: Json): Args {
  const out: Args = {};
  for (const [name, p] of Object.entries<Json>(item.properties ?? {})) {
    const v = p?.[p?.type];
    if (v === null || v === undefined) continue;
    const simple =
      p.type === "title" || p.type === "rich_text"
        ? richText(v)
        : p.type === "select" || p.type === "status"
          ? v.name
          : p.type === "multi_select" || p.type === "people"
            ? list(v).map((x) => x.name)
            : p.type === "date"
              ? v.start
              : p.type === "relation"
                ? list(v).map((x) => x.id)
                : typeof v === "object"
                  ? undefined
                  : v;
    if (simple !== undefined && simple !== "" && !(Array.isArray(simple) && !simple.length))
      out[name] = simple;
  }
  return out;
}

function notionBlock(block: Json): string {
  const data = block[block.type] ?? {};
  const text = richText(data.rich_text) || data.title || "";
  if (!text) return "";
  if (block.type === "to_do") return `[${data.checked ? "x" : " "}] ${text}`;
  if (block.type === "bulleted_list_item" || block.type === "numbered_list_item")
    return `- ${text}`;
  if (String(block.type).startsWith("heading")) return `# ${text}`;
  return text;
}

/** Accepts a data source id, or a database id or URL and uses its first data source. */
async function notionSource(ctx: Ctx, key: string): Promise<Json> {
  const source = notionId(ctx.args, key);
  try {
    return await ctx.http(`/data_sources/${source}`);
  } catch (err) {
    if (!(err instanceof ProviderError) || (err.status !== 404 && err.status !== 400)) throw err;
    const db = await ctx.http(`/databases/${source}`);
    return ctx.http(`/data_sources/${seg(String(db.data_sources?.[0]?.id ?? ""), key)}`);
  }
}

const gql = (ctx: Ctx, query: string, variables: Args = {}) =>
  ctx.http("", { method: "POST", body: { query, variables } }).then((r) => r.data ?? {});

const LINEAR_ISSUE =
  "id identifier title url priorityLabel updatedAt state { name } assignee { name }";
const linearIssue = (i: Json): Args => ({
  ...pick(i, "identifier", "title", "url", "priorityLabel", "updatedAt"),
  state: i?.state?.name,
  assignee: i?.assignee?.name,
});

const ATLASSIAN_FIELDS: ConnectorField[] = [
  { key: "site", label: "Atlassian site", placeholder: "yourteam.atlassian.net" },
  { key: "email", label: "Account email", placeholder: "you@example.com" },
  { key: "token", label: "API token", secret: true },
];

function atlassian(creds: Creds): Creds {
  const site = (creds.site ?? "")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
  const host = site.includes(".") ? site : `${site}.atlassian.net`;
  if (!/^[a-z0-9][a-z0-9-]*\.atlassian\.net$/.test(host))
    throw new Error("Enter your Atlassian Cloud site, like yourteam.atlassian.net");
  if (!/^[^\s:@]+@[^\s:@]+$/.test(creds.email ?? "")) throw new Error("Enter a valid email");
  return { ...creds, site: host };
}

const atlassianAuth = (c: Creds) => ({ Authorization: basic(c.email ?? "", c.token ?? "") });

const adf = (text: string) => ({
  type: "doc",
  version: 1,
  content: text
    .split(/\n+/)
    .filter(Boolean)
    .map((line) => ({ type: "paragraph", content: [{ type: "text", text: line }] })),
});

function adfText(node: Json): string {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  const inner = list(node.content).map(adfText).join("");
  return ["paragraph", "heading", "listItem"].includes(node.type) ? `${inner}\n` : inner;
}

const jiraIssue = (i: Json, c: Creds): Args => ({
  key: i.key,
  summary: i.fields?.summary,
  status: i.fields?.status?.name,
  type: i.fields?.issuetype?.name,
  assignee: i.fields?.assignee?.displayName,
  updated: i.fields?.updated,
  url: `https://${c.site}/browse/${i.key}`,
});

const htmlBody = (text: string) => ({
  representation: "storage",
  value: text
    .split(/\n+/)
    .filter(Boolean)
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join(""),
});

function figmaKey(args: Args): string {
  const value = need(args, "fileKey", 500);
  return seg(
    /figma\.com\/(?:file|design|proto|board|slides)\/(\w+)/.exec(value)?.[1] ?? value,
    "fileKey",
  );
}

const CRM_TYPES: Record<string, string> = {
  contacts: "firstname,lastname,email,phone,company",
  companies: "name,domain,industry,city",
  deals: "dealname,amount,dealstage,closedate",
  tickets: "subject,content,hs_pipeline_stage",
};

function crm(args: Args): { path: string; props: string } {
  const raw = (str(args, "objectType") || "contacts").toLowerCase();
  const type = raw === "company" ? "companies" : raw.endsWith("s") ? raw : `${raw}s`;
  const props = Object.hasOwn(CRM_TYPES, type) ? CRM_TYPES[type] : undefined;
  if (!props) throw new Error("objectType must be contacts, companies, deals, or tickets");
  return { path: `/crm/objects/2026-09/${type}`, props };
}

const crmRow = (r: Json): Args => ({
  id: r.id,
  ...pick(r.properties, ...Object.keys(r.properties ?? {})),
});

const tokenField = (label = "API token", placeholder?: string): ConnectorField[] => [
  { key: "token", label, secret: true, ...(placeholder ? { placeholder } : {}) },
];

/* ---------- the catalog ---------- */

const APPS: Record<string, App> = {
  "google-docs": {
    label: "Google Docs",
    aliases: ["google doc", "gdoc"],
    base: "https://docs.googleapis.com/v1/documents",
    actions: {
      ListFiles: driveList("document"),
      ReadDocument: act("documentId", async ({ args, http }) => {
        const d = await http(`/${googleId(args, "documentId")}`);
        return { documentId: d.documentId, title: d.title, text: docText(d.body?.content) };
      }),
      CreateDocument: act("title, content?", async ({ args, http }) => {
        const d = await http("", { method: "POST", body: { title: need(args, "title") } });
        const content = str(args, "content", 50_000);
        if (content)
          await http(`/${seg(d.documentId, "documentId")}:batchUpdate`, {
            method: "POST",
            body: { requests: [{ insertText: { endOfSegmentLocation: {}, text: content } }] },
          });
        return {
          documentId: d.documentId,
          title: d.title,
          url: `https://docs.google.com/document/d/${d.documentId}/edit`,
        };
      }),
      WriteDocument: act("documentId, content (appended to the end)", async ({ args, http }) => {
        await http(`/${googleId(args, "documentId")}:batchUpdate`, {
          method: "POST",
          body: {
            requests: [
              {
                insertText: {
                  endOfSegmentLocation: {},
                  text: `\n${body(args, "content", 50_000)}`,
                },
              },
            ],
          },
        });
        return { ok: true };
      }),
    },
  },
  "google-sheets": {
    label: "Google Sheets",
    aliases: ["google sheet"],
    base: "https://sheets.googleapis.com/v4/spreadsheets",
    actions: {
      ListFiles: driveList("spreadsheet"),
      GetSpreadsheet: act("spreadsheetId", async ({ args, http }) => {
        const d = await http(`/${googleId(args, "spreadsheetId")}`, {
          query: { fields: "spreadsheetId,spreadsheetUrl,properties.title,sheets.properties" },
        });
        return {
          spreadsheetId: d.spreadsheetId,
          title: d.properties?.title,
          url: d.spreadsheetUrl,
          sheets: list(d.sheets).map((s) => ({
            title: s.properties?.title,
            rows: s.properties?.gridProperties?.rowCount,
            columns: s.properties?.gridProperties?.columnCount,
          })),
        };
      }),
      ReadRange: act("spreadsheetId, range (e.g. Sheet1!A1:D20)", async ({ args, http }) =>
        http(`/${googleId(args, "spreadsheetId")}/values/${seg(need(args, "range"), "range")}`),
      ),
      CreateSpreadsheet: act("title", async ({ args, http }) => {
        const d = await http("", {
          method: "POST",
          body: { properties: { title: need(args, "title") } },
        });
        return pick(d, "spreadsheetId", "spreadsheetUrl");
      }),
      WriteRange: act("spreadsheetId, range, values (rows)", async ({ args, http }) =>
        http(`/${googleId(args, "spreadsheetId")}/values/${seg(need(args, "range"), "range")}`, {
          method: "PUT",
          query: { valueInputOption: "USER_ENTERED" },
          body: { values: sheetValues(args) },
        }),
      ),
      CreateRows: act("spreadsheetId, range, values (rows to append)", async ({ args, http }) => {
        const d = await http(
          `/${googleId(args, "spreadsheetId")}/values/${seg(need(args, "range"), "range")}:append`,
          {
            method: "POST",
            query: { valueInputOption: "USER_ENTERED", insertDataOption: "INSERT_ROWS" },
            body: { values: sheetValues(args) },
          },
        );
        return d.updates ?? { ok: true };
      }),
    },
  },
  "google-slides": {
    label: "Google Slides",
    base: "https://slides.googleapis.com/v1/presentations",
    actions: {
      ListFiles: driveList("presentation"),
      ReadPresentation: act("presentationId", async ({ args, http }) => {
        const d = await http(`/${googleId(args, "presentationId")}`);
        return {
          presentationId: d.presentationId,
          title: d.title,
          slides: list(d.slides).map((s, i) => ({
            slide: i + 1,
            text: slideText(s.pageElements).join("\n"),
          })),
        };
      }),
      CreatePresentation: act("title", async ({ args, http }) => {
        const d = await http("", { method: "POST", body: { title: need(args, "title") } });
        return {
          presentationId: d.presentationId,
          url: `https://docs.google.com/presentation/d/${d.presentationId}/edit`,
        };
      }),
      CreateSlide: act("presentationId, title, body?", async ({ args, http }) => {
        const title = need(args, "title");
        const text = str(args, "body", 5000);
        const key = crypto.randomUUID().replaceAll("-", "");
        const requests: Args[] = [
          {
            createSlide: {
              slideLayoutReference: { predefinedLayout: "TITLE_AND_BODY" },
              placeholderIdMappings: [
                { layoutPlaceholder: { type: "TITLE", index: 0 }, objectId: `t${key}` },
                { layoutPlaceholder: { type: "BODY", index: 0 }, objectId: `b${key}` },
              ],
            },
          },
          { insertText: { objectId: `t${key}`, text: title } },
        ];
        if (text) requests.push({ insertText: { objectId: `b${key}`, text } });
        await http(`/${googleId(args, "presentationId")}:batchUpdate`, {
          method: "POST",
          body: { requests },
        });
        return { ok: true };
      }),
    },
  },
  "google-tasks": {
    label: "Google Tasks",
    base: "https://tasks.googleapis.com/tasks/v1",
    actions: {
      ListProjects: act("", async ({ http }) =>
        list((await http("/users/@me/lists")).items).map((l) => pick(l, "id", "title")),
      ),
      ListTasks: act("listId?, limit?", async ({ args, http }) =>
        list(
          (await http(taskPath(args), { query: { maxResults: limit(args, 30, 100) } })).items,
        ).map((t) => pick(t, "id", "title", "notes", "due", "status")),
      ),
      CreateTask: act("title, notes?, due? (RFC 3339), listId?", async ({ args, http }) =>
        pick(
          await http(taskPath(args), {
            method: "POST",
            body: {
              title: need(args, "title"),
              ...opt("notes", str(args, "notes", 8000)),
              ...opt("due", str(args, "due")),
            },
          }),
          "id",
          "title",
          "due",
        ),
      ),
      UpdateTask: act("taskId, title?, notes?, due?, completed?, listId?", async ({ args, http }) =>
        pick(
          await http(`${taskPath(args)}/${id(args, "taskId")}`, {
            method: "PATCH",
            body: {
              ...opt("title", str(args, "title")),
              ...opt("notes", str(args, "notes", 8000)),
              ...opt("due", str(args, "due")),
              ...(args.completed === true ? { status: "completed" } : {}),
            },
          }),
          "id",
          "title",
          "status",
        ),
      ),
    },
  },
  "google-contacts": {
    label: "Google Contacts",
    base: "https://people.googleapis.com/v1",
    actions: {
      ListContacts: act("query?, limit?", async ({ args, http }) => {
        const query = str(args, "query", 200);
        if (query) {
          // Google asks for an empty warm-up search before the real one.
          await http("/people:searchContacts", { query: { query: "", readMask: PERSON_FIELDS } });
          const d = await http("/people:searchContacts", {
            query: { query, readMask: PERSON_FIELDS, pageSize: limit(args, 10, 30) },
          });
          return list(d.results).map((r) => person(r.person ?? {}));
        }
        const d = await http("/people/me/connections", {
          query: { personFields: PERSON_FIELDS, pageSize: limit(args, 30, 100) },
        });
        return list(d.connections).map(person);
      }),
      CreateContact: act("name, email?, phone?", async ({ args, http }) => {
        const email = str(args, "email");
        const phone = str(args, "phone");
        return person(
          await http("/people:createContact", {
            method: "POST",
            body: {
              names: [{ givenName: need(args, "name") }],
              ...(email ? { emailAddresses: [{ value: email }] } : {}),
              ...(phone ? { phoneNumbers: [{ value: phone }] } : {}),
            },
          }),
        );
      }),
    },
  },
  youtube: {
    label: "YouTube",
    base: "https://www.googleapis.com/youtube/v3",
    actions: {
      QueryVideos: act("query, limit?", async ({ args, http }) =>
        list(
          (
            await http("/search", {
              query: {
                part: "snippet",
                type: "video",
                q: need(args, "query"),
                maxResults: limit(args, 10, 25),
              },
            })
          ).items,
        ).map((v) => ({
          ...pick(v.snippet, "title", "channelTitle", "publishedAt"),
          url: `https://www.youtube.com/watch?v=${v.id?.videoId}`,
        })),
      ),
      ListSubscriptions: act("limit?", async ({ args, http }) =>
        list(
          (
            await http("/subscriptions", {
              query: { part: "snippet", mine: "true", maxResults: limit(args, 25) },
            })
          ).items,
        ).map((s) => ({ title: s.snippet?.title, channelId: s.snippet?.resourceId?.channelId })),
      ),
      ListPlaylists: act("limit?", async ({ args, http }) =>
        list(
          (
            await http("/playlists", {
              query: { part: "snippet,contentDetails", mine: "true", maxResults: limit(args) },
            })
          ).items,
        ).map((p) => ({
          playlistId: p.id,
          title: p.snippet?.title,
          videos: p.contentDetails?.itemCount,
        })),
      ),
      ListVideos: act("playlistId, limit?", async ({ args, http }) =>
        list(
          (
            await http("/playlistItems", {
              query: {
                part: "snippet",
                playlistId: need(args, "playlistId"),
                maxResults: limit(args),
              },
            })
          ).items,
        ).map((v) => ({
          title: v.snippet?.title,
          url: `https://www.youtube.com/watch?v=${v.snippet?.resourceId?.videoId}`,
        })),
      ),
    },
  },

  github: {
    label: "GitHub",
    base: "https://api.github.com",
    headers: (c) => ({
      Authorization: `Bearer ${c.token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    }),
    token: {
      fields: tokenField("Personal access token", "github_pat_…"),
      verify: async ({ http }) => (await http("/user")).login,
    },
    actions: {
      ListRepos: act("query?, limit?", async ({ args, http }) => {
        const query = str(args, "query");
        const rows = query
          ? (await http("/search/repositories", { query: { q: query, per_page: limit(args) } }))
              .items
          : await http("/user/repos", { query: { sort: "updated", per_page: limit(args) } });
        return list(rows).map((r) =>
          pick(r, "full_name", "description", "private", "language", "updated_at", "html_url"),
        );
      }),
      ListIssues: act(
        "repo (owner/name), state? (open|closed|all), limit?",
        async ({ args, http }) =>
          list(
            await http(`${repo(args)}/issues`, {
              query: {
                state: state(args, ["open", "closed", "all"], "open"),
                per_page: limit(args),
              },
            }),
          ).map(ghIssue),
      ),
      ListPullRequests: act("repo, state? (open|closed|all), limit?", async ({ args, http }) =>
        list(
          await http(`${repo(args)}/pulls`, {
            query: { state: state(args, ["open", "closed", "all"], "open"), per_page: limit(args) },
          }),
        ).map(ghIssue),
      ),
      GetIssue: act("repo, number", async ({ args, http }) => {
        const path = `${repo(args)}/issues/${num(args, "number")}`;
        const issue = await http(path);
        const comments = issue.comments
          ? list(await http(`${path}/comments`, { query: { per_page: 20 } }))
          : [];
        return {
          ...ghIssue(issue),
          body: clip(issue.body, 5000),
          comments: comments.map((c) => ({ author: c.user?.login, body: clip(c.body, 800) })),
        };
      }),
      ReadFile: act("repo, path, ref?", async ({ args, http }) =>
        http(`${repo(args)}/contents/${filePath(args)}`, {
          query: { ref: str(args, "ref") || undefined },
          headers: { Accept: "application/vnd.github.raw+json" },
          text: true,
        }),
      ),
      CreateIssue: act("repo, title, body?", async ({ args, http }) =>
        ghIssue(
          await http(`${repo(args)}/issues`, {
            method: "POST",
            body: { title: need(args, "title"), ...opt("body", str(args, "body", 20_000)) },
          }),
        ),
      ),
      CreateComment: act("repo, number, body", async ({ args, http }) =>
        pick(
          await http(`${repo(args)}/issues/${num(args, "number")}/comments`, {
            method: "POST",
            body: { body: body(args) },
          }),
          "id",
          "html_url",
        ),
      ),
    },
  },
  gitlab: {
    label: "GitLab",
    base: "https://gitlab.com/api/v4",
    token: {
      fields: tokenField("Personal access token", "glpat-…"),
      verify: async ({ http }) => (await http("/user")).username,
    },
    actions: {
      ListProjects: act("query?, limit?", async ({ args, http }) =>
        list(
          await http("/projects", {
            query: {
              membership: "true",
              simple: "true",
              order_by: "last_activity_at",
              search: str(args, "query") || undefined,
              per_page: limit(args),
            },
          }),
        ).map((p) => pick(p, "id", "path_with_namespace", "description", "web_url")),
      ),
      ListIssues: act(
        "project (id or group/name), state? (opened|closed|all), limit?",
        async ({ args, http }) =>
          list(
            await http(`${glProject(args)}/issues`, {
              query: {
                state: state(args, ["opened", "closed", "all"], "opened"),
                per_page: limit(args),
              },
            }),
          ).map(glIssue),
      ),
      ListPullRequests: act(
        "project, state? (opened|closed|merged|all), limit?",
        async ({ args, http }) =>
          list(
            await http(`${glProject(args)}/merge_requests`, {
              query: {
                state: state(args, ["opened", "closed", "merged", "all"], "opened"),
                per_page: limit(args),
              },
            }),
          ).map(glIssue),
      ),
      CreateIssue: act("project, title, body?", async ({ args, http }) =>
        glIssue(
          await http(`${glProject(args)}/issues`, {
            method: "POST",
            body: { title: need(args, "title"), ...opt("description", str(args, "body", 20_000)) },
          }),
        ),
      ),
      CreateComment: act("project, number, body", async ({ args, http }) =>
        pick(
          await http(`${glProject(args)}/issues/${num(args, "number")}/notes`, {
            method: "POST",
            body: { body: body(args) },
          }),
          "id",
          "created_at",
        ),
      ),
    },
  },
  slack: {
    label: "Slack",
    base: "https://slack.com/api",
    check: (p) => {
      if (p?.ok === false)
        throw new Error(
          `Slack request failed: ${p.error ?? "unknown error"}${p.needed ? ` (needs scope ${p.needed})` : ""}`,
        );
    },
    token: {
      fields: tokenField("Bot or user token", "xoxb-…"),
      verify: async ({ http }) => {
        const d = await http("/auth.test", { method: "POST" });
        return [d.user, d.team].filter(Boolean).join(" @ ");
      },
    },
    actions: {
      ListChannels: act("limit?", async ({ args, http }) =>
        list(
          (
            await http("/conversations.list", {
              query: { exclude_archived: "true", limit: limit(args, 50, 200) },
            })
          ).channels,
        ).map((c) => ({ ...pick(c, "id", "name", "is_member"), topic: clip(c.topic?.value, 120) })),
      ),
      ReadChannel: act("channelId, limit?", async ({ args, http }) =>
        list(
          (
            await http("/conversations.history", {
              query: { channel: need(args, "channelId"), limit: limit(args) },
            })
          ).messages,
        ).map((m) => pick(m, "ts", "user", "username", "text", "reply_count")),
      ),
      PostMessage: act("channelId, body, threadTs?", async ({ args, http }) =>
        pick(
          await http("/chat.postMessage", {
            method: "POST",
            headers: { "Content-Type": "application/json; charset=utf-8" },
            body: {
              channel: need(args, "channelId"),
              text: body(args),
              ...opt("thread_ts", str(args, "threadTs")),
            },
          }),
          "ok",
          "channel",
          "ts",
        ),
      ),
    },
  },
  discord: {
    label: "Discord",
    base: "https://discord.com/api/v10",
    headers: (c) => ({
      Authorization: `Bot ${c.token}`,
      "User-Agent": "DiscordBot (https://github.com/UditAwasthi404/DeadLettersBot, 1.0)",
    }),
    token: {
      fields: tokenField("Bot token"),
      normalize: (c) => ({ token: (c.token ?? "").replace(/^Bot\s+/i, "") }),
      verify: async ({ http }) => (await http("/users/@me")).username,
    },
    actions: {
      ListServers: act("", async ({ http }) =>
        list(await http("/users/@me/guilds")).map((g) => pick(g, "id", "name")),
      ),
      ListChannels: act("serverId", async ({ args, http }) =>
        list(await http(`/guilds/${num(args, "serverId")}/channels`))
          .filter((c) => c.type === 0 || c.type === 5)
          .map((c) => pick(c, "id", "name", "topic")),
      ),
      ReadChannel: act("channelId, limit?", async ({ args, http }) =>
        list(
          await http(`/channels/${num(args, "channelId")}/messages`, {
            query: { limit: limit(args) },
          }),
        ).map((m) => ({ ...pick(m, "id", "content", "timestamp"), author: m.author?.username })),
      ),
      PostMessage: act("channelId, body", async ({ args, http }) =>
        pick(
          await http(`/channels/${num(args, "channelId")}/messages`, {
            method: "POST",
            body: { content: body(args, "body", 2000), allowed_mentions: { parse: ["users"] } },
          }),
          "id",
          "timestamp",
        ),
      ),
    },
  },
  telegram: {
    label: "Telegram",
    base: (c) => `https://api.telegram.org/bot${c.token}`,
    headers: () => ({}),
    token: {
      fields: tokenField("Bot token", "123456:ABC…"),
      normalize: (c) => {
        if (!/^\d+:[\w-]+$/.test(c.token ?? ""))
          throw new Error("That doesn't look like a Telegram bot token");
        return c;
      },
      verify: async ({ http }) => `@${(await http("/getMe")).result?.username}`,
    },
    actions: {
      ListMessages: act("limit?", async ({ args, http }) =>
        list((await http("/getUpdates", { query: { limit: limit(args) } })).result).map((u) => {
          const m = u.message ?? u.channel_post ?? u.edited_message ?? {};
          return {
            chatId: m.chat?.id,
            chat: m.chat?.title ?? m.chat?.username ?? m.chat?.first_name,
            from: m.from?.username ?? m.from?.first_name,
            text: clip(m.text),
            date: m.date ? new Date(m.date * 1000).toISOString() : undefined,
          };
        }),
      ),
      PostMessage: act("chatId, body", async ({ args, http }) =>
        pick(
          (
            await http("/sendMessage", {
              method: "POST",
              body: { chat_id: need(args, "chatId"), text: body(args, "body", 4096) },
            })
          ).result,
          "message_id",
        ),
      ),
    },
  },
  notion: {
    label: "Notion",
    base: "https://api.notion.com/v1",
    headers: (c) => ({ Authorization: `Bearer ${c.token}`, "Notion-Version": "2025-09-03" }),
    token: {
      fields: tokenField("API token", "ntn_…"),
      verify: async ({ http }) => {
        const d = await http("/users/me");
        return d.bot?.workspace_name ?? d.name;
      },
    },
    actions: {
      ListPages: act("query?, type? (page|database), limit?", async ({ args, http }) => {
        const type = str(args, "type");
        const d = await http("/search", {
          method: "POST",
          body: {
            ...opt("query", str(args, "query")),
            ...(type === "page" || type === "database"
              ? {
                  filter: { property: "object", value: type === "database" ? "data_source" : type },
                }
              : {}),
            page_size: limit(args),
          },
        });
        return list(d.results).map((r) => ({
          id: r.id,
          type: r.object === "data_source" ? "database" : r.object,
          title: notionTitle(r),
          url: r.url,
          edited: r.last_edited_time,
        }));
      }),
      ReadPage: act("pageId", async ({ args, http }) => {
        const page = notionId(args, "pageId");
        const [meta, blocks] = await Promise.all([
          http(`/pages/${page}`),
          http(`/blocks/${page}/children`, { query: { page_size: 100 } }),
        ]);
        return {
          title: notionTitle(meta),
          url: meta.url,
          properties: notionProps(meta),
          text: list(blocks.results).map(notionBlock).filter(Boolean).join("\n"),
          ...(blocks.has_more ? { more: true } : {}),
        };
      }),
      QueryRecords: act("databaseId, filter? (Notion filter), limit?", async (ctx) => {
        const { args, http } = ctx;
        const source = seg(String((await notionSource(ctx, "databaseId")).id ?? ""), "databaseId");
        return list(
          (
            await http(`/data_sources/${source}/query`, {
              method: "POST",
              body: {
                page_size: limit(args),
                ...(args.filter ? { filter: obj(args, "filter") } : {}),
              },
            })
          ).results,
        ).map((r) => ({ id: r.id, ...notionProps(r) }));
      }),
      CreatePage: act(
        "parentId (page or database id), parentType? (page|database), title, content?",
        async (ctx) => {
          const { args, http } = ctx;
          const parent = decodeURIComponent(notionId(args, "parentId"));
          const title = toRich(need(args, "title"));
          const content = str(args, "content", 20_000);
          let target: Args = { parent: { page_id: parent }, properties: { title: { title } } };
          if (str(args, "parentType") === "database") {
            const db = await notionSource(ctx, "parentId");
            const name = Object.entries<Json>(db.properties ?? {}).find(
              ([, p]) => p?.type === "title",
            )?.[0];
            target = {
              parent: { type: "data_source_id", data_source_id: db.id },
              properties: { [name ?? "Name"]: { title } },
            };
          }
          return pick(
            await http("/pages", {
              method: "POST",
              body: { ...target, ...(content ? { children: paragraphs(content) } : {}) },
            }),
            "id",
            "url",
          );
        },
      ),
      WritePage: act("pageId, content (appended to the end)", async ({ args, http }) => {
        await http(`/blocks/${notionId(args, "pageId")}/children`, {
          method: "PATCH",
          body: { children: paragraphs(body(args, "content")) },
        });
        return { ok: true };
      }),
    },
  },
  linear: {
    label: "Linear",
    base: "https://api.linear.app/graphql",
    headers: (c) => ({ Authorization: c.token ?? "" }),
    check: (p) => {
      if (list(p?.errors).length)
        throw new Error(`Linear request failed: ${String(p.errors[0].message).slice(0, 300)}`);
    },
    token: {
      fields: tokenField("Personal API key", "lin_api_…"),
      verify: async (ctx) => (await gql(ctx, "{ viewer { name } }")).viewer?.name,
    },
    actions: {
      ListTeams: act(
        "",
        async (ctx) => (await gql(ctx, "{ teams { nodes { id key name } } }")).teams?.nodes,
      ),
      ListIssues: act("query?, mine? (boolean), limit?", async (ctx) => {
        const first = limit(ctx.args);
        const term = str(ctx.args, "query");
        if (term)
          return list(
            (
              await gql(
                ctx,
                `query($t:String!,$n:Int){ searchIssues(term:$t, first:$n){ nodes { ${LINEAR_ISSUE} } } }`,
                { t: term, n: first },
              )
            ).searchIssues?.nodes,
          ).map(linearIssue);
        const filter: Args = { state: { type: { nin: ["completed", "canceled"] } } };
        if (ctx.args.mine === true) filter.assignee = { isMe: { eq: true } };
        return list(
          (
            await gql(
              ctx,
              `query($f:IssueFilter,$n:Int){ issues(filter:$f, first:$n, orderBy:updatedAt){ nodes { ${LINEAR_ISSUE} } } }`,
              { f: filter, n: first },
            )
          ).issues?.nodes,
        ).map(linearIssue);
      }),
      GetIssue: act("issueId (e.g. ENG-123)", async (ctx) => {
        const { issue } = await gql(
          ctx,
          `query($id:String!){ issue(id:$id){ ${LINEAR_ISSUE} description comments(first:20){ nodes { body user { name } } } } }`,
          { id: need(ctx.args, "issueId") },
        );
        return {
          ...linearIssue(issue),
          description: clip(issue?.description, 5000),
          comments: list(issue?.comments?.nodes).map((c) => ({
            author: c.user?.name,
            body: clip(c.body, 800),
          })),
        };
      }),
      CreateIssue: act("teamId, title, body?", async (ctx) =>
        linearIssue(
          (
            await gql(
              ctx,
              `mutation($i:IssueCreateInput!){ issueCreate(input:$i){ issue { ${LINEAR_ISSUE} } } }`,
              {
                i: {
                  teamId: need(ctx.args, "teamId"),
                  title: need(ctx.args, "title"),
                  ...opt("description", str(ctx.args, "body", 20_000)),
                },
              },
            )
          ).issueCreate?.issue,
        ),
      ),
      CreateComment: act("issueId, body", async (ctx) => {
        const { issue } = await gql(ctx, "query($id:String!){ issue(id:$id){ id } }", {
          id: need(ctx.args, "issueId"),
        });
        const d = await gql(
          ctx,
          "mutation($i:CommentCreateInput!){ commentCreate(input:$i){ success } }",
          { i: { issueId: issue?.id, body: body(ctx.args) } },
        );
        return { ok: d.commentCreate?.success === true };
      }),
    },
  },
  jira: {
    label: "Jira",
    base: (c) => `https://${atlassian(c).site}/rest/api/3`,
    headers: atlassianAuth,
    token: {
      fields: ATLASSIAN_FIELDS,
      normalize: atlassian,
      verify: async ({ http }) => (await http("/myself")).displayName,
    },
    actions: {
      ListProjects: act("", async ({ http }) =>
        list((await http("/project/search")).values).map((p) => pick(p, "key", "name")),
      ),
      ListIssues: act(
        "query? (JQL; defaults to my open issues), limit?",
        async ({ args, creds, http }) =>
          list(
            (
              await http("/search/jql", {
                method: "POST",
                body: {
                  jql:
                    str(args, "query", 2000) ||
                    "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC",
                  maxResults: limit(args),
                  fields: ["summary", "status", "issuetype", "assignee", "updated"],
                },
              })
            ).issues,
          ).map((i) => jiraIssue(i, creds)),
      ),
      GetIssue: act("issueKey (e.g. PROJ-12)", async ({ args, creds, http }) => {
        const i = await http(`/issue/${id(args, "issueKey")}`, {
          query: { fields: "summary,status,issuetype,assignee,updated,description,comment" },
        });
        return {
          ...jiraIssue(i, creds),
          description: clip(adfText(i.fields?.description).trim(), 5000),
          comments: list(i.fields?.comment?.comments)
            .slice(-15)
            .map((c) => ({
              author: c.author?.displayName,
              body: clip(adfText(c.body).trim(), 800),
            })),
        };
      }),
      CreateIssue: act(
        "projectKey, title, body?, type? (default Task)",
        async ({ args, creds, http }) => {
          const text = str(args, "body", 20_000);
          const d = await http("/issue", {
            method: "POST",
            body: {
              fields: {
                project: { key: need(args, "projectKey") },
                summary: need(args, "title", 255),
                issuetype: { name: str(args, "type") || "Task" },
                ...(text ? { description: adf(text) } : {}),
              },
            },
          });
          return { key: d.key, url: `https://${creds.site}/browse/${d.key}` };
        },
      ),
      CreateComment: act("issueKey, body", async ({ args, http }) =>
        pick(
          await http(`/issue/${id(args, "issueKey")}/comment`, {
            method: "POST",
            body: { body: adf(body(args)) },
          }),
          "id",
        ),
      ),
    },
  },
  confluence: {
    label: "Confluence",
    base: (c) => `https://${atlassian(c).site}/wiki`,
    headers: atlassianAuth,
    token: {
      fields: ATLASSIAN_FIELDS,
      normalize: atlassian,
      verify: async ({ http }) => (await http("/rest/api/user/current")).displayName,
    },
    actions: {
      ListSpaces: act("", async ({ http }) =>
        list((await http("/api/v2/spaces", { query: { limit: 50 } })).results).map((s) =>
          pick(s, "id", "key", "name"),
        ),
      ),
      ListPages: act("query?, limit?", async ({ args, creds, http }) => {
        const query = str(args, "query", 200).replace(/["\\]/g, " ");
        const d = await http("/rest/api/search", {
          query: {
            cql: `type=page${query ? ` AND text ~ "${query}"` : ""} order by lastmodified desc`,
            limit: limit(args),
          },
        });
        return list(d.results).map((r) => ({
          pageId: r.content?.id,
          title: r.content?.title ?? r.title,
          excerpt: clip(r.excerpt, 200),
          url: `https://${creds.site}/wiki${r.url ?? ""}`,
        }));
      }),
      ReadPage: act("pageId", async ({ args, http }) => {
        const d = await http(`/api/v2/pages/${num(args, "pageId")}`, {
          query: { "body-format": "storage" },
        });
        return { title: d.title, text: stripHtml(d.body?.storage?.value) };
      }),
      CreatePage: act("spaceId, title, content", async ({ args, creds, http }) => {
        const d = await http("/api/v2/pages", {
          method: "POST",
          body: {
            spaceId: num(args, "spaceId"),
            status: "current",
            title: need(args, "title", 255),
            body: htmlBody(body(args, "content")),
          },
        });
        return { pageId: d.id, url: `https://${creds.site}/wiki${d._links?.webui ?? ""}` };
      }),
    },
  },
  trello: {
    label: "Trello",
    base: "https://api.trello.com/1",
    headers: (c) => ({
      Authorization: `OAuth oauth_consumer_key="${c.apiKey}", oauth_token="${c.token}"`,
    }),
    token: {
      fields: [
        { key: "apiKey", label: "API key", secret: true },
        { key: "token", label: "Token", secret: true },
      ],
      normalize: (c) => {
        if (!/^\w+$/.test(c.apiKey ?? "") || !/^\w+$/.test(c.token ?? ""))
          throw new Error("That doesn't look like a Trello API key and token");
        return c;
      },
      verify: async ({ http }) =>
        (await http("/members/me", { query: { fields: "username" } })).username,
    },
    actions: {
      ListBoards: act("", async ({ http }) =>
        list(await http("/members/me/boards", { query: { filter: "open", fields: "name,url" } })),
      ),
      ListLists: act("boardId", async ({ args, http }) =>
        http(`/boards/${id(args, "boardId")}/lists`, { query: { fields: "name" } }),
      ),
      ListCards: act("boardId or listId", async ({ args, http }) => {
        const path = str(args, "listId")
          ? `/lists/${id(args, "listId")}`
          : `/boards/${id(args, "boardId")}`;
        return list(
          await http(`${path}/cards`, { query: { fields: "name,desc,due,idList,shortUrl" } }),
        ).map((c) => pick(c, "id", "name", "desc", "due", "idList", "shortUrl"));
      }),
      CreateCard: act("listId, title, body?, due?", async ({ args, http }) =>
        pick(
          await http("/cards", {
            method: "POST",
            body: {
              idList: need(args, "listId"),
              name: need(args, "title"),
              ...opt("desc", str(args, "body", 10_000)),
              ...opt("due", str(args, "due")),
            },
          }),
          "id",
          "shortUrl",
        ),
      ),
      UpdateCard: act("cardId, listId? (move), title?, body?, due?", async ({ args, http }) =>
        pick(
          await http(`/cards/${id(args, "cardId")}`, {
            method: "PUT",
            body: {
              ...opt("idList", str(args, "listId")),
              ...opt("name", str(args, "title")),
              ...opt("desc", str(args, "body", 10_000)),
              ...opt("due", str(args, "due")),
            },
          }),
          "id",
          "name",
          "idList",
        ),
      ),
      CreateComment: act("cardId, body", async ({ args, http }) =>
        pick(
          await http(`/cards/${id(args, "cardId")}/actions/comments`, {
            method: "POST",
            body: { text: body(args, "body", 10_000) },
          }),
          "id",
        ),
      ),
    },
  },
  asana: {
    label: "Asana",
    base: "https://app.asana.com/api/1.0",
    token: {
      fields: tokenField("Personal access token"),
      verify: async ({ http }) => (await http("/users/me")).data?.name,
    },
    actions: {
      ListWorkspaces: act("", async ({ http }) => (await http("/workspaces")).data),
      ListProjects: act(
        "workspaceId",
        async ({ args, http }) =>
          (
            await http("/projects", {
              query: { workspace: need(args, "workspaceId"), archived: "false", limit: 50 },
            })
          ).data,
      ),
      ListTasks: act("projectId, or workspaceId for my tasks; limit?", async ({ args, http }) => {
        const project = str(args, "projectId");
        const d = await http("/tasks", {
          query: {
            ...(project ? { project } : { assignee: "me", workspace: need(args, "workspaceId") }),
            completed_since: "now",
            opt_fields: "name,due_on,permalink_url",
            limit: limit(args),
          },
        });
        return list(d.data).map((t) => pick(t, "gid", "name", "due_on", "permalink_url"));
      }),
      CreateTask: act(
        "title, projectId or workspaceId, body?, due? (YYYY-MM-DD)",
        async ({ args, http }) => {
          const project = str(args, "projectId");
          return pick(
            (
              await http("/tasks", {
                method: "POST",
                body: {
                  data: {
                    name: need(args, "title"),
                    ...(project
                      ? { projects: [project] }
                      : { workspace: need(args, "workspaceId"), assignee: "me" }),
                    ...opt("notes", str(args, "body", 20_000)),
                    ...opt("due_on", str(args, "due")),
                  },
                },
              })
            ).data,
            "gid",
            "permalink_url",
          );
        },
      ),
      UpdateTask: act("taskId, title?, due?, completed?", async ({ args, http }) =>
        pick(
          (
            await http(`/tasks/${id(args, "taskId")}`, {
              method: "PUT",
              body: {
                data: {
                  ...opt("name", str(args, "title")),
                  ...opt("due_on", str(args, "due")),
                  ...(typeof args.completed === "boolean" ? { completed: args.completed } : {}),
                },
              },
            })
          ).data,
          "gid",
          "name",
          "completed",
        ),
      ),
    },
  },
  clickup: {
    label: "ClickUp",
    aliases: ["click up"],
    base: "https://api.clickup.com/api/v2",
    headers: (c) => ({ Authorization: c.token ?? "" }),
    token: {
      fields: tokenField("Personal API token", "pk_…"),
      verify: async ({ http }) => (await http("/user")).user?.username,
    },
    actions: {
      ListWorkspaces: act("", async ({ http }) =>
        list((await http("/team")).teams).map((t) => pick(t, "id", "name")),
      ),
      ListSpaces: act("workspaceId", async ({ args, http }) =>
        list((await http(`/team/${id(args, "workspaceId")}/space`)).spaces).map((s) =>
          pick(s, "id", "name"),
        ),
      ),
      ListLists: act("spaceId", async ({ args, http }) => {
        const space = id(args, "spaceId");
        const [loose, folders] = await Promise.all([
          http(`/space/${space}/list`),
          http(`/space/${space}/folder`),
        ]);
        return [...list(loose.lists), ...list(folders.folders).flatMap((f) => list(f.lists))].map(
          (l) => pick(l, "id", "name"),
        );
      }),
      ListTasks: act("listId or workspaceId, limit?", async ({ args, http }) => {
        const path = str(args, "listId")
          ? `/list/${id(args, "listId")}/task`
          : `/team/${id(args, "workspaceId")}/task`;
        return list((await http(path, { query: { order_by: "updated" } })).tasks)
          .slice(0, limit(args))
          .map((t) => ({ ...pick(t, "id", "name", "due_date", "url"), status: t.status?.status }));
      }),
      CreateTask: act("listId, title, body?", async ({ args, http }) =>
        pick(
          await http(`/list/${id(args, "listId")}/task`, {
            method: "POST",
            body: { name: need(args, "title"), ...opt("description", str(args, "body", 20_000)) },
          }),
          "id",
          "url",
        ),
      ),
      UpdateTask: act("taskId, title?, status?", async ({ args, http }) => {
        const t = await http(`/task/${id(args, "taskId")}`, {
          method: "PUT",
          body: { ...opt("name", str(args, "title")), ...opt("status", str(args, "status")) },
        });
        return { ...pick(t, "id", "name"), status: t.status?.status };
      }),
    },
  },
  todoist: {
    label: "Todoist",
    base: "https://api.todoist.com/api/v1",
    token: {
      verify: async ({ http }) => {
        const d = await http("/user");
        return d.full_name ?? d.email;
      },
    },
    actions: {
      ListProjects: act("", async ({ http }) =>
        list((await http("/projects")).results).map((p) => pick(p, "id", "name")),
      ),
      ListTasks: act(
        "query? (Todoist filter, e.g. today), projectId?, limit?",
        async ({ args, http }) => {
          const query = str(args, "query");
          const d = query
            ? await http("/tasks/filter", { query: { query, limit: limit(args, 30, 100) } })
            : await http("/tasks", {
                query: {
                  project_id: str(args, "projectId") || undefined,
                  limit: limit(args, 30, 100),
                },
              });
          return list(d.results).map((t) => ({
            ...pick(t, "id", "content", "description", "priority", "project_id"),
            due: t.due?.string,
          }));
        },
      ),
      CreateTask: act(
        "title, body?, due? (e.g. tomorrow 9am), projectId?",
        async ({ args, http }) =>
          pick(
            await http("/tasks", {
              method: "POST",
              body: {
                content: need(args, "title"),
                ...opt("description", str(args, "body", 10_000)),
                ...opt("due_string", str(args, "due")),
                ...opt("project_id", str(args, "projectId")),
              },
            }),
            "id",
            "content",
            "due",
          ),
      ),
      UpdateTask: act("taskId, title?, due?, completed?", async ({ args, http }) => {
        const path = `/tasks/${id(args, "taskId")}`;
        const changes = {
          ...opt("content", str(args, "title")),
          ...opt("due_string", str(args, "due")),
        };
        if (Object.keys(changes).length) await http(path, { method: "POST", body: changes });
        if (args.completed === true) await http(`${path}/close`, { method: "POST" });
        return { ok: true };
      }),
    },
  },
  airtable: {
    label: "Airtable",
    base: "https://api.airtable.com/v0",
    token: {
      fields: tokenField("Personal access token", "pat…"),
      verify: async ({ http }) => {
        const d = await http("/meta/whoami");
        return d.email ?? d.id;
      },
    },
    actions: {
      ListBases: act("", async ({ http }) =>
        list((await http("/meta/bases")).bases).map((b) => pick(b, "id", "name")),
      ),
      ListTables: act("baseId", async ({ args, http }) =>
        list((await http(`/meta/bases/${id(args, "baseId")}/tables`)).tables).map((t) => ({
          id: t.id,
          name: t.name,
          fields: list(t.fields).map((f) => `${f.name} (${f.type})`),
        })),
      ),
      QueryRecords: act("baseId, table, formula?, limit?", async ({ args, http }) =>
        list(
          (
            await http(`/${id(args, "baseId")}/${id(args, "table")}`, {
              query: {
                maxRecords: limit(args),
                filterByFormula: str(args, "formula", 2000) || undefined,
              },
            })
          ).records,
        ).map((r) => ({ id: r.id, ...r.fields })),
      ),
      CreateRecord: act("baseId, table, fields (object)", async ({ args, http }) =>
        http(`/${id(args, "baseId")}/${id(args, "table")}`, {
          method: "POST",
          body: { fields: obj(args, "fields"), typecast: true },
        }),
      ),
      UpdateRecord: act("baseId, table, recordId, fields (object)", async ({ args, http }) =>
        http(`/${id(args, "baseId")}/${id(args, "table")}/${id(args, "recordId")}`, {
          method: "PATCH",
          body: { fields: obj(args, "fields"), typecast: true },
        }),
      ),
    },
  },
  figma: {
    label: "Figma",
    base: "https://api.figma.com",
    headers: (c) => ({ "X-Figma-Token": c.token ?? "" }),
    token: {
      fields: tokenField("Personal access token", "figd_…"),
      verify: async ({ http }) => (await http("/v1/me")).handle,
    },
    actions: {
      ListFolders: act(
        "teamId (from the team URL) or folderId for subfolders",
        async ({ args, http }) => {
          const path = str(args, "folderId")
            ? `/v2/folders/${num(args, "folderId")}/folders`
            : `/v2/teams/${num(args, "teamId")}/folders`;
          return list((await http(path)).folders).map((f) => pick(f, "id", "name"));
        },
      ),
      ListFiles: act("folderId", async ({ args, http }) =>
        list((await http(`/v2/folders/${num(args, "folderId")}/files`)).files).map((f) =>
          pick(f, "key", "name", "last_modified"),
        ),
      ),
      ReadFile: act("fileKey (or file URL)", async ({ args, http }) => {
        const d = await http(`/v1/files/${figmaKey(args)}`, { query: { depth: 2 } });
        return {
          ...pick(d, "name", "lastModified"),
          pages: list(d.document?.children).map((p) => ({
            id: p.id,
            name: p.name,
            frames: list(p.children)
              .slice(0, 40)
              .map((f) => `${f.name} (${f.id})`),
          })),
        };
      }),
      ListComments: act("fileKey", async ({ args, http }) =>
        list((await http(`/v1/files/${figmaKey(args)}/comments`)).comments)
          .slice(0, 30)
          .map((c) => ({
            ...pick(c, "id", "message", "created_at", "resolved_at"),
            author: c.user?.handle,
          })),
      ),
      CreateComment: act("fileKey, body", async ({ args, http }) =>
        pick(
          await http(`/v1/files/${figmaKey(args)}/comments`, {
            method: "POST",
            body: { message: body(args, "body", 5000) },
          }),
          "id",
        ),
      ),
    },
  },
  hubspot: {
    label: "HubSpot",
    base: "https://api.hubapi.com",
    token: {
      fields: tokenField("Service key", "pat-…"),
      verify: async ({ http }) => {
        // A scoped service key may only reach some of these.
        for (const type of Object.keys(CRM_TYPES)) {
          try {
            await http(`/crm/objects/2026-09/${type}`, { query: { limit: 1 } });
            return "HubSpot account";
          } catch (err) {
            if (!(err instanceof ProviderError) || err.status !== 403) throw err;
          }
        }
        throw new Error(
          "This HubSpot key needs read access to contacts, companies, deals, or tickets.",
        );
      },
    },
    actions: {
      QueryRecords: act(
        "objectType (contacts|companies|deals|tickets), query?, limit?",
        async ({ args, http }) => {
          const { path, props } = crm(args);
          const d = await http(`${path}/search`, {
            method: "POST",
            body: {
              ...opt("query", str(args, "query")),
              limit: limit(args),
              properties: props.split(","),
            },
          });
          return list(d.results).map(crmRow);
        },
      ),
      GetRecord: act("objectType, recordId", async ({ args, http }) => {
        const { path, props } = crm(args);
        return crmRow(
          await http(`${path}/${id(args, "recordId")}`, { query: { properties: props } }),
        );
      }),
      CreateRecord: act("objectType, fields (object)", async ({ args, http }) =>
        crmRow(
          await http(crm(args).path, { method: "POST", body: { properties: obj(args, "fields") } }),
        ),
      ),
      UpdateRecord: act("objectType, recordId, fields (object)", async ({ args, http }) =>
        crmRow(
          await http(`${crm(args).path}/${id(args, "recordId")}`, {
            method: "PATCH",
            body: { properties: obj(args, "fields") },
          }),
        ),
      ),
    },
  },
  sentry: {
    label: "Sentry",
    base: "https://sentry.io/api/0",
    token: {
      fields: tokenField("Auth token", "sntryu_…"),
      verify: async ({ http }) => (await http("/organizations/"))[0]?.slug ?? "Sentry account",
    },
    actions: {
      ListOrganizations: act("", async ({ http }) =>
        list(await http("/organizations/")).map((o) => pick(o, "slug", "name")),
      ),
      ListProjects: act("org", async ({ args, http }) =>
        list(await http(`/organizations/${id(args, "org")}/projects/`)).map((p) =>
          pick(p, "slug", "name", "platform"),
        ),
      ),
      ListIssues: act("org, query? (default is:unresolved), limit?", async ({ args, http }) =>
        list(
          await http(`/organizations/${id(args, "org")}/issues/`, {
            query: {
              query: str(args, "query") || "is:unresolved",
              limit: limit(args),
              statsPeriod: "14d",
            },
          }),
        ).map((i) =>
          pick(i, "id", "shortId", "title", "culprit", "level", "count", "lastSeen", "permalink"),
        ),
      ),
      GetIssue: act("org, issueId", async ({ args, http }) =>
        pick(
          await http(`/organizations/${id(args, "org")}/issues/${id(args, "issueId")}/`),
          "id",
          "shortId",
          "title",
          "culprit",
          "level",
          "status",
          "count",
          "userCount",
          "firstSeen",
          "lastSeen",
          "permalink",
          "metadata",
        ),
      ),
      UpdateIssue: act(
        "org, issueId, status (resolved|unresolved|ignored)",
        async ({ args, http }) => {
          const status = state({ state: args.status }, ["resolved", "unresolved", "ignored"], "");
          if (!status) throw new Error("status must be resolved, unresolved, or ignored");
          return pick(
            await http(`/organizations/${id(args, "org")}/issues/${id(args, "issueId")}/`, {
              method: "PUT",
              body: { status },
            }),
            "id",
            "status",
          );
        },
      ),
    },
  },
  vercel: {
    label: "Vercel",
    base: "https://api.vercel.com",
    token: {
      fields: tokenField("Access token"),
      verify: async ({ http }) => (await http("/v2/user")).user?.username,
    },
    actions: {
      ListProjects: act("query?, limit?", async ({ args, http }) => {
        const d = await http("/v10/projects", {
          query: { limit: limit(args), search: str(args, "query", 100) || undefined },
        });
        return list(Array.isArray(d) ? d : d.projects).map((p) =>
          pick(p, "id", "name", "framework"),
        );
      }),
      ListDeployments: act("projectId?, limit?", async ({ args, http }) =>
        list(
          (
            await http("/v7/deployments", {
              query: { limit: limit(args, 10), projectId: str(args, "projectId") || undefined },
            })
          ).deployments,
        ).map((d) => ({
          ...pick(d, "uid", "name", "url", "state", "readyState", "target"),
          created: d.created ? new Date(d.created).toISOString() : undefined,
          commit: clip(d.meta?.githubCommitMessage, 200),
        })),
      ),
      GetDeployment: act("deploymentId", async ({ args, http }) =>
        pick(
          await http(`/v13/deployments/${id(args, "deploymentId")}`),
          "id",
          "name",
          "url",
          "readyState",
          "target",
          "alias",
          "errorMessage",
          "inspectorUrl",
        ),
      ),
    },
  },
  calendly: {
    label: "Calendly",
    base: "https://api.calendly.com",
    token: {
      fields: tokenField("Personal access token"),
      verify: async ({ http }) => (await http("/users/me")).resource?.name,
    },
    actions: {
      ListEvents: act("timeMin? (ISO, default now), limit?", async ({ args, http }) => {
        const user = (await http("/users/me")).resource?.uri;
        const d = await http("/scheduled_events", {
          query: {
            user,
            status: "active",
            sort: "start_time:asc",
            min_start_time: str(args, "timeMin") || new Date().toISOString(),
            count: limit(args),
          },
        });
        return list(d.collection).map((e) => ({
          eventId: String(e.uri ?? "")
            .split("/")
            .pop(),
          ...pick(e, "name", "start_time", "end_time"),
          location: e.location?.join_url ?? e.location?.location,
        }));
      }),
      ListInvitees: act("eventId", async ({ args, http }) =>
        list((await http(`/scheduled_events/${id(args, "eventId")}/invitees`)).collection).map(
          (i) => pick(i, "name", "email", "status", "questions_and_answers"),
        ),
      ),
      ListEventTypes: act("", async ({ http }) => {
        const user = (await http("/users/me")).resource?.uri;
        return list(
          (await http("/event_types", { query: { user, active: "true", count: 50 } })).collection,
        ).map((e) => pick(e, "name", "duration", "scheduling_url"));
      }),
    },
  },
};

/* ---------- runtime ---------- */

function find(service: string): App | undefined {
  return Object.hasOwn(APPS, service) ? APPS[service] : undefined;
}

function fieldsOf(app: App): ConnectorField[] {
  return app.token ? (app.token.fields ?? tokenField()) : [];
}

export function isAppConnector(service: string): boolean {
  return find(service) !== undefined;
}

export function isTokenConnector(service: string): boolean {
  return find(service)?.token !== undefined;
}

export function listAppConnectors(): AppConnectorInfo[] {
  return Object.entries(APPS).map(([key, app]) => ({
    id: key,
    label: app.label,
    auth: app.token ? "token" : "oauth",
    aliases: [app.label.toLowerCase(), ...(app.aliases ?? [])],
    fields: fieldsOf(app),
    actions: Object.entries(app.actions).map(([name, a]) => ({ name, params: a.params })),
  }));
}

function scrub(text: string, app: App, creds: Creds): string {
  let out = text;
  for (const field of fieldsOf(app)) {
    const secret = creds[field.key];
    if (field.secret && secret && secret.length >= 6) out = out.replaceAll(secret, "[hidden]");
  }
  if (!app.token && creds.token) out = out.replaceAll(creds.token, "[hidden]");
  return out;
}

class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function context(app: App, creds: Creds, args: Args, fetchImpl: typeof fetch): Ctx {
  const base = typeof app.base === "function" ? app.base(creds) : app.base;
  const auth = app.headers?.(creds) ?? { Authorization: `Bearer ${creds.token}` };
  return {
    args,
    creds,
    http: async (path, o = {}) => {
      const url = new URL(path.startsWith(DRIVE) ? path : `${base}${path}`);
      for (const [key, value] of Object.entries(o.query ?? {}))
        if (value !== undefined) url.searchParams.set(key, String(value));
      const send = (target: string) =>
        fetchImpl(target, {
          method: o.method ?? "GET",
          headers: {
            Accept: "application/json",
            "User-Agent": "DeadLetterBot",
            ...auth,
            ...(o.body === undefined ? {} : { "Content-Type": "application/json" }),
            ...o.headers,
          },
          body: o.body === undefined ? undefined : JSON.stringify(o.body),
          redirect: "manual",
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      let response: Response;
      try {
        response = await send(url.toString());
        // Renamed repositories redirect within the same API. Credentials never leave that origin.
        const moved = response.status >= 300 && response.status < 400;
        const next = moved ? response.headers.get("location") : null;
        if (next && (o.method ?? "GET") === "GET") {
          const target = new URL(next, url);
          if (target.origin === url.origin) response = await send(target.toString());
        }
      } catch {
        // Transport errors can echo the URL, which may hold the token.
        throw new Error(`Could not reach ${app.label}. Try again in a moment.`);
      }
      const text = await response.text();
      if (!response.ok)
        throw new ProviderError(
          `${app.label} request failed (${response.status}): ${scrub(text, app, creds).slice(0, 400)}`,
          response.status,
        );
      if (o.text) return { content: text };
      if (!text) return { ok: true };
      let payload: Json;
      try {
        payload = JSON.parse(text);
      } catch {
        throw new Error(`${app.label} returned an unexpected response`);
      }
      app.check?.(payload);
      return payload;
    },
  };
}

function bounded(result: unknown): unknown {
  const value = result ?? { ok: true };
  const text = JSON.stringify(value);
  if (text.length <= RESPONSE_CHARS) return value;
  if (Array.isArray(value)) {
    const kept: unknown[] = [];
    let size = 0;
    for (const item of value) {
      size += JSON.stringify(item).length + 1;
      if (size > RESPONSE_CHARS) break;
      kept.push(item);
    }
    if (kept.length) return { truncated: true, omitted: value.length - kept.length, items: kept };
  }
  return { truncated: true, content: text.slice(0, RESPONSE_CHARS) };
}

/** Checks pasted credentials against the provider and returns what to store. */
export async function verifyConnectorCredentials(
  service: string,
  input: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
): Promise<{ secret: string; account: string }> {
  const app = find(service);
  if (!app?.token) throw new Error("unsupported connector service");
  let creds: Creds = {};
  for (const field of fieldsOf(app)) {
    const raw = input[field.key];
    const value = typeof raw === "string" ? raw.trim() : "";
    if (!value) throw new Error(`${field.label} is required`);
    if (
      value.length > 4096 ||
      /[^\x20-\x7e]/.test(value) ||
      (field.secret && /\s/.test(value.replace(/^Bot\s+/i, "")))
    )
      throw new Error(`${field.label} is not valid`);
    creds[field.key] = value;
  }
  if (app.token.normalize) creds = app.token.normalize(creds);
  let account: unknown;
  try {
    account = await app.token.verify(context(app, creds, {}, fetchImpl));
  } catch (err) {
    if (err instanceof ProviderError && [400, 401, 403, 404].includes(err.status))
      throw new Error(`${app.label} rejected these credentials. Check them and try again.`);
    throw new Error(scrub(err instanceof Error ? err.message : String(err), app, creds));
  }
  return {
    secret: JSON.stringify(creds),
    account: typeof account === "string" ? account.slice(0, 120) : "",
  };
}

export async function callAppConnector(
  service: string,
  action: string,
  args: Args,
  secret: string,
  fetchImpl: typeof fetch = fetch,
): Promise<unknown> {
  const app = find(service);
  if (!app) throw new Error(`unsupported connector service: ${service}`);
  const handler = Object.hasOwn(app.actions, action) ? app.actions[action] : undefined;
  if (!handler)
    throw new Error(
      `unsupported ${service} action: ${action}. Use one of: ${Object.keys(app.actions).join(", ")}`,
    );
  const creds: Creds = app.token ? (JSON.parse(secret) as Creds) : { token: secret };
  try {
    return bounded(await handler.run(context(app, creds, args, fetchImpl)));
  } catch (err) {
    throw new Error(scrub(err instanceof Error ? err.message : String(err), app, creds));
  }
}
