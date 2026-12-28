export const UPLOAD_CONCURRENCY = 3;

export type UploadJobStatus = "queued" | "uploading" | "ready" | "error" | "cancelled";

export type UploadJobResult = {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  uri: string;
};

export type UploadJob = {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  file?: File;
  path?: string;
  bytes?: ArrayBuffer;
};

export type UploadProgressEvent = {
  id: string;
  loaded: number;
  total: number;
  status: UploadJobStatus;
  error?: string;
  result?: UploadJobResult;
};

export type UploadRunner = (
  job: UploadJob,
  signal: AbortSignal,
  onProgress: (loaded: number, total: number) => void,
) => Promise<UploadJobResult>;

type QueueEntry = {
  job: UploadJob;
  status: UploadJobStatus;
  loaded: number;
  error?: string;
  result?: UploadJobResult;
  controller?: AbortController;
};

export function createUploadQueue(options: {
  concurrency?: number;
  run: UploadRunner;
  onChange?: (event: UploadProgressEvent) => void;
}) {
  const concurrency = Math.max(1, options.concurrency ?? UPLOAD_CONCURRENCY);
  const entries = new Map<string, QueueEntry>();
  const waiting: string[] = [];
  let active = 0;

  function emit(entry: QueueEntry) {
    options.onChange?.({
      id: entry.job.id,
      loaded: entry.loaded,
      total: entry.job.sizeBytes,
      status: entry.status,
      error: entry.error,
      result: entry.result,
    });
  }

  async function pump() {
    while (active < concurrency && waiting.length) {
      const id = waiting.shift();
      if (!id) return;
      const entry = entries.get(id);
      if (!entry || entry.status === "cancelled") continue;
      active += 1;
      entry.status = "uploading";
      entry.controller = new AbortController();
      emit(entry);
      void options
        .run(entry.job, entry.controller.signal, (loaded, total) => {
          if (entry.status !== "uploading") return;
          entry.loaded = loaded;
          if (total > 0) entry.job.sizeBytes = total;
          emit(entry);
        })
        .then((result) => {
          if (entry.status === "cancelled") return;
          entry.status = "ready";
          entry.loaded = entry.job.sizeBytes;
          entry.result = result;
          entry.error = undefined;
          emit(entry);
        })
        .catch((err: unknown) => {
          if (entry.status === "cancelled" || entry.controller?.signal.aborted) {
            entry.status = "cancelled";
            emit(entry);
            return;
          }
          entry.status = "error";
          entry.error = err instanceof Error ? err.message : String(err);
          emit(entry);
        })
        .finally(() => {
          active = Math.max(0, active - 1);
          void pump();
        });
    }
  }

  return {
    enqueue(job: UploadJob) {
      const existing = entries.get(job.id);
      if (existing && (existing.status === "queued" || existing.status === "uploading")) return;
      const entry: QueueEntry = {
        job,
        status: "queued",
        loaded: 0,
      };
      entries.set(job.id, entry);
      waiting.push(job.id);
      emit(entry);
      void pump();
    },
    cancel(id: string) {
      const entry = entries.get(id);
      if (!entry) return;
      if (entry.status === "ready") return;
      entry.status = "cancelled";
      entry.controller?.abort();
      const index = waiting.indexOf(id);
      if (index >= 0) waiting.splice(index, 1);
      emit(entry);
    },
    retry(id: string) {
      const entry = entries.get(id);
      if (!entry) return;
      if (entry.status !== "error" && entry.status !== "cancelled") return;
      entry.status = "queued";
      entry.loaded = 0;
      entry.error = undefined;
      entry.result = undefined;
      waiting.push(id);
      emit(entry);
      void pump();
    },
    get(id: string) {
      return entries.get(id);
    },
    activeCount() {
      return active;
    },
    waitingCount() {
      return waiting.length;
    },
  };
}

export async function bytesToBase64Async(bytes: Uint8Array): Promise<string> {
  let binary = "";
  const chunk = 0x2000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
    if (offset > 0 && offset % (chunk * 32) === 0) {
      await Promise.resolve();
    }
  }
  return btoa(binary);
}

export function nativeFilePath(file: File): string {
  const withPath = file as File & { path?: string };
  return typeof withPath.path === "string" ? withPath.path : "";
}
