import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryPanel } from "./MemoryPanel.tsx";
import { RoutinesPanel } from "./RoutinesPanel.tsx";
import { SkillsPanel } from "./SkillsPanel.tsx";

afterEach(() => {
  vi.unstubAllGlobals();
});

function mockAgentOS() {
  const skills = [
    {
      id: "skill-1",
      name: "Open inbox",
      description: "Open the morning inbox",
      parameters: [{ name: "query", description: "Search query" }],
    },
  ];
  const routines = [
    {
      id: "routine-1",
      name: "Weekday check",
      enabled: true,
      trigger: { phrase: "every weekday at 9am" },
    },
  ];
  const memory = [
    { id: "mem-1", layer: "semantic", content: "Prefers short replies", tags: [], pinned: false },
    {
      id: "mem-2",
      layer: "procedural",
      content: "Sign in on example.com",
      tags: [],
      pinned: false,
    },
  ];
  const agentOS = {
    skills: {
      list: vi.fn(async () => skills),
      run: vi.fn(async () => ({ ok: true })),
      delete: vi.fn(async () => true),
    },
    routines: {
      list: vi.fn(async () => routines),
      parseSchedule: vi.fn(async () => ({ ok: true, summary: "Every weekday at 9:00" })),
      save: vi.fn(async () => ({ id: "routine-2" })),
      update: vi.fn(async () => routines[0]),
      history: vi.fn(async () => [
        { id: "run-1", status: "queued", startedAt: "2026-12-28T09:00:00.000Z" },
      ]),
      delete: vi.fn(async () => true),
    },
    memory: {
      list: vi.fn(async (layer?: string) =>
        layer ? memory.filter((row) => row.layer === layer) : memory,
      ),
      delete: vi.fn(async () => true),
    },
  };
  Object.defineProperty(window, "agentOS", { value: agentOS, configurable: true });
  return agentOS;
}

describe("skills routines memory panels", () => {
  it("lists, inspects, runs, and deletes skills through IPC", async () => {
    const agentOS = mockAgentOS();
    render(<SkillsPanel />);
    expect(await screen.findByText("Open inbox")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Inspect parameters" }));
    expect(screen.getByLabelText("query")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(agentOS.skills.run).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(agentOS.skills.delete).toHaveBeenCalledWith("skill-1"));
  });

  it("creates a plain-English routine and shows history", async () => {
    const agentOS = mockAgentOS();
    render(<RoutinesPanel />);
    expect(await screen.findByText("Weekday check")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Routine prompt"), {
      target: { value: "Check the morning inbox" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create routine" }));
    await waitFor(() => expect(agentOS.routines.save).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Disable" }));
    await waitFor(() => expect(agentOS.routines.update).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Run history" }));
    expect(await screen.findByText(/queued/)).toBeInTheDocument();
  });

  it("inspects and deletes semantic and procedural memories", async () => {
    const agentOS = mockAgentOS();
    render(<MemoryPanel />);
    expect(await screen.findByText("Prefers short replies")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "procedural" }));
    expect(await screen.findByText("Sign in on example.com")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(agentOS.memory.delete).toHaveBeenCalled());
  });
});
