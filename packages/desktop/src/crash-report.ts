export type CrashKind = "render" | "main" | "boundary" | "window";

export type CrashReport = {
  at: string;
  kind: CrashKind;
  message: string;
  stack?: string;
};

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b/g;
const TOKEN_QUERY = /([?&](?:token|access_token|code|key)=)[^&\s]+/gi;

/** Strip emails, tokens, and query secrets before a report is stored. */
export function redactCrashText(value: string): string {
  return value.replace(EMAIL, "[email]").replace(JWT, "[secret]").replace(TOKEN_QUERY, "$1[secret]");
}

export function formatCrashLine(report: CrashReport): string {
  const message = redactCrashText(report.message).slice(0, 300);
  const stack = report.stack ? redactCrashText(report.stack).slice(0, 500) : undefined;
  return `${JSON.stringify({ at: report.at, kind: report.kind, message, stack })}\n`;
}
