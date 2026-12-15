import { bytesFromBase64, safeDownloadName } from "./artifact-files.ts";
import type { ChatFileArtifact } from "./file-artifact.ts";

export type AttachmentPayload = {
  dataBase64: string;
  name: string;
  mimeType: string;
};

export async function fetchAttachment(input: {
  baseUrl: string;
  token: string;
  botId: string;
  file: ChatFileArtifact;
}): Promise<AttachmentPayload> {
  const params = new URLSearchParams({
    name: input.file.name,
    mimeType: input.file.mimeType,
  });
  const data = (await window.agentOS.apiRequest({
    baseUrl: input.baseUrl,
    token: input.token,
    path: `/v1/bots/${encodeURIComponent(input.botId)}/attachments/${encodeURIComponent(input.file.attachmentId)}?${params}`,
    method: "GET",
  })) as { dataBase64?: string; name?: string; mimeType?: string };
  if (!data?.dataBase64) throw new Error("download failed");
  return {
    dataBase64: data.dataBase64,
    name: data.name || input.file.name,
    mimeType: data.mimeType || input.file.mimeType || "application/octet-stream",
  };
}

export async function saveAttachmentLocally(
  payload: AttachmentPayload,
): Promise<{ path?: string; where: "downloads" | "browser" }> {
  const save = window.agentOS.files?.save;
  if (save) {
    const saved = await save({ name: payload.name, dataBase64: payload.dataBase64 });
    return { path: saved.path, where: "downloads" };
  }
  const bytes = bytesFromBase64(payload.dataBase64);
  const blob = new Blob([bytes], { type: payload.mimeType || "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = safeDownloadName(payload.name);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2_000);
  return { where: "browser" };
}

export function savedMessage(where: "downloads" | "browser"): string {
  return where === "downloads" ? "Saved to Downloads" : "Download started";
}

export async function revealSavedFile(path: string): Promise<void> {
  const reveal = window.agentOS.files?.reveal;
  if (!reveal) throw new Error("Show in folder is available in the desktop app");
  await reveal(path);
}
