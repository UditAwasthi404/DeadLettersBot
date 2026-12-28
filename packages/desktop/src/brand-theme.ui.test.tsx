import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PersonalizationPickers } from "./components/PersonalizationPickers.tsx";
import { ThemeController } from "./theme.tsx";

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
      return map.get(key) ?? null;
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
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  Object.defineProperty(window, "localStorage", { configurable: true, value: storage });
}

describe("brand theme look", () => {
  const petUpdates: Array<{ brandTheme?: string }> = [];

  beforeEach(() => {
    installMemoryStorage();
    petUpdates.length = 0;
    document.documentElement.removeAttribute("data-palette");
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-chat-bg");
    document.documentElement.removeAttribute("data-mark");
    document.documentElement.removeAttribute("data-brand-theme");
    Object.defineProperty(window, "agentOS", {
      configurable: true,
      value: {
        pet: {
          updateSettings: (patch: { brandTheme?: string }) => {
            petUpdates.push(patch);
            return Promise.resolve(patch);
          },
        },
      },
    });
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("applies each theme's palette, wallpaper, mark, and pet skin, then keeps a later override", () => {
    localStorage.setItem("agentos:theme", "light");
    render(
      <ThemeController>
        <PersonalizationPickers />
      </ThemeController>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Kitty Special Edition" }));
    expect(document.documentElement.dataset.brandTheme).toBe("kitty");
    expect(document.documentElement.dataset.palette).toBe("monochrome");
    expect(document.documentElement.dataset.chatBg).toBe("none");
    expect(document.documentElement.dataset.mark).toBe("kitty-classic");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem("agentos:brand-theme")).toBe("kitty");
    expect(petUpdates.at(-1)?.brandTheme).toBe("kitty");

    fireEvent.click(screen.getByRole("option", { name: "Soft dots" }));
    expect(document.documentElement.dataset.chatBg).toBe("soft-dots");
    expect(document.documentElement.dataset.brandTheme).toBe("kitty");
    expect(document.documentElement.dataset.mark).toBe("kitty-classic");
    expect(localStorage.getItem("agentos:chat-bg")).toBe("soft-dots");

    fireEvent.click(screen.getByRole("button", { name: "Ultron Special Edition" }));
    expect(document.documentElement.dataset.brandTheme).toBe("ultron");
    expect(document.documentElement.dataset.palette).toBe("ultron");
    expect(document.documentElement.dataset.chatBg).toBe("ultron-core");
    expect(document.documentElement.dataset.mark).toBe("sentinel-classic");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(petUpdates.at(-1)?.brandTheme).toBe("ultron");

    fireEvent.click(screen.getByRole("option", { name: "Graphite" }));
    expect(document.documentElement.dataset.palette).toBe("graphite");
    expect(document.documentElement.dataset.brandTheme).toBe("ultron");
    expect(document.documentElement.dataset.mark).toBe("sentinel-classic");
    expect(localStorage.getItem("agentos:palette")).toBe("graphite");

    fireEvent.click(screen.getByRole("button", { name: "DeadLetterBot Default" }));
    expect(document.documentElement.dataset.brandTheme).toBe("deadletter");
    expect(document.documentElement.dataset.palette).toBe("monochrome");
    expect(document.documentElement.dataset.chatBg).toBe("paper-lines");
    expect(document.documentElement.dataset.mark).toBe("letter-classic");
    expect(petUpdates.at(-1)?.brandTheme).toBe("deadletter");
  });

  it("moves an older saved palette to monochrome once and then respects later picks", () => {
    localStorage.setItem("agentos:palette", "ink-blue");
    const first = render(
      <ThemeController>
        <PersonalizationPickers />
      </ThemeController>,
    );
    expect(document.documentElement.dataset.palette).toBe("monochrome");
    fireEvent.click(screen.getByRole("option", { name: "Ocean" }));
    first.unmount();

    render(
      <ThemeController>
        <PersonalizationPickers />
      </ThemeController>,
    );
    expect(document.documentElement.dataset.palette).toBe("ocean");
  });
});
