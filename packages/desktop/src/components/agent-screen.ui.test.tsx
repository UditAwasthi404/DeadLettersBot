import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertContained16x9,
  containRect,
  mapPointToFrame,
} from "../screen-fit.ts";
import { AgentScreen } from "./AgentScreen.tsx";

class ResizeObserverStub {
  private readonly callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }
  observe(target: Element) {
    const rect = target.getBoundingClientRect();
    this.callback(
      [
        {
          target,
          contentRect: rect,
          borderBoxSize: [],
          contentBoxSize: [],
          devicePixelContentBoxSize: [],
        } as ResizeObserverEntry,
      ],
      this,
    );
  }
  unobserve() {}
  disconnect() {}
}

function Harness({
  width,
  height,
  interactive = false,
}: {
  width: number;
  height: number;
  interactive?: boolean;
}) {
  const [mode, setMode] = useState<"view" | "control">(interactive ? "control" : "view");
  return (
    <div style={{ width, height, position: "relative" }}>
      <AgentScreen
        presentation="fullscreen"
        mode={mode}
        phase="live"
        botName="Ada"
        status="Browsing"
        error=""
        interactive={mode === "control"}
        canvasRef={(node) => {
          if (!node) return;
          if (node.width !== 1920) node.width = 1920;
          if (node.height !== 1080) node.height = 1080;
        }}
        onRetry={() => {}}
        onClose={() => {}}
        onSetMode={setMode}
        onReturnControl={() => {}}
        onPresentationChange={() => {}}
      />
    </div>
  );
}

describe("AgentScreen contain fit", () => {
  const originalRO = globalThis.ResizeObserver;

  afterEach(() => {
    globalThis.ResizeObserver = originalRO;
  });

  it("renders Watching / Take control chrome and keeps a 16:9 frame inside the stage", async () => {
    globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
    const sizes = [
      { w: 1024, h: 576 },
      { w: 1440, h: 900 },
      { w: 1920, h: 1080 },
    ];

    for (const size of sizes) {
      const stageRect = { x: 0, y: 0, width: size.w, height: size.h, top: 0, left: 0, bottom: size.h, right: size.w };
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
        this: HTMLElement,
      ) {
        if (this.dataset.testid === "agent-desktop-stage" || this.classList.contains("agent-desktop-stage")) {
          return stageRect as DOMRect;
        }
        if (this.dataset.testid === "agent-screen-canvas" || this.classList.contains("agent-screen-canvas")) {
          const fit = containRect(size.w, size.h, 1920, 1080);
          return {
            x: fit.x,
            y: fit.y,
            left: fit.x,
            top: fit.y,
            width: fit.width,
            height: fit.height,
            right: fit.x + fit.width,
            bottom: fit.y + fit.height,
          } as DOMRect;
        }
        return stageRect as DOMRect;
      });

      const { unmount, container } = render(<Harness width={size.w} height={size.h} />);
      expect(screen.getByText("Watching")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Take control" })).toBeInTheDocument();

      await waitFor(() => {
        const root = container.querySelector(".agent-screen") as HTMLElement;
        expect(Number(root.dataset.fitWidth)).toBeGreaterThan(0);
      });

      const root = container.querySelector(".agent-screen") as HTMLElement;
      const fitW = Number(root.dataset.fitWidth);
      const fitH = Number(root.dataset.fitHeight);
      const fit = {
        x: (size.w - fitW) / 2,
        y: (size.h - fitH) / 2,
        width: fitW,
        height: fitH,
        scale: fitW / 1920,
      };
      expect(assertContained16x9(fit, size.w, size.h)).toBe(true);

      const mapped = mapPointToFrame(
        fit.x + fit.width - 0.5,
        fit.y + fit.height - 0.5,
        { left: fit.x, top: fit.y, width: fit.width, height: fit.height },
        1920,
        1080,
      );
      expect(Math.round(mapped!.x)).toBe(1919);
      expect(Math.round(mapped!.y)).toBe(1079);

      unmount();
      vi.restoreAllMocks();
    }
  });

  it("stage chrome is a picture only, with no Take over button", () => {
    globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
    render(
      <AgentScreen
        chrome="stage"
        presentation="docked"
        mode="view"
        phase="live"
        botName="Ada"
        status="Browsing"
        error=""
        interactive={false}
        canvasRef={() => {}}
        onRetry={() => {}}
        onClose={() => {}}
        onSetMode={() => {}}
        onReturnControl={() => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: /take over/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /take control/i })).toBeNull();
    expect(document.querySelector(".agent-screen--stage .agent-desktop-stage")).toBeTruthy();
  });

  it("switches the floating pill to You're in control / Hand back", async () => {
    globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      width: 1280,
      height: 720,
      top: 0,
      left: 0,
      bottom: 720,
      right: 1280,
      toJSON() {
        return this;
      },
    } as DOMRect);

    render(<Harness width={1280} height={720} />);
    await userEvent.click(screen.getByRole("button", { name: "Take control" }));
    expect(screen.getByText("You're in control")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hand back" })).toBeInTheDocument();
  });
});
