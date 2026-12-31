/** Actions of the catalog connectors implemented in @agentos/connectors. */
export const APP_CONNECTOR_ACTIONS = {
  "google-docs": ["ListFiles", "ReadDocument", "CreateDocument", "WriteDocument"],
  "google-sheets": [
    "ListFiles",
    "GetSpreadsheet",
    "ReadRange",
    "CreateSpreadsheet",
    "WriteRange",
    "CreateRows",
  ],
  "google-slides": ["ListFiles", "ReadPresentation", "CreatePresentation", "CreateSlide"],
  "google-tasks": ["ListProjects", "ListTasks", "CreateTask", "UpdateTask"],
  "google-contacts": ["ListContacts", "CreateContact"],
  youtube: ["QueryVideos", "ListSubscriptions", "ListPlaylists", "ListVideos"],
  github: [
    "ListRepos",
    "ListIssues",
    "ListPullRequests",
    "GetIssue",
    "ReadFile",
    "CreateIssue",
    "CreateComment",
  ],
  gitlab: ["ListProjects", "ListIssues", "ListPullRequests", "CreateIssue", "CreateComment"],
  slack: ["ListChannels", "ReadChannel", "PostMessage"],
  discord: ["ListServers", "ListChannels", "ReadChannel", "PostMessage"],
  telegram: ["ListMessages", "PostMessage"],
  notion: ["ListPages", "ReadPage", "QueryRecords", "CreatePage", "WritePage"],
  linear: ["ListTeams", "ListIssues", "GetIssue", "CreateIssue", "CreateComment"],
  jira: ["ListProjects", "ListIssues", "GetIssue", "CreateIssue", "CreateComment"],
  confluence: ["ListSpaces", "ListPages", "ReadPage", "CreatePage"],
  trello: ["ListBoards", "ListLists", "ListCards", "CreateCard", "UpdateCard", "CreateComment"],
  asana: ["ListWorkspaces", "ListProjects", "ListTasks", "CreateTask", "UpdateTask"],
  clickup: ["ListWorkspaces", "ListSpaces", "ListLists", "ListTasks", "CreateTask", "UpdateTask"],
  todoist: ["ListProjects", "ListTasks", "CreateTask", "UpdateTask"],
  airtable: ["ListBases", "ListTables", "QueryRecords", "CreateRecord", "UpdateRecord"],
  figma: ["ListFolders", "ListFiles", "ReadFile", "ListComments", "CreateComment"],
  hubspot: ["QueryRecords", "GetRecord", "CreateRecord", "UpdateRecord"],
  sentry: ["ListOrganizations", "ListProjects", "ListIssues", "GetIssue", "UpdateIssue"],
  vercel: ["ListProjects", "ListDeployments", "GetDeployment"],
  calendly: ["ListEvents", "ListInvitees", "ListEventTypes"],
} as const satisfies Record<string, readonly string[]>;

export type AppConnectorService = keyof typeof APP_CONNECTOR_ACTIONS;

/** Matches the read tier in the tool policy. */
export function isConnectorReadAction(action: string): boolean {
  return /^(List|Read|Get|Query)/.test(action);
}
