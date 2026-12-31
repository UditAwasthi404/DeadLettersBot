import { describe, expect, test } from "bun:test";
import { decideWhisperDownload, whisperDigestMatches } from "./whisper-download.ts";

const digest = "a".repeat(64);

describe("whisper download", () => {
  test("refuses a download without consent, https, or a pinned digest", () => {
    expect(decideWhisperDownload({ consented: false, url: "https://example.test/model", expectedSha256: digest }).ok).toBe(
      false,
    );
    expect(decideWhisperDownload({ consented: true, url: "http://example.test/model", expectedSha256: digest }).ok).toBe(
      false,
    );
    expect(decideWhisperDownload({ consented: true, url: "https://example.test/model", expectedSha256: "nope" }).ok).toBe(
      false,
    );
    expect(decideWhisperDownload({ consented: true, url: "https://example.test/model", expectedSha256: digest })).toEqual({
      ok: true,
    });
  });

  test("accepts only the pinned digest", () => {
    expect(whisperDigestMatches(digest, digest)).toBe(true);
    expect(whisperDigestMatches("b".repeat(64), digest)).toBe(false);
  });
});
