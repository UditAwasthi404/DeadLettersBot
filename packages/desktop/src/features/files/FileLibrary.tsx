import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bytesFromBase64 } from "../../artifact-files.ts";
import { fetchAttachment } from "../../attachment-client.ts";
import {
  Archive,
  Code,
  Copy,
  FileText,
  Folder,
  Image as ImageIcon,
  Pencil,
  Plus,
  Trash2,
} from "../../design/icons/index.ts";
import type { ChatFileArtifact } from "../../file-artifact.ts";
import {
  type FileLibraryFilter,
  type FileLibraryItem,
  type FileLibraryPreview,
  chatArtifactToLibraryItem,
  classifyFileKind,
  filterLibraryItems,
  groupLibraryItems,
  libraryItemMeta,
  mergeLibraryItems,
  windowLibraryRange,
} from "../../file-library.ts";
import { fileLibraryRenders } from "../chat/render-probe.ts";
import { CraftedEmptyState } from "../empty/CraftedEmptyState.tsx";
import { ShimmerRows } from "../empty/ShimmerRows.tsx";

const FILTERS: Array<[FileLibraryFilter, string]> = [
  ["all", "All"],
  ["images", "Images"],
  ["docs", "Docs"],
  ["code", "Code"],
  ["archives", "Archives"],
];

const ROW_HEIGHT = 72;
const EMPTY_SEED: ChatFileArtifact[] = [];

type FileLibraryProps = {
  botId: string;
  baseUrl: string;
  token: string;
  seedFiles?: readonly ChatFileArtifact[];
  onAttach: (file: FileLibraryItem) => void;
  onOpen?: (file: ChatFileArtifact) => void;
  onNotice?: (message: string) => void;
  onError?: (message: string) => void;
};

function KindIcon({ item }: { item: FileLibraryItem }) {
  const kind = classifyFileKind(item.mimeType, item.name);
  if (kind === "image") return <ImageIcon size={16} aria-hidden="true" />;
  if (kind === "code") return <Code size={16} aria-hidden="true" />;
  if (kind === "archive") return <Archive size={16} aria-hidden="true" />;
  if (kind === "doc") return <FileText size={16} aria-hidden="true" />;
  return <Folder size={16} aria-hidden="true" />;
}

function FileThumb({
  item,
  botId,
  baseUrl,
  token,
}: {
  item: FileLibraryItem;
  botId: string;
  baseUrl: string;
  token: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState("");
  const kind = classifyFileKind(item.mimeType, item.name);

  useEffect(() => {
    if (kind !== "image") return;
    const node = ref.current;
    if (!node) return;
    let cancelled = false;
    let objectUrl = "";
    const load = async () => {
      try {
        const preview = (await window.agentOS.files?.library?.preview?.(item.id)) as
          | FileLibraryPreview
          | undefined;
        let bytes: Uint8Array | null = null;
        let mime = item.mimeType;
        if (preview?.dataBase64) {
          bytes = bytesFromBase64(preview.dataBase64);
          mime = preview.mimeType || mime;
        } else if (item.attachmentId && botId && token) {
          const payload = await fetchAttachment({
            baseUrl,
            token,
            botId,
            file: {
              name: item.name,
              path: item.path,
              sizeBytes: item.sizeBytes,
              mimeType: item.mimeType,
              attachmentId: item.attachmentId,
            },
          });
          bytes = bytesFromBase64(payload.dataBase64);
          mime = payload.mimeType;
        }
        if (!bytes || cancelled) return;
        objectUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
        setUrl(objectUrl);
      } catch {
        // Keep the type icon if the thumbnail cannot load.
      }
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          void load();
        }
      },
      { rootMargin: "80px" },
    );
    observer.observe(node);
    return () => {
      cancelled = true;
      observer.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [baseUrl, botId, item, kind, token]);

  return (
    <span className="dlb-file-thumb" ref={ref} aria-hidden="true">
      {url ? <img src={url} alt="" loading="lazy" /> : <KindIcon item={item} />}
    </span>
  );
}

function FileLibraryView({
  botId,
  baseUrl,
  token,
  seedFiles = EMPTY_SEED,
  onAttach,
  onOpen,
  onNotice,
  onError,
}: FileLibraryProps) {
  fileLibraryRenders.count += 1;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FileLibraryFilter>("all");
  const [items, setItems] = useState<FileLibraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(360);
  const [preview, setPreview] = useState<{
    item: FileLibraryItem;
    body: FileLibraryPreview;
  } | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [renamingId, setRenamingId] = useState("");
  const [renameValue, setRenameValue] = useState("");
  const [pendingDelete, setPendingDelete] = useState<FileLibraryItem | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const undoTimer = useRef<number>(0);

  const refresh = useCallback(async () => {
    const seeded = seedFiles.map(chatArtifactToLibraryItem);
    setLoading(true);
    try {
      const listed = ((await window.agentOS.files?.library?.list?.(botId)) ??
        []) as FileLibraryItem[];
      if (seeded.length) await window.agentOS.files?.library?.ingest?.(seeded);
      setItems(mergeLibraryItems(Array.isArray(listed) ? listed : [], seeded));
    } catch (err) {
      setItems(seeded);
      onError?.(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [botId, onError, seedFiles]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const node = listRef.current;
    if (!node) return;
    const onScroll = () => setScrollTop(node.scrollTop);
    node.addEventListener("scroll", onScroll, { passive: true });
    setViewport(node.clientHeight || 360);
    return () => node.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      if (undoTimer.current) window.clearTimeout(undoTimer.current);
    };
  }, [previewUrl]);

  const visible = useMemo(() => filterLibraryItems(items, query, filter), [items, query, filter]);
  const grouped = useMemo(() => groupLibraryItems(visible), [visible]);
  const flat = visible;
  const range = windowLibraryRange(flat.length, scrollTop, viewport, ROW_HEIGHT);
  const windowed = flat.slice(range.start, range.end);

  async function openPreview(item: FileLibraryItem) {
    try {
      let body = (await window.agentOS.files?.library?.preview?.(item.id)) as
        | FileLibraryPreview
        | undefined;
      if ((!body || body.kind === "binary") && item.attachmentId && botId && token) {
        const payload = await fetchAttachment({
          baseUrl,
          token,
          botId,
          file: {
            name: item.name,
            path: item.path,
            sizeBytes: item.sizeBytes,
            mimeType: item.mimeType,
            attachmentId: item.attachmentId,
          },
        });
        const kind = classifyFileKind(payload.mimeType, payload.name);
        body = {
          kind: kind === "image" ? "image" : kind === "doc" || kind === "code" ? "text" : "binary",
          mimeType: payload.mimeType,
          name: payload.name,
          dataBase64: kind === "image" ? payload.dataBase64 : undefined,
          text:
            kind === "doc" || kind === "code"
              ? new TextDecoder().decode(bytesFromBase64(payload.dataBase64)).slice(0, 12_000)
              : undefined,
        };
      }
      if (!body) throw new Error("preview unavailable");
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      if (body.kind === "image" && body.dataBase64) {
        const next = URL.createObjectURL(
          new Blob([bytesFromBase64(body.dataBase64)], { type: body.mimeType }),
        );
        setPreviewUrl(next);
      } else {
        setPreviewUrl("");
      }
      setPreview({ item, body });
      if (item.attachmentId) {
        onOpen?.({
          name: item.name,
          path: item.path,
          sizeBytes: item.sizeBytes,
          mimeType: item.mimeType,
          attachmentId: item.attachmentId,
        });
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : String(err));
    }
  }

  async function renameItem(item: FileLibraryItem) {
    const next = renameValue.trim();
    if (!next) return;
    try {
      await window.agentOS.files?.library?.rename?.(item.id, next);
      setItems((current) =>
        current.map((row) => (row.id === item.id ? { ...row, name: next } : row)),
      );
      setRenamingId("");
    } catch (err) {
      onError?.(err instanceof Error ? err.message : String(err));
    }
  }

  async function deleteItem(item: FileLibraryItem) {
    try {
      await window.agentOS.files?.library?.delete?.(item.id);
      setItems((current) => current.filter((row) => row.id !== item.id));
      setPendingDelete(item);
      onNotice?.("Deleted with Undo");
      if (undoTimer.current) window.clearTimeout(undoTimer.current);
      undoTimer.current = window.setTimeout(() => setPendingDelete(null), 5000);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : String(err));
    }
  }

  async function undoDelete() {
    if (!pendingDelete) return;
    try {
      await window.agentOS.files?.library?.restore?.(pendingDelete.id);
      setItems((current) => mergeLibraryItems([pendingDelete], current));
      setPendingDelete(null);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <section className="dlb-file-library" data-testid="file-library">
      <label className="dlb-file-search">
        <span className="sr-only">Search files</span>
        <input
          value={query}
          placeholder="Search files"
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div className="dlb-file-filters" role="tablist" aria-label="File type filters">
        {FILTERS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            className={`dlb-file-pill${filter === id ? " is-selected" : ""}`}
            aria-selected={filter === id}
            onClick={() => setFilter(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {grouped.length > 1 ? (
        <p className="dlb-file-groups">
          {grouped.map((group) => `${group.label} · ${group.items.length}`).join("  ")}
        </p>
      ) : null}
      <div className="dlb-file-list" ref={listRef}>
        {loading ? (
          <ShimmerRows label="Loading files" />
        ) : flat.length ? (
          <div
            className="dlb-file-window"
            style={{ paddingTop: range.paddingTop, paddingBottom: range.paddingBottom }}
          >
            {windowed.map((item) => (
              <article
                className="dlb-file-card"
                key={item.id}
                data-kind={classifyFileKind(item.mimeType, item.name)}
                style={{ height: ROW_HEIGHT }}
              >
                <button
                  type="button"
                  className="dlb-file-main"
                  onClick={() => void openPreview(item)}
                >
                  <FileThumb item={item} botId={botId} baseUrl={baseUrl} token={token} />
                  <span className="dlb-file-copy">
                    {renamingId === item.id ? (
                      <input
                        aria-label={`New name for ${item.name}`}
                        value={renameValue}
                        onChange={(event) => setRenameValue(event.target.value)}
                        onClick={(event) => event.stopPropagation()}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") void renameItem(item);
                          if (event.key === "Escape") setRenamingId("");
                        }}
                      />
                    ) : (
                      <strong title={item.name}>{item.name}</strong>
                    )}
                    <span>{libraryItemMeta(item)}</span>
                  </span>
                </button>
                <div className="dlb-file-actions">
                  <button
                    type="button"
                    aria-label={`Attach ${item.name}`}
                    title="Attach to chat"
                    onClick={() => onAttach(item)}
                  >
                    <Plus size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Rename ${item.name}`}
                    title="Rename"
                    onClick={() => {
                      setRenamingId(item.id);
                      setRenameValue(item.name);
                    }}
                  >
                    <Pencil size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Copy path for ${item.name}`}
                    title="Copy path"
                    onClick={() => {
                      void navigator.clipboard?.writeText(item.localPath || item.path);
                      onNotice?.("Copied path");
                    }}
                  >
                    <Copy size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Reveal ${item.name}`}
                    title="Reveal"
                    onClick={() => {
                      void window.agentOS.files?.library
                        ?.reveal?.(item.id)
                        .catch((err: unknown) => {
                          onError?.(err instanceof Error ? err.message : String(err));
                        });
                    }}
                  >
                    <Folder size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    data-destructive="true"
                    aria-label={`Delete ${item.name}`}
                    title="Delete"
                    onClick={() => void deleteItem(item)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <CraftedEmptyState
            compact
            title={items.length ? "No matching files" : "Your files will land here"}
            description={
              items.length
                ? "Try another name or type filter."
                : "Drop or paste files to start the library"
            }
          />
        )}
      </div>
      {pendingDelete ? (
        <output className="dlb-file-undo">
          <span>Deleted {pendingDelete.name}</span>
          <button type="button" onClick={() => void undoDelete()}>
            Undo
          </button>
        </output>
      ) : null}
      {preview ? (
        <dialog className="dlb-file-preview" open aria-label={`Preview ${preview.item.name}`}>
          <header>
            <strong>{preview.item.name}</strong>
            <button
              type="button"
              onClick={() => {
                if (previewUrl) URL.revokeObjectURL(previewUrl);
                setPreviewUrl("");
                setPreview(null);
              }}
            >
              Close
            </button>
          </header>
          {preview.body.kind === "image" && previewUrl ? (
            <img src={previewUrl} alt={preview.item.name} />
          ) : preview.body.text ? (
            <pre>{preview.body.text}</pre>
          ) : (
            <p>No inline preview for this file.</p>
          )}
        </dialog>
      ) : null}
    </section>
  );
}

export const FileLibrary = memo(FileLibraryView);
