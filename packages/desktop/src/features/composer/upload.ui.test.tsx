import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Composer } from "./Composer.tsx";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderComposer() {
  return render(
    <Composer
      conversationId="c1"
      botId="bot-1"
      botName="Agent"
      connected
      token="token"
      baseUrl="http://127.0.0.1:8787"
      activeRun=""
      sendingPrompt={false}
      queuedFollowUp={null}
      composerSurface="chat"
      modelLabel="Default"
      mentionOptions={[]}
      lastUserText=""
      listening={false}
      voiceInterim=""
      voiceLevels={[]}
      onSurfaceChange={() => {}}
      onOpenModel={() => {}}
      onOpenAutomation={() => {}}
      onClearChat={() => {}}
      onSubmit={() => {}}
      onStop={() => {}}
      onQueueCancel={() => {}}
      onQueueSendNow={() => {}}
      onToggleVoice={() => {}}
      onError={() => {}}
    />,
  );
}

describe("composer uploads", () => {
  it("creates an optimistic preview and revokes it when the chip is removed", async () => {
    const created: string[] = [];
    const revoked: string[] = [];
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => {
        const url = `blob:preview-${created.length}`;
        created.push(url);
        return url;
      }),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn((url: string) => {
        revoked.push(url);
      }),
    });
    let resolveUpload: ((value: unknown) => void) | undefined;
    const upload = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveUpload = resolve;
        }),
    );
    Object.defineProperty(window, "agentOS", {
      configurable: true,
      value: {
        files: {
          upload,
          pathForFile: () => "/tmp/shot.png",
          cancelUpload: vi.fn(async () => {}),
        },
        apiRequest: vi.fn(),
      },
    });
    renderComposer();
    const file = new File(["png-bytes"], "shot.png", { type: "image/png" });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText("shot.png")).toBeInTheDocument();
    expect(created).toHaveLength(1);
    expect(screen.getByRole("progressbar", { name: "Uploading shot.png" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Upload cancelled")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove shot.png" }));
    expect(revoked).toContain(created[0]);
    resolveUpload?.({
      id: "att-1",
      name: "shot.png",
      mimeType: "image/png",
      sizeBytes: 9,
      uri: "acct/attachments/att-1",
    });
  });

  it("retries a failed upload and accepts clipboard files", async () => {
    const upload = vi.fn().mockRejectedValueOnce(new Error("network down")).mockResolvedValueOnce({
      id: "att-2",
      name: "notes.txt",
      mimeType: "text/plain",
      sizeBytes: 5,
      uri: "acct/attachments/att-2",
    });
    Object.defineProperty(window, "agentOS", {
      configurable: true,
      value: {
        files: { upload, pathForFile: () => "", cancelUpload: vi.fn(async () => {}) },
        apiRequest: vi.fn(),
      },
    });
    renderComposer();
    const file = new File(["hello"], "notes.txt", { type: "text/plain" });
    fireEvent.paste(screen.getByLabelText("Message Agent"), {
      clipboardData: {
        files: [file],
        items: [{ kind: "file", getAsFile: () => file }],
        types: ["Files"],
        getData: () => "",
      },
    });
    expect(await screen.findByText("notes.txt")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Retry" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument(),
    );
  });
});
