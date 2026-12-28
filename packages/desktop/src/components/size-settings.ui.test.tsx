import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applySizeSettings,
  BASE_FONT_SCALE,
  DEFAULT_SIZE_SETTINGS,
  parseSizeSettings,
  readSizeSettings,
  STORAGE_SIZE_SETTINGS,
} from "../design/size-settings.ts";
import { SizeSettings } from "./SizeSettings.tsx";

function mount(overrides: Partial<Parameters<typeof SizeSettings>[0]> = {}) {
  const props = {
    sidebarWidth: 280,
    onSidebarWidth: vi.fn(),
    inspectorWidth: 360,
    onInspectorWidth: vi.fn(),
    companionSize: "M" as const,
    onCompanionSize: vi.fn(),
    ...overrides,
  };
  render(<SizeSettings {...props} />);
  return props;
}

describe("size settings", () => {
  const setZoom = vi.fn(async () => undefined);

  beforeEach(() => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
    };
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
    Object.defineProperty(window, "localStorage", { configurable: true, value: storage });
    setZoom.mockClear();
    Object.defineProperty(window, "agentOS", { configurable: true, value: { window: { setZoom } } });
    applySizeSettings(DEFAULT_SIZE_SETTINGS);
    setZoom.mockClear();
  });

  it("clamps stored values and ignores junk", () => {
    const parsed = parseSizeSettings({ uiScale: 9, textScale: "big", chatWidth: 100 });
    expect(parsed.uiScale).toBe(1.5);
    expect(parsed.textScale).toBe(1);
    expect(parsed.chatWidth).toBe(560);
    localStorage.setItem(STORAGE_SIZE_SETTINGS, "{nope");
    expect(readSizeSettings()).toEqual(DEFAULT_SIZE_SETTINGS);
  });

  it("applies and persists changes", () => {
    mount();
    const root = document.documentElement;
    fireEvent.change(screen.getByLabelText("Text size"), { target: { value: "1.2" } });
    expect(Number(root.style.getPropertyValue("--font-scale"))).toBeCloseTo(BASE_FONT_SCALE * 1.2);
    fireEvent.change(screen.getByLabelText("Chat width"), { target: { value: "1024" } });
    expect(root.style.getPropertyValue("--composer-max")).toBe("1024px");
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(setZoom).toHaveBeenLastCalledWith(1.05);
    expect(readSizeSettings()).toMatchObject({ textScale: 1.2, chatWidth: 1024, uiScale: 1.05 });
  });

  it("applies presets and resets everything", () => {
    const props = mount({ sidebarWidth: 320 });
    const root = document.documentElement;
    fireEvent.click(screen.getByRole("button", { name: "Compact" }));
    expect(screen.getByRole("button", { name: "Compact" })).toHaveAttribute("aria-pressed", "true");
    expect(root.getAttribute("data-space-scale")).toBe("on");
    fireEvent.click(screen.getByRole("button", { name: "Reset sizes" }));
    expect(readSizeSettings()).toEqual(DEFAULT_SIZE_SETTINGS);
    expect(root.hasAttribute("data-space-scale")).toBe(false);
    expect(root.style.getPropertyValue("--font-scale")).toBe("");
    expect(setZoom).toHaveBeenLastCalledWith(1);
    expect(props.onSidebarWidth).toHaveBeenCalledWith(280, true);
    expect(props.onInspectorWidth).toHaveBeenCalledWith(360);
  });

  it("forwards panel and companion sizes", () => {
    const props = mount();
    fireEvent.change(screen.getByLabelText("Sidebar width"), { target: { value: "340" } });
    expect(props.onSidebarWidth).toHaveBeenCalledWith(340);
    fireEvent.change(screen.getByLabelText("Inspector width"), { target: { value: "400" } });
    expect(props.onInspectorWidth).toHaveBeenCalledWith(400);
    fireEvent.click(screen.getByRole("button", { name: "Large" }));
    expect(props.onCompanionSize).toHaveBeenCalledWith("L");
  });
});
