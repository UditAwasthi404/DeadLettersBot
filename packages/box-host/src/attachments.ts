import type { Attachment } from "@agentos/shared";

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_PROMPT_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export function attachmentKey(accountId: string, id: string): string {
  return `${accountId}/attachments/${id}`;
}

/** Best-effort MIME from a file name; used when promoting WriteFile outputs. */
export function guessMimeFromName(name: string): string {
  const lower = name.trim().toLowerCase();
  const dot = lower.lastIndexOf(".");
  const ext = dot >= 0 ? lower.slice(dot) : "";
  switch (ext) {
    case ".txt":
    case ".log":
      return "text/plain";
    case ".md":
    case ".markdown":
      return "text/markdown";
    case ".json":
      return "application/json";
    case ".html":
    case ".htm":
      return "text/html";
    case ".csv":
      return "text/csv";
    case ".pdf":
      return "application/pdf";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".gif":
      return "image/gif";
    case ".webp":
      return "image/webp";
    case ".svg":
      return "image/svg+xml";
    case ".xml":
      return "application/xml";
    case ".ts":
    case ".tsx":
    case ".js":
    case ".jsx":
    case ".css":
    case ".py":
    case ".rs":
    case ".go":
    case ".java":
    case ".c":
    case ".cpp":
    case ".h":
    case ".sh":
    case ".yml":
    case ".yaml":
    case ".toml":
      return "text/plain";
    default:
      return "application/octet-stream";
  }
}

export type WorkspaceFileArtifact = {
  ok: true;
  path: string;
  name: string;
  sizeBytes: number;
  mimeType: string;
  attachmentId: string;
  uri: string;
};

/** Compact JSON for history / chat cards — keeps attachmentId intact. */
export function serializeWorkspaceFileArtifact(file: WorkspaceFileArtifact): string {
  return JSON.stringify({
    ok: true,
    path: file.path,
    name: file.name,
    sizeBytes: file.sizeBytes,
    mimeType: file.mimeType,
    attachmentId: file.attachmentId,
    uri: file.uri,
  });
}

/** Parse tool result / history content into a downloadable file artifact. */
export function parseWorkspaceFileArtifact(raw: unknown): WorkspaceFileArtifact | null {
  let value = raw;
  if (typeof value === "string") {
    const trimmed = value.trim();
    const jsonStart = trimmed.indexOf("{");
    if (jsonStart < 0) return null;
    try {
      value = JSON.parse(trimmed.slice(jsonStart)) as unknown;
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.ok !== true) return null;
  const path = typeof row.path === "string" ? row.path : "";
  const name = typeof row.name === "string" ? row.name.trim() : "";
  const mimeType = typeof row.mimeType === "string" ? row.mimeType.trim() : "";
  const attachmentId = typeof row.attachmentId === "string" ? row.attachmentId : "";
  const uri = typeof row.uri === "string" ? row.uri : "";
  const sizeBytes = typeof row.sizeBytes === "number" ? row.sizeBytes : Number.NaN;
  if (!name || name.includes("/") || name.includes("\\") || name.length > 255) return null;
  if (!mimeType || mimeType.length > 127) return null;
  if (!/^[0-9a-f-]{36}$/i.test(attachmentId)) return null;
  if (!Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_ATTACHMENT_BYTES) return null;
  if (!uri) return null;
  return {
    ok: true,
    path: path || `/${name}`,
    name,
    sizeBytes,
    mimeType,
    attachmentId,
    uri,
  };
}

export function attachmentBytesMatch(sizeBytes: number, stored: Uint8Array | null): boolean {
  return stored !== null && stored.byteLength === sizeBytes && sizeBytes <= MAX_ATTACHMENT_BYTES;
}

/** Returns an error message, or null when the metadata is safe to load. */
export function validateAttachmentList(
  accountId: string,
  attachments: Attachment[],
): string | null {
  if (!Array.isArray(attachments)) return "attachments must be a list";
  let total = 0;
  for (const attachment of attachments) {
    if (!/^[0-9a-f-]{36}$/i.test(attachment?.id ?? "")) return "attachment id is invalid";
    const name = attachment.name?.trim() ?? "";
    if (!name || name.length > 255 || name.includes("/") || name.includes("\\"))
      return "attachment name is invalid";
    if (!attachment.mimeType || attachment.mimeType.length > 127)
      return "attachment type is invalid";
    if (
      !Number.isInteger(attachment.sizeBytes) ||
      attachment.sizeBytes < 1 ||
      attachment.sizeBytes > MAX_ATTACHMENT_BYTES
    )
      return "an attachment exceeds 10 MB";
    total += attachment.sizeBytes;
    if (total > MAX_PROMPT_ATTACHMENT_BYTES) return "attachments exceed 25 MB";
    if (attachment.uri !== attachmentKey(accountId, attachment.id))
      return "attachment was not stored for this account";
  }
  return null;
}
