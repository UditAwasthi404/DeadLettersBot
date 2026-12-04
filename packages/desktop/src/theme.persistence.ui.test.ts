import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeController, useThemeMode } from "./theme.tsx";

function installMemoryStorage() {
  const store = new Map<string, string>();
  const memory: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(window, "localStorage", { configurable: true, value: memory });
  return memory;
}

describe("ui theme persistence key", () => {
  beforeEach(() => {
    installMemoryStorage();
    document.documentElement.removeAttribute("data-ui-theme");
    document.documentElement.removeAttribute("data-theme");
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((media: string) => ({
        matches: false,
        media,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    (window as Window & { agentOS?: { setNativeTheme?: (theme: string) => Promise<void> } }).agentOS = {
      setNativeTheme: vi.fn(async () => undefined),
    };
  });

  it("stores Minimal and Contour under agentos:ui-theme", async () => {
    let api: ReturnType<typeof useThemeMode> | null = null;
    function Probe() {
      api = useThemeMode();
      return null;
    }

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(createElement(ThemeController, null, createElement(Probe)));
    });

    expect(api).not.toBeNull();
    expect(api?.uiTheme).toBe("minimal");
    expect(document.documentElement.dataset.uiTheme).toBe("minimal");

    await act(async () => {
      api?.setUiTheme("contour");
    });
    expect(window.localStorage.getItem("agentos:ui-theme")).toBe("contour");
    expect(document.documentElement.dataset.uiTheme).toBe("contour");
    expect(document.documentElement.dataset.theme).toBe("dark");

    await act(async () => {
      api?.setUiTheme("minimal");
      api?.setMode("light");
    });
    expect(window.localStorage.getItem("agentos:ui-theme")).toBe("minimal");
    expect(document.documentElement.dataset.uiTheme).toBe("minimal");

    root.unmount();
    host.remove();
  });
});
