import { Copy, Download, Folder, Minus, Plus, X } from "../design/icons/index.ts";
import * as React from "react";
import AssistantMarkdown from "../AssistantMarkdown.tsx";
import {
  bytesFromBase64,
  previewKind,
  textFromBase64,
  type PreviewKind,
} from "../artifact-files.ts";
import {
  fetchAttachment,
  revealSavedFile,
  saveAttachmentLocally,
  savedMessage,
  type AttachmentPayload,
} from "../attachment-client.ts";
import type { ChatFileArtifact } from "../file-artifact.ts";

type ArtifactPanelProps = {
  file: ChatFileArtifact;
  baseUrl: string;
  token: string;
  botId: string;
  /** Fixture body. Skips the gateway fetch. */
  previewText?: string;
  onClose: () => void;
  onError: (error: unknown) => void;
  onNotice?: (message: string) => void;
};

export function ArtifactPanel({
  file,
  baseUrl,
  token,
  botId,
  previewText,
  onClose,
  onError,
  onNotice,
}: ArtifactPanelProps) {
  const [status, setStatus] = React.useState<"loading" | "ready" | "error">("loading");
  const [kind, setKind] = React.useState<PreviewKind>(() => previewKind(file.mimeType, file.name));
  const [text, setText] = React.useState(previewText ?? "");
  const [url, setUrl] = React.useState("");
  const [payload, setPayload] = React.useState<AttachmentPayload | null>(null);
  const [zoom, setZoom] = React.useState(1);
  const [width, setWidth] = React.useState(420);
  const [busy, setBusy] = React.useState(false);
  const [savedPath, setSavedPath] = React.useState("");
  const onErrorRef = React.useRef(onError);
  onErrorRef.current = onError;
  const urlRef = React.useRef("");

  React.useEffect(() => {
    return () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  React.useEffect(() => {
    const nextKind = previewKind(file.mimeType, file.name);
    setKind(nextKind);
    setZoom(1);
    setSavedPath("");
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = "";
    }
    if (previewText !== undefined) {
      setText(previewText);
      setStatus("ready");
      setPayload(null);
      setUrl("");
      return;
    }
    if (!baseUrl || !token || !botId) {
      setStatus("error");
      return;
    }
    let cancelled = false;
    setStatus("loading");
    setText("");
    setUrl("");
    void (async () => {
      try {
        const downloaded = await fetchAttachment({ baseUrl, token, botId, file });
        if (cancelled) return;
        const resolved = previewKind(downloaded.mimeType, downloaded.name);
        setKind(resolved);
        setPayload(downloaded);
        if (resolved === "text" || resolved === "html") {
          setText(textFromBase64(downloaded.dataBase64));
        } else if (resolved === "image" || resolved === "pdf") {
          const bytes = bytesFromBase64(downloaded.dataBase64);
          const objectUrl = URL.createObjectURL(new Blob([bytes], { type: downloaded.mimeType }));
          urlRef.current = objectUrl;
          setUrl(objectUrl);
        }
        setStatus("ready");
      } catch (error) {
        if (cancelled) return;
        setStatus("error");
        onErrorRef.current(error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [baseUrl, botId, file, previewText, token]);

  async function persist(): Promise<string | undefined> {
    if (busy) return savedPath || undefined;
    setBusy(true);
    try {
      const body =
        payload ??
        (previewText !== undefined
          ? {
              name: file.name,
              mimeType: file.mimeType,
              dataBase64: btoa(previewText),
            }
          : await fetchAttachment({ baseUrl, token, botId, file }));
      const saved = await saveAttachmentLocally(body);
      if (saved.path) setSavedPath(saved.path);
      onNotice?.(savedMessage(saved.where));
      return saved.path;
    } catch (error) {
      onError(error);
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function reveal() {
    try {
      const path = savedPath || (await persist());
      if (!path) {
        onNotice?.("Show in folder works in the desktop app.");
        return;
      }
      await revealSavedFile(path);
    } catch (error) {
      onError(error);
    }
  }

  const markdown = kind === "text" && /\.(md|markdown)$/i.test(file.name);

  return (
    <aside className="artifact-panel" style={{ width }} aria-label={`Preview ${file.name}`}>
      <div
        className="artifact-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize preview"
        tabIndex={0}
        onPointerDown={(event) => {
          const handle = event.currentTarget;
          handle.setPointerCapture(event.pointerId);
          const startX = event.clientX;
          const startWidth = width;
          const move = (ev: PointerEvent) => {
            setWidth(Math.min(720, Math.max(280, startWidth + startX - ev.clientX)));
          };
          const stop = () => {
            handle.removeEventListener("pointermove", move);
            handle.removeEventListener("pointerup", stop);
          };
          handle.addEventListener("pointermove", move);
          handle.addEventListener("pointerup", stop);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") setWidth((value) => Math.min(720, value + 24));
          if (event.key === "ArrowRight") setWidth((value) => Math.max(280, value - 24));
        }}
      />
      <header className="artifact-toolbar">
        <strong title={file.name}>{file.name}</strong>
        <div className="artifact-toolbar-actions">
          {kind === "image" && status === "ready" ? (
            <>
              <button type="button" aria-label="Zoom out" onClick={() => setZoom((value) => Math.max(0.5, value - 0.25))}>
                <Minus size={14} aria-hidden="true" />
              </button>
              <button type="button" aria-label="Zoom in" onClick={() => setZoom((value) => Math.min(3, value + 0.25))}>
                <Plus size={14} aria-hidden="true" />
              </button>
            </>
          ) : null}
          {kind === "text" && text ? (
            <button
              type="button"
              aria-label="Copy file"
              onClick={() => {
                void navigator.clipboard.writeText(text).catch((error: unknown) => onError(error));
              }}
            >
              <Copy size={14} aria-hidden="true" />
            </button>
          ) : null}
          <button type="button" disabled={busy} onClick={() => void persist()}>
            <Download size={14} aria-hidden="true" />
            {busy ? "Saving…" : "Download"}
          </button>
          <button type="button" disabled={busy} onClick={() => void reveal()}>
            <Folder size={14} aria-hidden="true" />
            Show in folder
          </button>
          <button type="button" aria-label="Close preview" onClick={onClose}>
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </header>
      {status === "loading" || busy ? (
        <div className="artifact-progress" role="progressbar" aria-label={busy ? "Saving" : "Opening"}>
          <span />
        </div>
      ) : null}
      <div className="artifact-body">
        {status === "loading" ? <p>Opening…</p> : null}
        {status === "error" ? (
          <p>Couldn’t open this file. Download it from the card and try again.</p>
        ) : null}
        {status === "ready" && kind === "image" && url ? (
          <img src={url} alt={file.name} style={{ width: `${Math.round(zoom * 100)}%` }} />
        ) : null}
        {status === "ready" && kind === "pdf" && url ? (
          <iframe title={file.name} src={url} />
        ) : null}
        {status === "ready" && kind === "html" ? (
          <iframe title={file.name} sandbox="" srcDoc={text} />
        ) : null}
        {status === "ready" && kind === "text" && markdown ? (
          <AssistantMarkdown content={text} onError={onError} />
        ) : null}
        {status === "ready" && kind === "text" && !markdown ? <pre>{text}</pre> : null}
        {status === "ready" && kind === "binary" ? (
          <p>This file doesn’t preview here. Save it to Downloads to open it on your computer.</p>
        ) : null}
        {status === "ready" && kind === "pdf" && !url ? (
          <p>PDF preview needs the file from the agent. Use Download to save it.</p>
        ) : null}
      </div>
    </aside>
  );
}
