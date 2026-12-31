import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bootstrapNightMail,
  clearNightMailSession,
  getNightMailState,
} from "../../design/night-mail-preference.ts";
import {
  type InspectorControl,
  type InspectorTab,
  InspectorTabs,
  type InspectorTabsProps,
  inspectorSteps,
  latestPcSnapshot,
} from "./index.ts";

const JPEG = "/9j/4AAQSkZJRgABAQAAAQABAAD/2w==";

function control(overrides: Partial<InspectorControl> = {}): InspectorControl {
  return {
    running: true,
    action: "Reading invoice INV-085",
    onPause: vi.fn(),
    onTakeOver: vi.fn(),
    onResume: vi.fn(),
    onStop: vi.fn(),
    ...overrides,
  };
}

function Harness(props: Partial<InspectorTabsProps>) {
  const [tab, setTab] = useState<InspectorTab>(props.tab ?? "screen");
  return (
    <InspectorTabs
      destination="vm"
      control={control()}
      vm={{ live: true, stream: <canvas data-testid="vm-stream" /> }}
      pc={{ snapshot: { image: JPEG, capturedAt: "2026-12-29T10:00:00.000Z", redacted: true } }}
      steps={[]}
      files={<p>File library</p>}
      {...props}
      tab={tab}
      onTabChange={setTab}
    />
  );
}

afterEach(() => clearNightMailSession());

describe("inspector tabs", () => {
  it("switches between Screen, Steps and Files with pointer and keyboard", () => {
    render(<Harness />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Screen", "Steps", "Files"]);
    expect(screen.getByTestId("vm-stream")).toBeVisible();

    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(screen.getByText("File library")).toBeInTheDocument();
    expect(screen.getByTestId("vm-stream")).not.toBeVisible();

    fireEvent.keyDown(screen.getByRole("tab", { name: "Files" }), { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Screen" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Screen" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("tab", { name: "Screen" }), { key: "End" });
    expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
  });

  it("shows only the active destination", () => {
    const view = render(<Harness destination="vm" />);
    expect(screen.getByText("Live VM stream")).toBeInTheDocument();
    expect(screen.queryByText("Redacted PC snapshot")).toBeNull();

    view.rerender(<Harness destination="host" />);
    expect(screen.queryByTestId("vm-stream")).toBeNull();
    expect(screen.getByText("Redacted PC snapshot")).toBeInTheDocument();
    expect(document.querySelector("time")).toHaveAttribute("dateTime", "2026-12-29T10:00:00.000Z");
    expect(screen.getByRole("img", { name: /Redacted snapshot of this PC/ })).toBeInTheDocument();

    view.rerender(<Harness destination="chat" />);
    expect(screen.queryByText("Redacted PC snapshot")).toBeNull();
    expect(screen.queryByTestId("vm-stream")).toBeNull();
  });

  it("never shows an unredacted or withheld PC snapshot", () => {
    const view = render(
      <Harness
        destination="host"
        pc={{ snapshot: { image: JPEG, capturedAt: "2026-12-29T10:00:00.000Z", redacted: false } }}
      />,
    );
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("This snapshot is unavailable.")).toBeInTheDocument();

    view.rerender(
      <Harness
        destination="host"
        pc={{
          withheld: true,
          snapshot: { image: JPEG, capturedAt: "2026-12-29T10:00:00.000Z", redacted: true },
        }}
      />,
    );
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText(/Snapshot hidden/)).toBeInTheDocument();
  });

  it("keeps destination, ownership and Stop available on every tab", () => {
    const controls = control({ owner: "user" });
    render(<Harness destination="host" control={controls} tab="files" />);
    const strip = screen.getByTestId("working-strip");
    expect(strip).toHaveTextContent("You have control · Automation paused");
    expect(strip).toHaveTextContent("On My PC");
    fireEvent.click(within(strip).getByRole("button", { name: "Stop" }));
    expect(controls.onStop).toHaveBeenCalledOnce();
  });

  it("shows the signal line only while the bot has control", () => {
    const view = render(<Harness />);
    expect(screen.getByTestId("inspector-signal")).toHaveTextContent("Reading invoice INV-085");
    view.rerender(<Harness control={control({ owner: "user" })} />);
    expect(screen.queryByTestId("inspector-signal")).toBeNull();
  });

  it("reveals evidence and verification for a selected step", () => {
    const steps = inspectorSteps([
      { id: "u", role: "user", content: "Find INV-085" },
      {
        id: "t1",
        role: "tool",
        toolName: "Computer result",
        content: '{"ok":true,"verified":true,"summary":"Opened INV-085"}',
        thumbnail: JPEG,
        createdAt: "2026-12-29T10:00:00.000Z",
      },
    ]);
    render(<Harness tab="steps" steps={steps} />);
    expect(screen.queryByTestId("inspector-step-detail")).toBeNull();
    fireEvent.click(screen.getByRole("button", { expanded: false }));
    const detail = screen.getByTestId("inspector-step-detail");
    expect(within(detail).getByRole("img")).toBeInTheDocument();
    expect(detail).toHaveTextContent("Verified");
    expect(screen.queryByTestId("inspector-pro")).toBeNull();
  });

  it("labels expired evidence and offers Pro details on demand", () => {
    render(
      <Harness
        tab="steps"
        steps={[
          { id: "s", title: "Opened row", state: "done", evidence: { id: "e", status: "expired" } },
        ]}
        pro={{ provider: "anthropic", fallback: ["openai"], latencyMs: 420 }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Opened row/ }));
    expect(screen.getByTestId("inspector-step-detail")).toHaveTextContent(
      "This evidence has expired.",
    );
    expect(screen.getByTestId("inspector-step-detail")).toHaveTextContent("Not verified");
    const pro = screen.getByTestId("inspector-pro");
    expect(pro).not.toHaveAttribute("open");
    expect(pro).toHaveTextContent("420 ms");
    expect(pro).toHaveTextContent("Not recorded");
  });

  it("resizes the inspector under night mail", () => {
    const map = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        get length() {
          return map.size;
        },
        key: (index: number) => [...map.keys()][index] ?? null,
        getItem: (key: string) => map.get(key) ?? null,
        setItem: (key: string, value: string) => void map.set(key, value),
      },
    });
    bootstrapNightMail();
    render(<Harness />);
    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize inspector" }), {
      key: "ArrowLeft",
    });
    expect(getNightMailState().preference.inspectorWidth).toBe(376);
  });
});

describe("inspector model", () => {
  it("picks the newest PC capture", () => {
    const snapshot = latestPcSnapshot([
      {
        id: "a",
        at: "2026-12-29T09:00:00.000Z",
        action: "look",
        summary: "Old",
        ok: true,
        thumbnail: JPEG,
      },
      {
        id: "b",
        at: "2026-12-29T10:00:00.000Z",
        action: "look",
        summary: "New",
        ok: true,
        thumbnail: JPEG,
      },
      { id: "c", at: "2026-12-29T11:00:00.000Z", action: "type", summary: "None", ok: true },
    ]);
    expect(snapshot).toMatchObject({ label: "New", redacted: true });
    expect(latestPcSnapshot([])).toBeNull();
  });

  it("builds steps for the latest turn without raw payloads", () => {
    const steps = inspectorSteps(
      [
        { id: "old", role: "tool", toolName: "Computer", content: "old" },
        { id: "u", role: "user", content: "Go" },
        {
          id: "t",
          role: "tool",
          toolName: "Computer",
          content: '{"action":"click","query":"Save"}',
        },
        {
          id: "f",
          role: "tool",
          toolName: "Computer result",
          content: '{"ok":false,"error":"nope"}',
        },
      ],
      { running: true, current: "Reading" },
    );
    expect(steps.map((step) => step.id)).toEqual(["t", "f", "current-step"]);
    expect(steps[0]?.title).not.toContain("{");
    expect(steps[1]?.state).toBe("failed");
    expect(steps[2]?.state).toBe("running");
  });

  it("falls back to the plan", () => {
    const steps = inspectorSteps([], { plan: [{ id: "p", title: "Open app", state: "running" }] });
    expect(steps[0]).toMatchObject({ title: "Open app", state: "running" });
  });
});
