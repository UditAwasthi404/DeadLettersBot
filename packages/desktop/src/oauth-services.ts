/** Connectors linked through a browser sign-in. Mirrors OAUTH_START_SERVICES on the gateway. */
export const OAUTH_SERVICES = [
  "gmail",
  "google-calendar",
  "google-drive",
  "google-docs",
  "google-sheets",
  "google-slides",
  "google-tasks",
  "google-contacts",
  "youtube",
  "microsoft",
  "salesforce",
] as const;

export type OAuthService = (typeof OAUTH_SERVICES)[number];
