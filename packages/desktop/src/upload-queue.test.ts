import { describe, expect, test } from "bun:test";
import { type UploadJob, type UploadProgressEvent, createUploadQueue } from "./upload-queue.ts";

function job(id: string): UploadJob {
  return { id, name: `${id}.txt`, mimeType: "text/plain", sizeBytes: 8 };
}

describe("upload queue", () => {
  test("caps parallel uploads and reports progress", async () => {
    const events: UploadProgressEvent[] = [];
    let inflight = 0;
    let peak = 0;
    const queue = createUploadQueue({
      concurrency: 2,
      onChange: (event) => events.push(event),
      run: async (entry, _signal, onProgress) => {
        inflight += 1;
        peak = Math.max(peak, inflight);
        onProgress(4, 8);
        await new Promise((resolve) => setTimeout(resolve, 20));
        inflight -= 1;
        return {
          id: entry.id,
          name: entry.name,
          mimeType: entry.mimeType,
          sizeBytes: entry.sizeBytes,
          uri: `mem/${entry.id}`,
        };
      },
    });
    queue.enqueue(job("a"));
    queue.enqueue(job("b"));
    queue.enqueue(job("c"));
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(peak).toBeLessThanOrEqual(2);
    expect(events.some((event) => event.status === "ready" && event.id === "c")).toBe(true);
    expect(events.some((event) => event.loaded === 4)).toBe(true);
  });

  test("cancels and retries a failed upload", async () => {
    let attempts = 0;
    const queue = createUploadQueue({
      concurrency: 1,
      run: async (entry, signal) => {
        attempts += 1;
        if (attempts === 1) {
          await new Promise((resolve, reject) => {
            const timer = setTimeout(resolve, 40);
            signal.addEventListener("abort", () => {
              clearTimeout(timer);
              reject(new Error("aborted"));
            });
          });
        }
        if (attempts === 2) throw new Error("network down");
        return {
          id: entry.id,
          name: entry.name,
          mimeType: entry.mimeType,
          sizeBytes: entry.sizeBytes,
          uri: `mem/${entry.id}`,
        };
      },
    });
    queue.enqueue(job("retry-me"));
    queue.cancel("retry-me");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(queue.get("retry-me")?.status).toBe("cancelled");
    queue.retry("retry-me");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(queue.get("retry-me")?.status).toBe("error");
    queue.retry("retry-me");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(queue.get("retry-me")?.status).toBe("ready");
  });
});
