/**
 * Desktop host detection helpers. `window.agentOS` is installed by `tauri-agentos.ts`.
 */

export type DesktopHostKind = "tauri" | "unknown";

export function detectDesktopHost(): DesktopHostKind {
  if (typeof window === "undefined") return "unknown";
  const w = window as Window & {
    agentOS?: unknown;
    __TAURI_INTERNALS__?: unknown;
  };
  const agentOS = w.agentOS as { onFrame?: unknown } | undefined;
  if (w.__TAURI_INTERNALS__ || typeof agentOS?.onFrame === "function") return "tauri";
  return "unknown";
}

export type DesktopCapabilities = {
  agentDisplayWidth: number;
  agentDisplayHeight: number;
  rustPermissions: boolean;
  host: string;
};

type TauriInvoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

async function loadTauriInvoke(): Promise<TauriInvoke | null> {
  try {
    const mod = (await import("@tauri-apps/api/core")) as { invoke?: TauriInvoke };
    return typeof mod.invoke === "function" ? mod.invoke : null;
  } catch {
    return null;
  }
}

/** Invokes the host capability probe when running under Tauri. */
export async function fetchTauriCapabilities(): Promise<DesktopCapabilities | null> {
  if (detectDesktopHost() !== "tauri") return null;
  const invoke = await loadTauriInvoke();
  if (!invoke) return null;
  try {
    const raw = (await invoke("agentos_capabilities")) as {
      agent_display_width: number;
      agent_display_height: number;
      rust_permissions: boolean;
      host?: string;
    };
    return {
      agentDisplayWidth: raw.agent_display_width,
      agentDisplayHeight: raw.agent_display_height,
      rustPermissions: raw.rust_permissions,
      host: raw.host ?? "tauri",
    };
  } catch {
    return null;
  }
}
