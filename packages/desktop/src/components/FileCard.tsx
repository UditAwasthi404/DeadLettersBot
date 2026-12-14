import { Button } from "@radix-ui/themes";
import { Download, FileText } from "../design/icons/index.ts";
import * as React from "react";
import { type ChatFileArtifact, formatFileSize } from "../file-artifact.ts";

type FileCardProps = {
  file: ChatFileArtifact;
  baseUrl: string;
  token: string;
  botId: string;
  onError: (error: unknown) => void;
};

export function FileCard({ file, baseUrl, token, botId, onError }: FileCardProps) {
  const [busy, setBusy] = React.useState(false);

  async function download() {
    if (busy || !botId || !baseUrl || !token) return;
    setBusy(true);
    try {
      const params = new URLSearchParams({
        name: file.name,
        mimeType: file.mimeType,
      });
      const data = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${encodeURIComponent(botId)}/attachments/${encodeURIComponent(file.attachmentId)}?${params}`,
        method: "GET",
      })) as { dataBase64?: string; name?: string; mimeType?: string };
      if (!data?.dataBase64) throw new Error("download failed");
      const binary = atob(data.dataBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], {
        type: data.mimeType || file.mimeType || "application/octet-stream",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = data.name || file.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2_000);
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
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
      <Button type="button" className="file-card-download" disabled={busy} onClick={() => void download()}>
        <Download size={14} aria-hidden="true" />
        {busy ? "Saving…" : "Download"}
      </Button>
    </article>
  );
}
