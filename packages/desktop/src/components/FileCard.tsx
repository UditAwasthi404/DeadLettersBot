import { Download, FileText, Folder } from "../design/icons/index.ts";
import * as React from "react";
import {
  fetchAttachment,
  revealSavedFile,
  saveAttachmentLocally,
  savedMessage,
} from "../attachment-client.ts";
import { type ChatFileArtifact, formatFileSize } from "../file-artifact.ts";

type FileCardProps = {
  file: ChatFileArtifact;
  baseUrl: string;
  token: string;
  botId: string;
  onOpen?: (file: ChatFileArtifact) => void;
  onNotice?: (message: string) => void;
  onError: (error: unknown) => void;
};

export function FileCard({ file, baseUrl, token, botId, onOpen, onNotice, onError }: FileCardProps) {
  const [busy, setBusy] = React.useState(false);
  const [savedPath, setSavedPath] = React.useState("");

  async function download() {
    if (busy || !botId || !baseUrl || !token) return;
    setBusy(true);
    try {
      const data = await fetchAttachment({ baseUrl, token, botId, file });
      const saved = await saveAttachmentLocally(data);
      if (saved.path) setSavedPath(saved.path);
      onNotice?.(savedMessage(saved.where));
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }

  async function reveal() {
    try {
      let path = savedPath;
      if (!path) {
        if (busy || !botId || !baseUrl || !token) return;
        setBusy(true);
        const data = await fetchAttachment({ baseUrl, token, botId, file });
        const saved = await saveAttachmentLocally(data);
        path = saved.path ?? "";
        if (path) setSavedPath(path);
        onNotice?.(savedMessage(saved.where));
        setBusy(false);
      }
      if (!path) {
        onNotice?.("Show in folder works in the desktop app.");
        return;
      }
      await revealSavedFile(path);
    } catch (error) {
      setBusy(false);
      onError(error);
    }
  }

  return (
    <article className="file-card" aria-label={`File ${file.name}`}>
      <div className="file-card-icon" aria-hidden="true">
        <FileText size={18} />
      </div>
      <div className="file-card-body">
        <div className="file-card-name">{file.name}</div>
        <div className="file-card-meta">
          {formatFileSize(file.sizeBytes)}
          {file.path ? ` · ${file.path}` : ""}
        </div>
      </div>
      <div className="file-card-actions">
        <button type="button" onClick={() => onOpen?.(file)}>
          Open
        </button>
        <button type="button" className="file-card-download" disabled={busy} onClick={() => void download()}>
          <Download size={14} aria-hidden="true" />
          {busy ? "Saving…" : "Download"}
        </button>
        <button type="button" disabled={busy} onClick={() => void reveal()}>
          <Folder size={14} aria-hidden="true" />
          Show in folder
        </button>
      </div>
    </article>
  );
}
