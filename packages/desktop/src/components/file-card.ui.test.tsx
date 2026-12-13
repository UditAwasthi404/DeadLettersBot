import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileCard } from "./FileCard.tsx";

afterEach(() => {
  cleanup();
});

describe("FileCard", () => {
  it("requests the attachment download payload", async () => {
    const request = vi.fn().mockResolvedValue({
      dataBase64: btoa("hello file"),
      name: "jvm_vs_jre.txt",
      mimeType: "text/plain",
    });
    Object.defineProperty(window, "agentOS", {
      configurable: true,
      value: { apiRequest: request },
    });
    if (!URL.createObjectURL) {
      Object.defineProperty(URL, "createObjectURL", {
        configurable: true,
        value: () => "blob:test",
      });
    }
    if (!URL.revokeObjectURL) {
      Object.defineProperty(URL, "revokeObjectURL", {
        configurable: true,
        value: () => {},
      });
    }

    render(
      <FileCard
        file={{
          name: "jvm_vs_jre.txt",
          path: "/home/agent/jvm_vs_jre.txt",
          sizeBytes: 10,
          mimeType: "text/plain",
          attachmentId: "22222222-2222-2222-2222-222222222222",
        }}
        baseUrl="http://127.0.0.1:8787"
        token="tok"
        botId="11111111-1111-1111-1111-111111111111"
        onError={() => {}}
      />,
    );

    expect(screen.getByText("jvm_vs_jre.txt")).toBeTruthy();
    expect(screen.getByRole("button", { name: /download/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /download/i }));
    await waitFor(() => expect(request).toHaveBeenCalled());
    expect(String(request.mock.calls[0]?.[0]?.path)).toContain(
      "/v1/bots/11111111-1111-1111-1111-111111111111/attachments/22222222-2222-2222-2222-222222222222",
    );
  });
});
