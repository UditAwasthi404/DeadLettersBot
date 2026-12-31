import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  STORAGE_NIGHT_MAIL,
  bootstrapNightMail,
  clearNightMailSession,
  getNightMailState,
  updateNightMail,
} from "../../design/night-mail-preference.ts";
import { ThemeController } from "../../theme.tsx";
import { OnboardingAppearance } from "../onboarding/OnboardingAppearance.tsx";
import { SettingsDrawer } from "../settings/SettingsDrawer.tsx";
import { NightMailNavToggle, NightMailOffer, NightMailSettings } from "./index.ts";

function installMemoryStorage() {
  const map = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => void map.delete(key),
    setItem: (key, value) => void map.set(key, String(value)),
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  Object.defineProperty(window, "localStorage", { configurable: true, value: storage });
}

const root = document.documentElement;

beforeEach(() => {
  installMemoryStorage();
  clearNightMailSession();
  Object.defineProperty(window, "agentOS", { configurable: true, value: {} });
});

afterEach(() => {
  cleanup();
  clearNightMailSession();
});

function existingUser() {
  localStorage.setItem("agentos:brand-theme", "kitty");
  localStorage.setItem("agentos:chat-bg", "soft-waves");
  localStorage.setItem("agentos:companion-mark", "kitty-wink");
  localStorage.setItem("agentos:size-settings", '{"uiScale":1.25}');
  bootstrapNightMail();
}

function mount(node: ReactNode) {
  return render(<ThemeController>{node}</ThemeController>);
}

describe("night mail settings", () => {
  it("previews before applying for an existing user", () => {
    existingUser();
    mount(<NightMailSettings />);
    expect(root.hasAttribute("data-theme-preview")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Light/Paper" }));
    expect(screen.getByTestId("night-mail-preview")).toHaveAttribute(
      "data-night-mail-swatch",
      "light",
    );
    expect(root.hasAttribute("data-theme-preview")).toBe(false);
    expect(root.dataset.theme).toBe("dark");

    fireEvent.click(screen.getByRole("button", { name: "Try in this window" }));
    expect(root.getAttribute("data-theme-preview")).toBe("night-mail");
    expect(root.getAttribute("data-night-mail-state")).toBe("preview");
    expect(root.getAttribute("data-night-mail-mode")).toBe("light");
    expect(JSON.parse(localStorage.getItem(STORAGE_NIGHT_MAIL) ?? "{}").enabled).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Cancel preview" }));
    expect(root.hasAttribute("data-theme-preview")).toBe(false);
    expect(root.hasAttribute("data-night-mail-mode")).toBe(false);
  });

  it("applies the previewed mode and can turn night mail off", () => {
    existingUser();
    mount(<NightMailSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Light/Paper" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply Night Mail" }));
    expect(root.getAttribute("data-theme-preview")).toBe("night-mail");
    expect(root.getAttribute("data-night-mail-state")).toBe("applied");
    expect(root.dataset.theme).toBe("light");
    expect(localStorage.getItem("agentos:brand-theme")).toBe("kitty");

    fireEvent.click(screen.getByRole("button", { name: "Turn off Night Mail" }));
    expect(root.hasAttribute("data-theme-preview")).toBe(false);
    expect(root.dataset.brandTheme).toBe("kitty");
  });

  it("drops a live preview when settings close", () => {
    existingUser();
    const view = mount(<NightMailSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Try in this window" }));
    view.unmount();
    expect(getNightMailState().preview).toBeNull();
    expect(root.hasAttribute("data-theme-preview")).toBe(false);
  });

  it("resets night mail without touching unrelated preferences", () => {
    existingUser();
    mount(<NightMailSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Apply Night Mail" }));
    fireEvent.change(screen.getByRole("slider", { name: "Inspector width" }), {
      target: { value: "440" },
    });
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Show the signal line in the inspector" }),
    );
    expect(root.style.getPropertyValue("--night-mail-inspector")).toBe("440px");
    expect(root.getAttribute("data-night-mail-signal")).toBe("off");

    fireEvent.click(screen.getByRole("button", { name: "Reset Night Mail" }));
    expect(root.style.getPropertyValue("--night-mail-inspector")).toBe("");
    expect(root.hasAttribute("data-night-mail-signal")).toBe(false);
    expect(localStorage.getItem("agentos:brand-theme")).toBe("kitty");
    expect(localStorage.getItem("agentos:chat-bg")).toBe("soft-waves");
    expect(localStorage.getItem("agentos:companion-mark")).toBe("kitty-wink");
    expect(localStorage.getItem("agentos:size-settings")).toBe('{"uiScale":1.25}');
  });

  it("keeps brand, wallpaper and companion choices available", () => {
    bootstrapNightMail();
    mount(<NightMailSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Brand, wallpaper and companion" }));
    expect(screen.getByRole("listbox", { name: "Theme" })).toBeInTheDocument();
    expect(screen.getByRole("listbox", { name: "Chat background" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Kitty fur color")).toBeNull();
  });

  it("appears in the settings drawer once the shell starts night mail", () => {
    const drawer = (
      <SettingsDrawer
        pro={false}
        onProChange={() => {}}
        providers={[]}
        providerId=""
        model=""
        apiKey=""
        ollamaDetected
        onProviderId={() => {}}
        onModel={() => {}}
        onApiKey={() => {}}
        onSaveModel={() => {}}
        executionMode="sandbox"
        onExecutionMode={() => {}}
        safetyTier={1}
        onSafetyTier={() => {}}
        companionEnabled
        onCompanionEnabled={() => {}}
        updateReady={false}
        onRestartUpdate={() => {}}
        versionLabel="2027"
        route={null}
        waterfall={null}
        grounding={null}
        live={null}
        history={[]}
        policyRules={[]}
        onExportTrace={() => {}}
      />
    );
    const view = mount(drawer);
    expect(screen.queryByTestId("night-mail-settings")).toBeNull();
    view.unmount();
    bootstrapNightMail();
    mount(drawer);
    const settings = screen.getByTestId("settings-drawer");
    expect(within(settings).getByTestId("night-mail-settings")).toBeInTheDocument();
    expect(within(settings).getByRole("group", { name: "Appearance" })).toBeInTheDocument();
  });
});

describe("night mail entry points", () => {
  it("offers existing users an opt-in preview", () => {
    existingUser();
    const onPreview = vi.fn();
    mount(<NightMailOffer onPreview={onPreview} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview Night Mail" }));
    expect(onPreview).toHaveBeenCalledOnce();
    expect(screen.queryByTestId("night-mail-offer")).toBeNull();
    expect(getNightMailState().preference.enabled).toBe(false);
  });

  it("does not offer night mail to new installations", () => {
    bootstrapNightMail();
    mount(<NightMailOffer onPreview={() => {}} />);
    expect(screen.queryByTestId("night-mail-offer")).toBeNull();
    expect(root.getAttribute("data-theme-preview")).toBe("night-mail");
  });

  it("toggles compact navigation only under night mail", () => {
    const onToggle = vi.fn();
    const view = render(<NightMailNavToggle open={false} onToggle={onToggle} />);
    expect(screen.queryByRole("button", { name: "Open navigation" })).toBeNull();
    view.unmount();
    bootstrapNightMail();
    render(<NightMailNavToggle open={false} onToggle={onToggle} />);
    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it("lets onboarding preview and choose an appearance", () => {
    bootstrapNightMail();
    updateNightMail({ enabled: true });
    mount(<OnboardingAppearance />);
    fireEvent.click(screen.getByRole("button", { name: "Choose appearance" }));
    fireEvent.click(screen.getByRole("button", { name: "Light/Paper" }));
    expect(root.dataset.theme).toBe("dark");
    fireEvent.click(screen.getByRole("button", { name: "Use Light/Paper" }));
    expect(root.dataset.theme).toBe("light");
    fireEvent.click(screen.getByRole("button", { name: "Choose appearance" }));
    fireEvent.click(screen.getByRole("button", { name: "Use the classic theme" }));
    expect(root.hasAttribute("data-theme-preview")).toBe(false);
  });
});
