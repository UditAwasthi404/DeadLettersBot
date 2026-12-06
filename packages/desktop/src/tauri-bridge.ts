/**
 * Tauri adapter scaffold for `window.agentOS`.
 * Electron remains the default host until Phase 1 acceptance.
 * `@tauri-apps/api` is loaded only when the Tauri runtime is present.
 */

export type DesktopHostKind = "electron" | "tauri" | "unknown";

export function detectDesktopHost(): DesktopHostKind {
  if (typeof window === "undefined") return "unknown";
  const w = window as Window & {
    agentOS?: unknown;
    __TAURI_INTERNALS__?: unknown;
  };
  if (w.__TAURI_INTERNALS__) return "tauri";
  if (w.agentOS) return "electron";
  return "unknown";
}

export type DesktopCapabilities = {
  agentDisplayWidth: number;
  agentDisplayHeight: number;
  rustPermissions: boolean;
};

type TauriInvoke = (cmd: string) => Promise<unknown>;

async function loadTauriInvoke(): Promise<TauriInvoke | null> {
  try {
    // Optional until Phase 1 pins `@tauri-apps/api` in the desktop package.
    const mod = (await import(
      /* @vite-ignore */ "@tauri-apps/api/core"
    )) as { invoke?: TauriInvoke };
    return typeof mod.invoke === "function" ? mod.invoke : null;
  } catch {
    return null;
  }
}

/** Invokes the Phase 0 probe command when running under Tauri. */
export async function fetchTauriCapabilities(): Promise<DesktopCapabilities | null> {
  if (detectDesktopHost() !== "tauri") return null;
  const invoke = await loadTauriInvoke();
  if (!invoke) return null;
  try {
    const raw = (await invoke("agentos_capabilities")) as {
      agent_display_width: number;
      agent_display_height: number;
      rust_permissions: boolean;
    };
    return {
      agentDisplayWidth: raw.agent_display_width,
      agentDisplayHeight: raw.agent_display_height,
      rustPermissions: raw.rust_permissions,
    };
  } catch {
    return null;
  }
}
