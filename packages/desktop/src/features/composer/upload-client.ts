import { bytesToBase64Async, nativeFilePath } from "../../upload-queue.ts";
import type { UploadJob, UploadJobResult } from "../../upload-queue.ts";

async function readFileBytes(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === "function") return file.arrayBuffer();
  return new Response(file).arrayBuffer();
}

export async function uploadComposerFile(input: {
  job: UploadJob;
  botId: string;
  baseUrl: string;
  token: string;
  signal: AbortSignal;
  onProgress: (loaded: number, total: number) => void;
}): Promise<UploadJobResult> {
  const { job, botId, baseUrl, token, signal, onProgress } = input;
  if (signal.aborted) throw new Error("upload cancelled");
  const upload = window.agentOS.files?.upload;
  if (upload) {
    const nativePath =
      job.path ||
      (job.file ? window.agentOS.files?.pathForFile?.(job.file) || nativeFilePath(job.file) : "");
    const bytes = nativePath
      ? undefined
      : (job.bytes ?? (job.file ? await readFileBytes(job.file) : undefined));
    if (!nativePath && !bytes) throw new Error("missing file bytes");
    const stop = () => {
      void window.agentOS.files?.cancelUpload?.(job.id);
    };
    signal.addEventListener("abort", stop, { once: true });
    try {
      onProgress(Math.round(job.sizeBytes * 0.08), job.sizeBytes);
      const stored = await upload({
        id: job.id,
        botId,
        baseUrl,
        token,
        name: job.name,
        mimeType: job.mimeType,
        sizeBytes: job.sizeBytes,
        path: nativePath || undefined,
        bytes,
      });
      onProgress(job.sizeBytes, job.sizeBytes);
      return stored;
    } finally {
      signal.removeEventListener("abort", stop);
    }
  }

  const file = job.file;
  if (!file) throw new Error("missing file");
  onProgress(Math.round(file.size * 0.2), file.size);
  const buffer = new Uint8Array(await readFileBytes(file));
  if (signal.aborted) throw new Error("upload cancelled");
  onProgress(Math.round(file.size * 0.55), file.size);
  const dataBase64 = await bytesToBase64Async(buffer);
  if (signal.aborted) throw new Error("upload cancelled");
  onProgress(Math.round(file.size * 0.8), file.size);
  const stored = (await window.agentOS.apiRequest({
    baseUrl,
    token,
    path: `/v1/bots/${botId}/attachments`,
    method: "POST",
    body: {
      name: job.name,
      mimeType: job.mimeType,
      dataBase64,
    },
  })) as UploadJobResult;
  onProgress(file.size, file.size);
  return stored;
}
