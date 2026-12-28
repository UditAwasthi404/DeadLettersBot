import { fileExtension, previewKind } from "./artifact-files.ts";
import { formatFileSize } from "./file-artifact.ts";

export type FileLibraryKind = "image" | "doc" | "code" | "archive" | "other";
export type FileLibraryFilter = "all" | "images" | "docs" | "code" | "archives";
export type FileLibrarySource = "upload" | "agent" | "workspace" | "attachment";

export type FileLibraryItem = {
  id: string;
  name: string;
  path: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  updatedAt: string;
  source: FileLibrarySource;
  botId?: string;
  attachmentId?: string;
  uri?: string;
  folder?: string;
  tags?: string[];
  localPath?: string;
  deletedAt?: string | null;
};

export type FileLibraryPreview = {
  kind: "image" | "text" | "binary";
  mimeType: string;
  name: string;
  text?: string;
  dataBase64?: string;
};

const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico"]);
const ARCHIVE_EXT = new Set(["zip", "tar", "gz", "tgz", "rar", "7z", "bz2", "xz"]);
const CODE_EXT = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "rs",
  "go",
  "java",
  "c",
  "cpp",
  "h",
  "hpp",
  "cs",
  "rb",
  "php",
  "swift",
  "kt",
  "css",
  "scss",
  "html",
  "htm",
  "json",
  "yml",
  "yaml",
  "toml",
  "xml",
  "sh",
  "bash",
  "zsh",
  "sql",
]);
const DOC_EXT = new Set(["md", "markdown", "txt", "pdf", "csv", "rtf", "doc", "docx", "log"]);

export function classifyFileKind(mimeType: string, name: string): FileLibraryKind {
  const mime = mimeType.toLowerCase();
  const ext = fileExtension(name);
  if (mime.startsWith("image/") || IMAGE_EXT.has(ext)) return "image";
  if (
    mime.includes("zip") ||
    mime.includes("compressed") ||
    mime.includes("archive") ||
    ARCHIVE_EXT.has(ext)
  ) {
    return "archive";
  }
  if (CODE_EXT.has(ext) || mime === "application/json" || mime === "text/css") return "code";
  if (
    DOC_EXT.has(ext) ||
    mime.startsWith("text/") ||
    mime === "application/pdf" ||
    previewKind(mimeType, name) === "text" ||
    previewKind(mimeType, name) === "pdf"
  ) {
    return "doc";
  }
  return "other";
}

export function matchesFileFilter(item: FileLibraryItem, filter: FileLibraryFilter): boolean {
  if (filter === "all") return true;
  const kind = classifyFileKind(item.mimeType, item.name);
  if (filter === "images") return kind === "image";
  if (filter === "docs") return kind === "doc";
  if (filter === "code") return kind === "code";
  return kind === "archive";
}

export function filterLibraryItems(
  items: readonly FileLibraryItem[],
  query: string,
  filter: FileLibraryFilter,
): FileLibraryItem[] {
  const needle = query.trim().toLowerCase();
  return items.filter((item) => {
    if (item.deletedAt) return false;
    if (!matchesFileFilter(item, filter)) return false;
    if (!needle) return true;
    const haystack = `${item.name} ${item.path} ${item.folder ?? ""} ${(item.tags ?? []).join(" ")} ${item.source}`;
    return haystack.toLowerCase().includes(needle);
  });
}

export function groupLibraryItems(
  items: readonly FileLibraryItem[],
): Array<{ id: string; label: string; items: FileLibraryItem[] }> {
  const groups = new Map<string, FileLibraryItem[]>();
  for (const item of items) {
    const key = item.folder?.trim() || sourceLabel(item.source);
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  return [...groups.entries()].map(([label, grouped]) => ({
    id: label,
    label,
    items: grouped,
  }));
}

export function sourceLabel(source: FileLibrarySource): string {
  if (source === "upload") return "Uploads";
  if (source === "agent") return "Agent files";
  if (source === "workspace") return "Workspace";
  return "Attachments";
}

export function relativeFileDate(iso: string, now = Date.now()): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  const delta = Math.max(0, now - then);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (delta < minute) return "Just now";
  if (delta < hour) return `${Math.floor(delta / minute)}m ago`;
  if (delta < day) return `${Math.floor(delta / hour)}h ago`;
  if (delta < 7 * day) return `${Math.floor(delta / day)}d ago`;
  return new Date(then).toLocaleDateString();
}

export function libraryItemMeta(item: FileLibraryItem, now = Date.now()): string {
  return [
    formatFileSize(item.sizeBytes),
    relativeFileDate(item.updatedAt || item.createdAt, now),
    sourceLabel(item.source),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function mergeLibraryItems(
  primary: readonly FileLibraryItem[],
  extra: readonly FileLibraryItem[],
): FileLibraryItem[] {
  const seen = new Set<string>();
  const merged: FileLibraryItem[] = [];
  for (const item of [...primary, ...extra]) {
    const key = item.attachmentId || item.id;
    if (seen.has(key) || item.deletedAt) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export function chatArtifactToLibraryItem(file: {
  name: string;
  path: string;
  sizeBytes: number;
  mimeType: string;
  attachmentId: string;
}): FileLibraryItem {
  const now = new Date().toISOString();
  return {
    id: file.attachmentId,
    name: file.name,
    path: file.path || `/${file.name}`,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    createdAt: now,
    updatedAt: now,
    source: "agent",
    attachmentId: file.attachmentId,
    folder: "Agent files",
  };
}

export function windowLibraryRange(
  count: number,
  scrollTop: number,
  viewportHeight: number,
  itemHeight: number,
  overscan = 8,
): { start: number; end: number; paddingTop: number; paddingBottom: number } {
  const height = Math.max(1, itemHeight);
  if (count <= 0) return { start: 0, end: 0, paddingTop: 0, paddingBottom: 0 };
  const visible = Math.max(1, Math.ceil(viewportHeight / height));
  const start = Math.max(0, Math.floor(Math.max(0, scrollTop) / height) - overscan);
  const end = Math.min(count, start + visible + overscan * 2);
  return {
    start,
    end,
    paddingTop: start * height,
    paddingBottom: Math.max(0, (count - end) * height),
  };
}
