/**
 * Local Whisper weight download. Nothing is fetched until the user agrees.
 * A digest mismatch deletes the partial file and does not enable local mode.
 */

export interface WhisperDownloadRequest {
  consented: boolean;
  url: string;
  expectedSha256: string;
}

export type WhisperDownloadDecision =
  | { ok: true }
  | { ok: false; error: string };

const PINNED = /^[a-f0-9]{64}$/;

export function decideWhisperDownload(request: WhisperDownloadRequest): WhisperDownloadDecision {
  if (request.consented !== true) return { ok: false, error: "download needs consent" };
  if (!/^https:\/\//i.test(request.url)) return { ok: false, error: "download url must be https" };
  if (!PINNED.test(request.expectedSha256)) return { ok: false, error: "download digest is not pinned" };
  return { ok: true };
}

export function whisperDigestMatches(actual: string, expected: string): boolean {
  return PINNED.test(actual) && actual === expected;
}
