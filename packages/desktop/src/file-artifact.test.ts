import { describe, expect, test } from "bun:test";
import { formatFileSize, isFileWriteTool, parseChatFileArtifact } from "./file-artifact.ts";

describe("file-artifact", () => {
  test("parses live and history-shaped WriteFile payloads", () => {
    const id = "22222222-2222-2222-2222-222222222222";
    const payload = {
      ok: true,
      path: "/home/agent/jvm_vs_jre.txt",
      name: "jvm_vs_jre.txt",
      sizeBytes: 42,
      mimeType: "text/plain",
      attachmentId: id,
      uri: `acct/attachments/${id}`,
    };
    expect(parseChatFileArtifact(payload)).toEqual({
      name: "jvm_vs_jre.txt",
      path: "/home/agent/jvm_vs_jre.txt",
      sizeBytes: 42,
      mimeType: "text/plain",
      attachmentId: id,
    });
    expect(parseChatFileArtifact(`WriteFile: ${JSON.stringify(payload)}`)?.attachmentId).toBe(id);
    expect(parseChatFileArtifact({ ok: true, name: "x.txt" })).toBeNull();
  });

  test("detects write tools and formats sizes", () => {
    expect(isFileWriteTool("WriteFile")).toBe(true);
    expect(isFileWriteTool("WriteFile result")).toBe(true);
    expect(isFileWriteTool("AppendFile")).toBe(true);
    expect(isFileWriteTool("Computer")).toBe(false);
    expect(formatFileSize(42)).toBe("42 B");
    expect(formatFileSize(2048)).toBe("2.0 KB");
  });
});
