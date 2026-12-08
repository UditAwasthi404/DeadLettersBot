import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PersonalizationPickers } from "./components/PersonalizationPickers.tsx";
import { ThemeController, useThemeMode } from "./theme.tsx";

function installMemoryStorage() {
  const map = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: storage,
  });
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: storage,
  });
}

function PaletteProbe() {
  const { palette, setPalette, specialEditionActive } = useThemeMode();
  return (
    <div>
      <span data-testid="palette">{palette}</span>
      <span data-testid="special">{specialEditionActive ? "1" : "0"}</span>
      <button type="button" onClick={() => setPalette("graphite")}>
        Graphite
      </button>
    </div>
  );
}

describe("Ultron special edition", () => {
  beforeEach(() => {
    installMemoryStorage();
    document.documentElement.removeAttribute("data-palette");
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-chat-bg");
    document.documentElement.removeAttribute("data-mark");
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("Activate sets html data-palette=ultron and dark theme", () => {
    render(
      <ThemeController>
        <PersonalizationPickers />
      </ThemeController>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Activate" }));
    expect(document.documentElement.dataset.palette).toBe("ultron");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.chatBg).toBe("ultron-core");
    expect(document.documentElement.dataset.mark).toBe("ultron-cat");
  });

  it("switching away from Ultron clears the special palette attribute", () => {
    render(
      <ThemeController>
        <PersonalizationPickers />
        <PaletteProbe />
      </ThemeController>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Activate" }));
    expect(document.documentElement.dataset.palette).toBe("ultron");
    fireEvent.click(screen.getByRole("button", { name: "Graphite" }));
    expect(document.documentElement.dataset.palette).toBe("graphite");
    expect(screen.getByTestId("special").textContent).toBe("0");
  });
});
