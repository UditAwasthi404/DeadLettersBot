/**
 * Async file library + non-blocking upload pipeline for the desktop shell.
 * Listing, reading, renaming, and uploading stay off the renderer thread.
 */

import { createReadStream } from "node:fs";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { type BrowserWindow, ipcMain, shell } from "electron";

type FileLibraryItem = {
  id: string;
  name: string;
  path: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  updatedAt: string;
  source: "upload" | "agent" | "workspace" | "attachment";
  botId?: string;
  attachmentId?: string;
  uri?: string;
  folder?: string;
  tags?: string[];
  localPath?: string;
  deletedAt?: string | null;
};

type FileLibraryPreview = {
  kind: "image" | "text" | "binary";
  mimeType: string;
  name: string;
  text?: string;
  dataBase64?: string;
};

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const PREVIEW_TEXT_BYTES = 12_000;
const INDEX_NAME = "index.json";

type UploadPayload = {
  id?: unknown;
  botId?: unknown;
  baseUrl?: unknown;
  token?: unknown;
  name?: unknown;
  mimeType?: unknown;
  sizeBytes?: unknown;
  path?: unknown;
  bytes?: unknown;
};

type IndexFile = { files: FileLibraryItem[] };

const uploads = new Map<string, AbortController>();
const allowedRevealPaths = new Set<string>();

function libraryRoot(userData: string): string {
  return join(userData, "file-library");
}

function indexPath(userData: string): string {
  return join(libraryRoot(userData), INDEX_NAME);
}

function blobPath(userData: string, id: string): string {
  return join(libraryRoot(userData), "blobs", id);
}

async function ensureLibrary(userData: string): Promise<void> {
  await mkdir(join(libraryRoot(userData), "blobs"), { recursive: true });
}

async function readIndex(userData: string): Promise<FileLibraryItem[]> {
  await ensureLibrary(userData);
  try {
    const raw = await readFile(indexPath(userData), "utf8");
    const parsed = JSON.parse(raw) as IndexFile;
    return Array.isArray(parsed.files) ? parsed.files : [];
  } catch {
    return [];
  }
}

async function writeIndex(userData: string, files: FileLibraryItem[]): Promise<void> {
  await ensureLibrary(userData);
  const target = indexPath(userData);
  const temp = `${target}.tmp`;
  await writeFile(temp, `${JSON.stringify({ files }, null, 2)}\n`, "utf8");
  await rename(temp, target);
}

function safeName(name: string): string {
  const base = basename(name)
    .replace(/[^\w.\- ()[\]]+/g, "_")
    .slice(0, 180);
  if (!base || base === "." || base === "..") return "file";
  return base;
}

function assertInside(root: string, target: string): void {
  const resolvedRoot = resolve(root);
  const resolvedTarget = resolve(target);
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(`${resolvedRoot}${sep}`)) {
    throw new Error("that file is outside the library");
  }
}

async function readFileChunked(
  filePath: string,
  signal: AbortSignal,
  onProgress: (loaded: number, total: number) => void,
): Promise<Buffer> {
  const info = await stat(filePath);
  if (!info.isFile()) throw new Error("that path is not a file");
  if (info.size < 1 || info.size > MAX_ATTACHMENT_BYTES)
    throw new Error("an attachment exceeds 10 MB");
  const chunks: Buffer[] = [];
  let loaded = 0;
  await new Promise<void>((resolvePromise, reject) => {
    const stream = createReadStream(filePath, { highWaterMark: 64 * 1024 });
    const abort = () => {
      stream.destroy();
      reject(new Error("upload cancelled"));
    };
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
    stream.on("data", (chunk: Buffer | string) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      chunks.push(buf);
      loaded += buf.byteLength;
      onProgress(loaded, info.size);
    });
    stream.on("error", reject);
    stream.on("end", () => resolvePromise());
  });
  return Buffer.concat(chunks);
}

async function postAttachment(input: {
  baseUrl: string;
  token: string;
  botId: string;
  name: string;
  mimeType: string;
  bytes: Buffer;
  signal: AbortSignal;
}): Promise<{ id: string; name: string; mimeType: string; sizeBytes: number; uri: string }> {
  const base = new URL(input.baseUrl);
  if (!["http:", "https:"].includes(base.protocol)) throw new Error("invalid API request");
  const response = await fetch(
    new URL(`/v1/bots/${encodeURIComponent(input.botId)}/attachments`, base),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${input.token}`,
      },
      body: JSON.stringify({
        name: input.name,
        mimeType: input.mimeType,
        dataBase64: input.bytes.toString("base64"),
      }),
      signal: input.signal,
    },
  );
  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      throw new Error(`HTTP ${response.status}`);
    }
  }
  if (!response.ok) {
    throw new Error(
      typeof data === "object" && data !== null && "error" in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${response.status}`,
    );
  }
  const row = data as {
    id?: string;
    name?: string;
    mimeType?: string;
    sizeBytes?: number;
    uri?: string;
  };
  if (!row?.id || !row.uri) throw new Error("upload failed");
  return {
    id: row.id,
    name: row.name || input.name,
    mimeType: row.mimeType || input.mimeType,
    sizeBytes: row.sizeBytes ?? input.bytes.byteLength,
    uri: row.uri,
  };
}

function asBytes(value: unknown): Buffer | null {
  if (!value) return null;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }
  if (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    (value as { type?: string }).type === "Buffer"
  ) {
    const data = (value as { data?: number[] }).data;
    if (Array.isArray(data)) return Buffer.from(data);
  }
  return null;
}

export function registerFileLibraryIpc(options: {
  userData: string;
  getMainWindow: () => BrowserWindow | null;
}): void {
  const { userData, getMainWindow } = options;

  function assertMain(sender: Electron.WebContents): void {
    if (sender !== getMainWindow()?.webContents)
      throw new Error("file library is unavailable here");
  }

  function emitProgress(payload: unknown): void {
    getMainWindow()?.webContents.send("files:upload-progress", payload);
  }

  ipcMain.handle("files:library-list", async (event, botId: unknown) => {
    assertMain(event.sender);
    const files = await readIndex(userData);
    const filtered =
      typeof botId === "string" && botId
        ? files.filter((file) => !file.botId || file.botId === botId)
        : files;
    return filtered.filter((file) => !file.deletedAt);
  });

  ipcMain.handle("files:library-ingest", async (event, payload: unknown) => {
    assertMain(event.sender);
    const incoming = Array.isArray(payload) ? payload : [];
    const files = await readIndex(userData);
    const byId = new Map(files.map((file) => [file.attachmentId || file.id, file]));
    for (const raw of incoming) {
      if (!raw || typeof raw !== "object") continue;
      const row = raw as Partial<FileLibraryItem>;
      const id = String(row.attachmentId || row.id || "");
      const name = typeof row.name === "string" ? safeName(row.name) : "";
      if (!id || !name) continue;
      const current = byId.get(id);
      const now = new Date().toISOString();
      const next: FileLibraryItem = {
        id: current?.id ?? id,
        name: current?.name ?? name,
        path: typeof row.path === "string" && row.path ? row.path : (current?.path ?? `/${name}`),
        mimeType:
          typeof row.mimeType === "string" && row.mimeType
            ? row.mimeType
            : (current?.mimeType ?? "application/octet-stream"),
        sizeBytes:
          typeof row.sizeBytes === "number" && row.sizeBytes > 0
            ? row.sizeBytes
            : (current?.sizeBytes ?? 1),
        createdAt: current?.createdAt ?? now,
        updatedAt: now,
        source: row.source === "upload" || row.source === "workspace" ? row.source : "agent",
        botId: typeof row.botId === "string" ? row.botId : current?.botId,
        attachmentId: typeof row.attachmentId === "string" ? row.attachmentId : id,
        uri: typeof row.uri === "string" ? row.uri : current?.uri,
        folder: typeof row.folder === "string" ? row.folder : current?.folder,
        tags: Array.isArray(row.tags) ? row.tags.map(String).slice(0, 12) : current?.tags,
        localPath: current?.localPath,
        deletedAt: null,
      };
      byId.set(id, next);
    }
    const merged = [...byId.values()];
    await writeIndex(userData, merged);
    return merged.filter((file) => !file.deletedAt);
  });

  ipcMain.handle("files:library-rename", async (event, id: unknown, name: unknown) => {
    assertMain(event.sender);
    const nextName = safeName(String(name ?? ""));
    const files = await readIndex(userData);
    const index = files.findIndex((file) => file.id === id || file.attachmentId === id);
    if (index < 0) return null;
    const current = files[index];
    if (!current) return null;
    const next = { ...current, name: nextName, updatedAt: new Date().toISOString() };
    files[index] = next;
    await writeIndex(userData, files);
    return next;
  });

  ipcMain.handle("files:library-delete", async (event, id: unknown) => {
    assertMain(event.sender);
    const files = await readIndex(userData);
    const index = files.findIndex((file) => file.id === id || file.attachmentId === id);
    if (index < 0) return null;
    const current = files[index];
    if (!current) return null;
    const next = { ...current, deletedAt: new Date().toISOString() };
    files[index] = next;
    await writeIndex(userData, files);
    return next;
  });

  ipcMain.handle("files:library-restore", async (event, id: unknown) => {
    assertMain(event.sender);
    const files = await readIndex(userData);
    const index = files.findIndex((file) => file.id === id || file.attachmentId === id);
    if (index < 0) return null;
    const current = files[index];
    if (!current) return null;
    const next = { ...current, deletedAt: null, updatedAt: new Date().toISOString() };
    files[index] = next;
    await writeIndex(userData, files);
    return next;
  });

  ipcMain.handle("files:library-preview", async (event, id: unknown) => {
    assertMain(event.sender);
    const files = await readIndex(userData);
    const file = files.find((row) => row.id === id || row.attachmentId === id);
    if (!file) throw new Error("file not found");
    const local = file.localPath && resolve(file.localPath);
    if (local) {
      assertInside(libraryRoot(userData), local);
      const bytes = await readFile(local);
      const preview: FileLibraryPreview = {
        kind: file.mimeType.startsWith("image/")
          ? "image"
          : file.mimeType.startsWith("text/")
            ? "text"
            : "binary",
        mimeType: file.mimeType,
        name: file.name,
      };
      if (preview.kind === "image") preview.dataBase64 = bytes.toString("base64");
      else if (
        preview.kind === "text" ||
        /\.(md|txt|json|ts|tsx|js|css|py|yml|yaml)$/i.test(file.name)
      ) {
        preview.kind = "text";
        preview.text = bytes.subarray(0, PREVIEW_TEXT_BYTES).toString("utf8");
      }
      return preview;
    }
    return {
      kind: "binary",
      mimeType: file.mimeType,
      name: file.name,
    } satisfies FileLibraryPreview;
  });

  ipcMain.handle("files:library-reveal", async (event, id: unknown) => {
    assertMain(event.sender);
    const files = await readIndex(userData);
    const file = files.find((row) => row.id === id || row.attachmentId === id);
    const local = file?.localPath ? resolve(file.localPath) : "";
    if (!file || !local) throw new Error("that file is not stored locally");
    assertInside(libraryRoot(userData), local);
    allowedRevealPaths.add(local);
    shell.showItemInFolder(local);
  });

  ipcMain.handle("files:library-open", async (event, id: unknown) => {
    assertMain(event.sender);
    const files = await readIndex(userData);
    const file = files.find((row) => row.id === id || row.attachmentId === id);
    const local = file?.localPath ? resolve(file.localPath) : "";
    if (!file || !local) throw new Error("that file is not stored locally");
    assertInside(libraryRoot(userData), local);
    const error = await shell.openPath(local);
    if (error) throw new Error(error);
  });

  ipcMain.handle("files:upload-cancel", (event, id: unknown) => {
    assertMain(event.sender);
    const key = String(id ?? "");
    uploads.get(key)?.abort();
    uploads.delete(key);
  });

  ipcMain.handle("files:upload", async (event, payload: unknown) => {
    assertMain(event.sender);
    const body = (payload ?? {}) as UploadPayload;
    const uploadId = String(body.id ?? "");
    const botId = String(body.botId ?? "");
    const baseUrl = String(body.baseUrl ?? "");
    const token = String(body.token ?? "");
    const name = safeName(String(body.name ?? "file"));
    const mimeType = String(body.mimeType ?? "application/octet-stream").slice(0, 127);
    if (!uploadId || !botId || !baseUrl || !token) throw new Error("missing upload details");
    const controller = new AbortController();
    uploads.set(uploadId, controller);
    const report = (loaded: number, total: number, status: string) => {
      emitProgress({ id: uploadId, loaded, total, status });
    };
    try {
      let bytes: Buffer;
      const nativePath = typeof body.path === "string" ? body.path : "";
      if (nativePath) {
        bytes = await readFileChunked(nativePath, controller.signal, (loaded, total) => {
          report(Math.round(loaded * 0.55), total, "uploading");
        });
      } else {
        const incoming = asBytes(body.bytes);
        if (!incoming) throw new Error("missing file bytes");
        if (incoming.byteLength < 1 || incoming.byteLength > MAX_ATTACHMENT_BYTES) {
          throw new Error("an attachment exceeds 10 MB");
        }
        bytes = incoming;
        report(Math.round(bytes.byteLength * 0.4), bytes.byteLength, "uploading");
      }
      if (controller.signal.aborted) throw new Error("upload cancelled");
      report(Math.round(bytes.byteLength * 0.7), bytes.byteLength, "uploading");
      const stored = await postAttachment({
        baseUrl,
        token,
        botId,
        name,
        mimeType,
        bytes,
        signal: controller.signal,
      });
      await ensureLibrary(userData);
      const local = blobPath(userData, stored.id);
      await mkdir(dirname(local), { recursive: true });
      await writeFile(local, bytes);
      allowedRevealPaths.add(local);
      const now = new Date().toISOString();
      const files = await readIndex(userData);
      const item: FileLibraryItem = {
        id: stored.id,
        name: stored.name,
        path: nativePath || `/${stored.name}`,
        mimeType: stored.mimeType,
        sizeBytes: stored.sizeBytes,
        createdAt: now,
        updatedAt: now,
        source: "upload",
        botId,
        attachmentId: stored.id,
        uri: stored.uri,
        folder: "Uploads",
        localPath: local,
      };
      const next = files.filter((file) => file.id !== item.id && file.attachmentId !== item.id);
      next.unshift(item);
      await writeIndex(userData, next);
      report(stored.sizeBytes, stored.sizeBytes, "ready");
      return stored;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      report(0, Number(body.sizeBytes) || 0, controller.signal.aborted ? "cancelled" : "error");
      throw new Error(controller.signal.aborted ? "upload cancelled" : message);
    } finally {
      uploads.delete(uploadId);
    }
  });
}

export function rememberLibraryRevealPath(path: string): void {
  allowedRevealPaths.add(resolve(path));
}

export function isLibraryRevealPath(path: string): boolean {
  return allowedRevealPaths.has(resolve(path));
}
