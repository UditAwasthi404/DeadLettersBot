import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { STORAGE_NIGHT_MAIL } from "../../design/night-mail-preference.ts";
import { CompanionPill } from "./CompanionPill.tsx";

beforeEach(() => {
  const map = new Map<string, string>();
  const storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, value),
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  Object.defineProperty(window, "localStorage", { configurable: true, value: storage });
});

function mirror(key: string, value: string) {
  act(() => {
    localStorage.setItem(key, value);
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: value }));
  });
}

describe("companion night mail", () => {
  it("follows the mirrored preference and keeps its controls", () => {
    const onStop = vi.fn();
    render(
      <CompanionPill
        state={{ narration: "Reading", running: true, paused: false }}
        onPause={() => {}}
        onResume={() => {}}
        onTakeOver={() => {}}
        onStop={onStop}
      />,
    );
    const pill = screen.getByTestId("companion-pill");
    expect(pill).not.toHaveAttribute("data-night-mail-swatch");
    expect(localStorage.getItem(STORAGE_NIGHT_MAIL)).toBeNull();

    mirror(STORAGE_NIGHT_MAIL, JSON.stringify({ enabled: true }));
    expect(pill).toHaveAttribute("data-night-mail-swatch", "dark");
    mirror("agentos:theme", "light");
    expect(pill).toHaveAttribute("data-night-mail-swatch", "light");

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalledOnce();

    mirror(STORAGE_NIGHT_MAIL, JSON.stringify({ enabled: false }));
    expect(pill).not.toHaveAttribute("data-night-mail-swatch");
  });
});
