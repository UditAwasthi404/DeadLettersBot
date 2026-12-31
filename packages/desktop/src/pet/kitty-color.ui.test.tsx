import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { KittyColorPicker } from "./KittyColorPicker.tsx";
import { botFur, defaultFur, saveNewBotFur, updateBotFur, useActiveKitty, useKittyColor } from "./kitty-color.ts";

afterEach(() => vi.unstubAllGlobals());

it("previews a draft locally and keeps the first saved color for each bot", () => {
  vi.stubGlobal("localStorage", new MapStorage());
  localStorage.setItem("agentos:kitty-color", "#123456");
  const active = renderHook((id: string) => {
    useActiveKitty(id);
    return useKittyColor();
  }, { initialProps: "old" });
  let draft = defaultFur;
  const view = render(<KittyColorPicker color={draft} onChange={(value) => { draft = value; }} />);
  fireEvent.change(screen.getByLabelText("Kitty fur color"), { target: { value: "#ff9988" } });
  expect(draft).toBe("#ff9988");
  expect(active.result.current).toBe("#123456");
  view.unmount();
  saveNewBotFur("a", draft);
  saveNewBotFur("b", "#00ff00");
  saveNewBotFur("a", defaultFur);
  active.rerender("a");
  expect(active.result.current).toBe("#ff9988");
  active.rerender("b");
  expect(active.result.current).toBe("#00ff00");
  expect(botFur("a")).toBe("#ff9988");
  act(() => updateBotFur("b", "#abcdef"));
  expect(active.result.current).toBe("#abcdef");
  expect(botFur("a")).toBe("#ff9988");
  active.rerender("old");
  expect(active.result.current).toBe("#123456");
  active.unmount();
});

class MapStorage extends Map<string, string> {
  getItem(key: string) { return this.get(key) ?? null; }
  setItem(key: string, value: string) { this.set(key, value); }
}
