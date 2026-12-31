import type { OAuthService } from "../../oauth-services.ts";

export type ConnectorCategory = "communication" | "work" | "projects" | "developer" | "business";

export const CONNECTOR_CATEGORIES: ReadonlyArray<{ id: ConnectorCategory; label: string }> = [
  { id: "communication", label: "Mail & chat" },
  { id: "work", label: "Docs & calendar" },
  { id: "projects", label: "Projects" },
  { id: "developer", label: "Developer" },
  { id: "business", label: "Business" },
];

export type ConnectorField = {
  key: string;
  label: string;
  placeholder?: string;
  secret?: boolean;
};

type Base = {
  id: string;
  label: string;
  category: ConnectorCategory;
  summary: string;
  /** Extra words the search box matches. */
  keywords?: string;
};

export type OAuthConnector = Base & { auth: "oauth"; oauth: OAuthService };
export type TokenConnector = Base & {
  auth: "token";
  fields: readonly ConnectorField[];
  setup: string;
  setupUrl: string;
};
export type CatalogConnector = OAuthConnector | TokenConnector;

const token = (label = "API token", placeholder?: string): ConnectorField[] => [
  { key: "token", label, secret: true, ...(placeholder ? { placeholder } : {}) },
];

const ATLASSIAN: ConnectorField[] = [
  { key: "site", label: "Atlassian site", placeholder: "yourteam.atlassian.net" },
  { key: "email", label: "Account email", placeholder: "you@example.com" },
  ...token(),
];
const ATLASSIAN_URL = "https://id.atlassian.com/manage-profile/security/api-tokens";
const ATLASSIAN_SETUP = "Create a standard API token (without scopes) in your Atlassian account.";

function oauth(
  id: OAuthService,
  label: string,
  category: ConnectorCategory,
  summary: string,
  keywords?: string,
): OAuthConnector {
  return { id, label, category, summary, keywords, auth: "oauth", oauth: id };
}

function microsoft(
  id: string,
  label: string,
  category: ConnectorCategory,
  summary: string,
): OAuthConnector {
  return {
    id,
    label,
    category,
    summary,
    keywords: "microsoft 365 office",
    auth: "oauth",
    oauth: "microsoft",
  };
}

function pasted(
  id: string,
  label: string,
  category: ConnectorCategory,
  summary: string,
  fields: ConnectorField[],
  setupUrl: string,
  setup: string,
  keywords?: string,
): TokenConnector {
  return { id, label, category, summary, keywords, auth: "token", fields, setupUrl, setup };
}

/** Field keys mirror the catalog in @agentos/connectors. */
export const CONNECTOR_CATALOG: readonly CatalogConnector[] = [
  oauth("gmail", "Gmail", "communication", "Read and send email", "google mail inbox"),
  oauth("google-calendar", "Google Calendar", "work", "Check and schedule events", "meetings"),
  oauth("google-drive", "Google Drive", "work", "Find, read, and share files", "storage"),
  oauth("google-docs", "Google Docs", "work", "Read, create, and edit documents", "writing"),
  oauth("google-sheets", "Google Sheets", "work", "Read and update spreadsheets", "excel table"),
  oauth(
    "google-slides",
    "Google Slides",
    "work",
    "Read and build presentations",
    "deck powerpoint",
  ),
  oauth("google-tasks", "Google Tasks", "projects", "List, add, and finish to-dos", "todo"),
  oauth(
    "google-contacts",
    "Google Contacts",
    "communication",
    "Look up and add people",
    "address book",
  ),
  oauth("youtube", "YouTube", "work", "Search videos and browse playlists", "google video"),
  pasted(
    "github",
    "GitHub",
    "developer",
    "Repos, issues, and pull requests",
    token("Personal access token", "github_pat_…"),
    "https://github.com/settings/personal-access-tokens/new",
    "Create a token with access to the repositories you want. Allow Contents, Issues, and Pull requests.",
    "git code",
  ),
  pasted(
    "slack",
    "Slack",
    "communication",
    "Read channels and post messages",
    token("Bot or user token", "xoxb-…"),
    "https://api.slack.com/apps",
    "Create a Slack app with the channels:read, channels:history, and chat:write scopes, install it, and invite it to your channels.",
    "chat messages",
  ),
  pasted(
    "notion",
    "Notion",
    "work",
    "Search, read, and write pages",
    token("API token", "ntn_…"),
    "https://www.notion.so/profile/integrations",
    "Create an internal integration, copy its token, then share the pages you want with that integration.",
    "wiki notes database",
  ),
  pasted(
    "discord",
    "Discord",
    "communication",
    "Read and post in your servers",
    token("Bot token"),
    "https://discord.com/developers/applications",
    "Create an application, copy the token from its Bot page, turn on Message Content Intent, and invite the bot to your server.",
    "chat messages",
  ),
  pasted(
    "telegram",
    "Telegram",
    "communication",
    "Read and send messages as a bot",
    token("Bot token", "123456:ABC…"),
    "https://t.me/BotFather",
    "Message @BotFather with /newbot and copy the token. Then send your new bot a message so it can find the chat.",
    "chat",
  ),
  pasted(
    "linear",
    "Linear",
    "projects",
    "Track and create issues",
    token("Personal API key", "lin_api_…"),
    "https://linear.app/settings/account/security",
    "Create a personal API key under Security & access.",
    "tickets bugs",
  ),
  pasted(
    "jira",
    "Jira",
    "projects",
    "Search and manage issues",
    ATLASSIAN,
    ATLASSIAN_URL,
    ATLASSIAN_SETUP,
    "atlassian tickets bugs",
  ),
  pasted(
    "confluence",
    "Confluence",
    "work",
    "Search, read, and create pages",
    ATLASSIAN,
    ATLASSIAN_URL,
    ATLASSIAN_SETUP,
    "atlassian wiki docs",
  ),
  pasted(
    "trello",
    "Trello",
    "projects",
    "Browse boards and manage cards",
    [{ key: "apiKey", label: "API key", secret: true }, ...token("Token")],
    "https://trello.com/power-ups/admin",
    "Create a Power-Up, generate its API key, then follow the Token link next to it.",
    "kanban tasks",
  ),
  pasted(
    "asana",
    "Asana",
    "projects",
    "List, add, and update tasks",
    token("Personal access token"),
    "https://app.asana.com/0/my-apps",
    "Create a personal access token in the Asana developer console.",
  ),
  pasted(
    "clickup",
    "ClickUp",
    "projects",
    "List, add, and update tasks",
    token("Personal API token", "pk_…"),
    "https://app.clickup.com/settings/apps",
    "Generate your personal API token under Settings, Apps.",
  ),
  pasted(
    "todoist",
    "Todoist",
    "projects",
    "List, add, and finish tasks",
    token(),
    "https://app.todoist.com/app/settings/integrations/developer",
    "Copy your API token from Settings, Integrations, Developer.",
    "todo",
  ),
  pasted(
    "airtable",
    "Airtable",
    "work",
    "Query and update records",
    token("Personal access token", "pat…"),
    "https://airtable.com/create/tokens",
    "Create a token with data.records:read, data.records:write, and schema.bases:read, and give it access to your bases.",
    "database table",
  ),
  pasted(
    "figma",
    "Figma",
    "work",
    "Browse designs and comment",
    token("Personal access token", "figd_…"),
    "https://www.figma.com/settings",
    "Generate a token under Settings, Security. Allow read access to your user, files, folders, and comments, plus write access for comments.",
    "design",
  ),
  pasted(
    "gitlab",
    "GitLab",
    "developer",
    "Projects, issues, and merge requests",
    token("Personal access token", "glpat-…"),
    "https://gitlab.com/-/user_settings/personal_access_tokens",
    "Create a GitLab.com token with the api scope, or read_api for read-only use.",
    "git code",
  ),
  pasted(
    "sentry",
    "Sentry",
    "developer",
    "Review and update error reports",
    token("Auth token", "sntryu_…"),
    "https://sentry.io/settings/account/api/auth-tokens/",
    "Create a personal token with org:read, project:read, event:read, and event:write.",
    "errors bugs monitoring",
  ),
  pasted(
    "vercel",
    "Vercel",
    "developer",
    "Check projects and deployments",
    token("Access token"),
    "https://vercel.com/account/settings/tokens",
    "Create an access token in your Vercel account settings.",
    "hosting deploy",
  ),
  pasted(
    "hubspot",
    "HubSpot",
    "business",
    "Contacts, companies, and deals",
    token("Service key", "pat-…"),
    "https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/account-service-keys",
    "Create a service key in HubSpot with read and write access to the CRM objects you need.",
    "crm sales",
  ),
  oauth("salesforce", "Salesforce", "business", "Query and update CRM records", "crm sales"),
  pasted(
    "calendly",
    "Calendly",
    "business",
    "See booked meetings and invitees",
    token("Personal access token"),
    "https://calendly.com/integrations/api_webhooks",
    "Generate a personal access token on the API & webhooks page.",
    "calendar scheduling",
  ),
  microsoft("outlook-mail", "Outlook Mail", "communication", "Read and send email"),
  microsoft("outlook-calendar", "Outlook Calendar", "work", "Check and schedule events"),
  microsoft("onedrive", "OneDrive", "work", "Find, read, and share files"),
  microsoft("teams", "Teams", "communication", "Read and post in channels"),
  microsoft("sharepoint", "SharePoint", "work", "Read and update site items"),
];

export function findConnector(service: string): CatalogConnector | undefined {
  return CONNECTOR_CATALOG.find((entry) => entry.id === service);
}

export function isTokenConnector(service: string): boolean {
  return findConnector(service)?.auth === "token";
}

export function isGoogleConnector(service: string): boolean {
  const entry = findConnector(service);
  return entry?.auth === "oauth" && entry.oauth !== "microsoft" && entry.oauth !== "salesforce";
}

/** The stored connection behind a card. Microsoft apps share one. */
export function connectionId(entry: CatalogConnector): string {
  return entry.auth === "oauth" ? entry.oauth : entry.id;
}

export function matchesConnector(entry: CatalogConnector, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const category = CONNECTOR_CATEGORIES.find((item) => item.id === entry.category)?.label ?? "";
  const text = [entry.label, entry.id, entry.summary, entry.keywords ?? "", category]
    .join(" ")
    .toLowerCase();
  return words.every((word) => text.includes(word));
}

/** Strips the wrapper Electron puts around errors from the main process. */
export function connectorError(error: unknown): string {
  const message = (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']+': (?:\w*Error: )?/,
    "",
  );
  if (/^HTTP 404$|unsupported connector/.test(message))
    return "This gateway doesn't support that connector yet. Update the gateway and try again.";
  if (/Slack request failed: (invalid_auth|not_authed|token_revoked|account_inactive)/.test(message))
    return "Slack rejected these credentials. Check them and try again.";
  if (/fetch failed|ECONNREFUSED/.test(message))
    return "Can't reach the gateway. Try again in a moment.";
  return message;
}
