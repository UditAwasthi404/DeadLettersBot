export type ChatFileArtifact = {
  name: string;
  path: string;
  sizeBytes: number;
  mimeType: string;
  attachmentId: string;
};

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/** Parse WriteFile/AppendFile tool results (live or history) into a download card payload. */
export function parseChatFileArtifact(raw: unknown): ChatFileArtifact | null {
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
  if (row.ok !== true && row.attachmentId === undefined) {
    // History may omit ok when a structured `file` field is already present.
  }
  const name = typeof row.name === "string" ? row.name.trim() : "";
  const path = typeof row.path === "string" ? row.path : "";
  const mimeType = typeof row.mimeType === "string" ? row.mimeType.trim() : "";
  const attachmentId = typeof row.attachmentId === "string" ? row.attachmentId : "";
  const sizeBytes = typeof row.sizeBytes === "number" ? row.sizeBytes : Number.NaN;
  if (!name || name.includes("/") || name.includes("\\") || name.length > 255) return null;
  if (!mimeType || mimeType.length > 127) return null;
  if (!/^[0-9a-f-]{36}$/i.test(attachmentId)) return null;
  if (!Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_ATTACHMENT_BYTES) return null;
  if (row.ok === false) return null;
  return {
    name,
    path: path || `/${name}`,
    sizeBytes,
    mimeType,
    attachmentId,
  };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function isFileWriteTool(toolName: string | undefined): boolean {
  const name = (toolName ?? "").replace(/ result$/, "");
  return name === "WriteFile" || name === "AppendFile";
}
