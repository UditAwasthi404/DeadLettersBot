import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileLibrary } from "./FileLibrary.tsx";

afterEach(() => {
  vi.unstubAllGlobals();
});

function mockLibrary(files: Array<Record<string, unknown>>) {
  const store = [...files];
  const library = {
    list: vi.fn(async () => store.filter((file) => !file.deletedAt)),
    ingest: vi.fn(async () => store),
    rename: vi.fn(async (id: string, name: string) => {
      const row = store.find((file) => file.id === id);
      if (row) row.name = name;
      return row ?? null;
    }),
    delete: vi.fn(async (id: string) => {
      const row = store.find((file) => file.id === id);
      if (row) row.deletedAt = new Date().toISOString();
      return row ?? null;
    }),
    restore: vi.fn(async (id: string) => {
      const row = store.find((file) => file.id === id);
      if (row) row.deletedAt = null;
      return row ?? null;
    }),
    preview: vi.fn(async (id: string) => {
      const row = store.find((file) => file.id === id);
      return {
        kind: "text",
        mimeType: "text/plain",
        name: String(row?.name ?? "file"),
        text: "hello library",
      };
    }),
    reveal: vi.fn(async () => {}),
    open: vi.fn(async () => {}),
  };
  Object.defineProperty(window, "agentOS", {
    configurable: true,
    value: { files: { library } },
  });
  if (!globalThis.IntersectionObserver) {
    class FakeObserver {
      observe() {}
      disconnect() {}
      unobserve() {}
    }
    Object.defineProperty(globalThis, "IntersectionObserver", {
      configurable: true,
      value: FakeObserver,
    });
  }
  return library;
}

const sample = [
  {
    id: "img-1",
    name: "shot.png",
    path: "/shot.png",
    mimeType: "image/png",
    sizeBytes: 2048,
    createdAt: "2026-12-28T10:00:00.000Z",
    updatedAt: "2026-12-28T10:00:00.000Z",
    source: "upload",
    attachmentId: "11111111-1111-1111-1111-111111111111",
    uri: "acct/attachments/11111111-1111-1111-1111-111111111111",
    folder: "Uploads",
  },
  {
    id: "doc-1",
    name: "notes.md",
    path: "/notes.md",
    mimeType: "text/markdown",
    sizeBytes: 120,
    createdAt: "2026-12-28T10:00:00.000Z",
    updatedAt: "2026-12-28T11:00:00.000Z",
    source: "agent",
    attachmentId: "22222222-2222-2222-2222-222222222222",
    uri: "acct/attachments/22222222-2222-2222-2222-222222222222",
    folder: "Agent files",
  },
];

describe("file library panel", () => {
  it("searches, filters, renames, deletes, and attaches through mocked IPC", async () => {
    const library = mockLibrary(sample.map((file) => ({ ...file })));
    const onAttach = vi.fn();
    render(
      <FileLibrary
        botId="bot-1"
        baseUrl="http://127.0.0.1:8787"
        token="token"
        onAttach={onAttach}
      />,
    );
    expect(await screen.findByText("notes.md")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Search files"), { target: { value: "shot" } });
    expect(screen.getByText("shot.png")).toBeInTheDocument();
    expect(screen.queryByText("notes.md")).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Search files"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("tab", { name: "Docs" }));
    expect(await screen.findByText("notes.md")).toBeInTheDocument();
    expect(screen.queryByText("shot.png")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "All" }));
    fireEvent.click(screen.getByRole("button", { name: "Rename notes.md" }));
    fireEvent.change(screen.getByLabelText("New name for notes.md"), {
      target: { value: "brief.md" },
    });
    fireEvent.keyDown(screen.getByLabelText("New name for notes.md"), { key: "Enter" });
    await waitFor(() => expect(library.rename).toHaveBeenCalledWith("doc-1", "brief.md"));
    fireEvent.click(screen.getByRole("button", { name: "Attach shot.png" }));
    expect(onAttach).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete shot.png" }));
    await waitFor(() => expect(library.delete).toHaveBeenCalledWith("img-1"));
    expect(await screen.findByText("Deleted shot.png")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(library.restore).toHaveBeenCalledWith("img-1"));
  });

  it("windows a large library instead of mounting every row", async () => {
    const files = Array.from({ length: 220 }, (_, index) => ({
      id: `file-${index}`,
      name: `file-${index}.txt`,
      path: `/file-${index}.txt`,
      mimeType: "text/plain",
      sizeBytes: 12,
      createdAt: "2026-12-28T10:00:00.000Z",
      updatedAt: "2026-12-28T10:00:00.000Z",
      source: "upload",
    }));
    mockLibrary(files);
    render(
      <FileLibrary
        botId="bot-1"
        baseUrl="http://127.0.0.1:8787"
        token="token"
        onAttach={() => {}}
      />,
    );
    expect(await screen.findByText("file-0.txt")).toBeInTheDocument();
    expect(screen.queryByText("file-200.txt")).not.toBeInTheDocument();
    expect(screen.getAllByRole("article").length).toBeLessThan(80);
  });
});
