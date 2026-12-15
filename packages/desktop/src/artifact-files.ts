import type { ChatFileArtifact } from "./file-artifact.ts";

export type PreviewKind = "image" | "pdf" | "text" | "html" | "binary";

const TEXT_EXTENSIONS = new Set([
  "md",
  "markdown",
  "txt",
  "csv",
  "json",
  "ts",
  "tsx",
  "js",
  "jsx",
  "css",
  "html",
  "htm",
  "py",
  "xml",
  "yml",
  "yaml",
  "log",
]);

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"]);

export function fileExtension(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return "";
  return base.slice(dot + 1).toLowerCase();
}

/** How a workspace file should open in the side panel. */
export function previewKind(mimeType: string, name: string): PreviewKind {
  const mime = mimeType.toLowerCase();
  const ext = fileExtension(name);
  if (mime.startsWith("image/") || IMAGE_EXTENSIONS.has(ext)) return "image";
  if (mime === "application/pdf" || ext === "pdf") return "pdf";
  if (mime === "text/html" || ext === "html" || ext === "htm") return "html";
  if (mime.startsWith("text/") || mime === "application/json" || TEXT_EXTENSIONS.has(ext))
    return "text";
  return "binary";
}

/** A single path segment safe to write under the user's Downloads folder. */
export function safeDownloadName(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "";
  const cleaned = base
    .replace(/[^\w.\- ()[\]]+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 180);
  if (!cleaned || cleaned === "." || cleaned === "..") return "download";
  return cleaned;
}

export function uniqueDownloadName(name: string, exists: (candidate: string) => boolean): string {
  const safe = safeDownloadName(name);
  if (!exists(safe)) return safe;
  const dot = safe.lastIndexOf(".");
  const stem = dot > 0 ? safe.slice(0, dot) : safe;
  const ext = dot > 0 ? safe.slice(dot) : "";
  for (let index = 2; index < 100; index += 1) {
    const candidate = `${stem} (${index})${ext}`;
    if (!exists(candidate)) return candidate;
  }
  return `${stem}-${Date.now()}${ext}`;
}

export function bytesFromBase64(dataBase64: string): Uint8Array {
  const binary = globalThis.atob(dataBase64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function textFromBase64(dataBase64: string): string {
  return new TextDecoder().decode(bytesFromBase64(dataBase64));
}

export function filterFilesByName(
  files: readonly ChatFileArtifact[],
  query: string,
): ChatFileArtifact[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...files];
  return files.filter((file) => file.name.toLowerCase().includes(needle));
}
