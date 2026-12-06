/**
 * Full `window.agentOS` bridge for the Tauri host.
 * Replaces Electron preload when `__TAURI_INTERNALS__` is present.
 */
import type { PetBridgeEvent, PetSettings } from "./pet/types";
import { DEFAULT_PET_SETTINGS } from "./pet/types";

type Unlisten = () => void;

type TauriCore = {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
};

type TauriEvent = {
  listen: <T>(
    event: string,
    handler: (event: { payload: T }) => void,
  ) => Promise<Unlisten>;
};

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function loadTauri(): Promise<{ invoke: TauriCore["invoke"]; listen: TauriEvent["listen"] }> {
  const core = (await import("@tauri-apps/api/core")) as TauriCore;
  const event = (await import("@tauri-apps/api/event")) as TauriEvent;
  return { invoke: core.invoke, listen: event.listen };
}

function platformFromOs(os: string): string {
  if (os === "macos") return "darwin";
  if (os === "windows") return "win32";
  if (os === "linux") return "linux";
  return os || "win32";
}

export async function installTauriAgentOS(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  if (typeof window.agentOS?.onFrame === "function") return true;

  const { invoke, listen } = await loadTauri();
  const os = await invoke<string>("platform").catch(() => "windows");

  const agentOS: Window["agentOS"] = {
    platform: platformFromOs(os),
    windowControl: (action) => invoke("window_control", { action }),
    setNativeTheme: (theme) => invoke("set_native_theme", { theme }),
    apiRequest: (request) =>
      invoke("api_request", {
        baseUrl: request.baseUrl,
        token: request.token,
        path: request.path,
        method: request.method,
        body: request.body ?? null,
      }),
    connect: (baseUrl, token) => invoke("gateway_connect", { baseUrl, token }),
    updateToken: (token) => invoke("gateway_update_token", { token }),
    restoreSession: async () => {
      const session = await invoke<{ base_url: string; token: string } | null>("gateway_restore");
      if (!session) return null;
      return { baseUrl: session.base_url, token: session.token };
    },
    send: (frame) => invoke("gateway_send", { frame }),
    disconnect: () => invoke("gateway_disconnect"),
    openExternal: (url) => invoke("open_external", { url }),
    openVnc: (botId) => invoke("vnc_open", { botId }),
    sendVnc: async (bytes) => {
      const arr = bytes instanceof Uint8Array ? Array.from(bytes) : Array.from(new Uint8Array(bytes));
      await invoke("vnc_send", { bytes: arr });
    },
    closeVnc: () => invoke("vnc_close"),
    onVncData: (handler) => {
      let stop: Unlisten | undefined;
      void listen<number[]>("vnc:data", (event) => {
        handler(Uint8Array.from(event.payload ?? []));
      }).then((un) => {
        stop = un;
      });
      return () => stop?.();
    },
    onVncStatus: (handler) => {
      let stop: Unlisten | undefined;
      void listen<string>("vnc:status", (event) => {
        handler(String(event.payload ?? ""));
      }).then((un) => {
        stop = un;
      });
      return () => stop?.();
    },
    connectService: (baseUrl, token, service) =>
      invoke("connector_connect", { baseUrl, token, service }),
    setLocalPolicy: (botId, policy) => invoke("set_local_policy", { botId, policy }),
    onLocalExec: (handler) => {
      let stop: Unlisten | undefined;
      void listen<unknown>("local:execRequest", (event) => {
        handler(event.payload);
      }).then((un) => {
        stop = un;
      });
      return () => stop?.();
    },
    replyLocalExec: (decision, frame) => invoke("reply_local_exec", { decision, frame }),
    onUpdateAvailable: (handler) => {
      let stop: Unlisten | undefined;
      void listen("update:available", () => handler()).then((un) => {
        stop = un;
      });
      return () => stop?.();
    },
    onUpdateReady: (handler) => {
      let stop: Unlisten | undefined;
      void listen("update:ready", () => handler()).then((un) => {
        stop = un;
      });
      return () => stop?.();
    },
    restartToUpdate: () => invoke("restart_to_update"),
    onFrame: (handler) => {
      let stop: Unlisten | undefined;
      void listen<unknown>("gateway:frame", (event) => {
        handler(event.payload);
      }).then((un) => {
        stop = un;
      });
      return () => stop?.();
    },
    onStatus: (handler) => {
      let stop: Unlisten | undefined;
      void listen<string>("gateway:status", (event) => {
        handler(String(event.payload ?? ""));
      }).then((un) => {
        stop = un;
      });
      return () => stop?.();
    },
    pet: {
      getSettings: async () => {
        const raw = await invoke<Record<string, unknown>>("pet_get_settings");
        return normalizePetSettings(raw);
      },
      updateSettings: async (patch) => {
        const raw = await invoke<Record<string, unknown>>("pet_update_settings", { patch });
        return normalizePetSettings(raw);
      },
      setContext: (agentId) => invoke("pet_set_context", { agentId }),
      submit: (request) => invoke("pet_submit", { request }),
      addAttachment: (file) => invoke("pet_add_attachment", { file }),
      decide: (request) => invoke("pet_decide", { request }),
      localDecision: (choice, frame) => invoke("pet_local_decision", { choice, frame }),
      updateRecentPrompt: async (prompt) => {
        const raw = await invoke<Record<string, unknown>>("pet_update_recent_prompt", { prompt });
        return normalizePetSettings(raw);
      },
      setExpanded: (expanded) => invoke("pet_set_expanded", { expanded }),
      setInteractive: (interactive) => invoke("pet_set_interactive", { interactive }),
      dragStart: (point) => invoke("pet_drag_start", { point }),
      dragMove: (point) => invoke("pet_drag_move", { point }),
      dragEnd: () => invoke("pet_drag_end"),
      focusMain: () => invoke("pet_focus_main"),
      focusTask: (task) => invoke("pet_focus_task", { task }),
      resetPosition: () => invoke("pet_reset_position"),
      openSettings: () => {
        void invoke("pet_open_settings");
      },
      onEvent: (handler) => {
        let stop: Unlisten | undefined;
        void listen<PetBridgeEvent>("pet:event", (event) => {
          handler(event.payload);
        }).then((un) => {
          stop = un;
        });
        return () => stop?.();
      },
      onSettings: (handler) => {
        let stop: Unlisten | undefined;
        void listen<Record<string, unknown>>("pet:settings", (event) => {
          handler(normalizePetSettings(event.payload));
        }).then((un) => {
          stop = un;
        });
        return () => stop?.();
      },
      onOpenSettings: (handler) => {
        let stop: Unlisten | undefined;
        void listen("pet:open-settings", () => handler()).then((un) => {
          stop = un;
        });
        return () => stop?.();
      },
      onFocusTask: (handler) => {
        let stop: Unlisten | undefined;
        void listen<{ agentId?: string; runId?: string }>("pet:focus-task", (event) => {
          handler(event.payload ?? {});
        }).then((un) => {
          stop = un;
        });
        return () => stop?.();
      },
      settingsOpened: () => {
        void invoke("pet_settings_opened");
      },
    },
  };

  Object.defineProperty(window, "agentOS", {
    value: agentOS,
    configurable: true,
    writable: false,
  });
  return true;
}

function normalizePetSettings(raw: Record<string, unknown> | null | undefined): PetSettings {
  if (!raw) return { ...DEFAULT_PET_SETTINGS };
  return {
    ...DEFAULT_PET_SETTINGS,
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : DEFAULT_PET_SETTINGS.enabled,
    size: raw.size === "S" || raw.size === "L" || raw.size === "M" ? raw.size : DEFAULT_PET_SETTINGS.size,
    shortcut: typeof raw.shortcut === "string" ? raw.shortcut : DEFAULT_PET_SETTINGS.shortcut,
    sound: typeof raw.sound === "boolean" ? raw.sound : DEFAULT_PET_SETTINGS.sound,
    doNotDisturb:
      typeof raw.doNotDisturb === "boolean"
        ? raw.doNotDisturb
        : typeof raw.do_not_disturb === "boolean"
          ? raw.do_not_disturb
          : DEFAULT_PET_SETTINGS.doNotDisturb,
    dndScheduleEnabled:
      typeof raw.dndScheduleEnabled === "boolean"
        ? raw.dndScheduleEnabled
        : typeof raw.dnd_schedule_enabled === "boolean"
          ? raw.dnd_schedule_enabled
          : DEFAULT_PET_SETTINGS.dndScheduleEnabled,
    dndStart:
      typeof raw.dndStart === "string"
        ? raw.dndStart
        : typeof raw.dnd_start === "string"
          ? raw.dnd_start
          : DEFAULT_PET_SETTINGS.dndStart,
    dndEnd:
      typeof raw.dndEnd === "string"
        ? raw.dndEnd
        : typeof raw.dnd_end === "string"
          ? raw.dnd_end
          : DEFAULT_PET_SETTINGS.dndEnd,
    launchOnLogin:
      typeof raw.launchOnLogin === "boolean"
        ? raw.launchOnLogin
        : typeof raw.launch_on_login === "boolean"
          ? raw.launch_on_login
          : DEFAULT_PET_SETTINGS.launchOnLogin,
    notifySteps:
      typeof raw.notifySteps === "boolean"
        ? raw.notifySteps
        : typeof raw.notify_steps === "boolean"
          ? raw.notify_steps
          : DEFAULT_PET_SETTINGS.notifySteps,
    notifyDone:
      typeof raw.notifyDone === "boolean"
        ? raw.notifyDone
        : typeof raw.notify_done === "boolean"
          ? raw.notify_done
          : DEFAULT_PET_SETTINGS.notifyDone,
    notifyFailed:
      typeof raw.notifyFailed === "boolean"
        ? raw.notifyFailed
        : typeof raw.notify_failed === "boolean"
          ? raw.notify_failed
          : DEFAULT_PET_SETTINGS.notifyFailed,
    notifyApprovals:
      typeof raw.notifyApprovals === "boolean"
        ? raw.notifyApprovals
        : typeof raw.notify_approvals === "boolean"
          ? raw.notify_approvals
          : DEFAULT_PET_SETTINGS.notifyApprovals,
    notifyInput:
      typeof raw.notifyInput === "boolean"
        ? raw.notifyInput
        : typeof raw.notify_input === "boolean"
          ? raw.notify_input
          : DEFAULT_PET_SETTINGS.notifyInput,
    recentPrompts: Array.isArray(raw.recentPrompts)
      ? raw.recentPrompts.filter((x): x is string => typeof x === "string").slice(0, 3)
      : Array.isArray(raw.recent_prompts)
        ? raw.recent_prompts.filter((x): x is string => typeof x === "string").slice(0, 3)
        : [],
  };
}

export { isTauriRuntime };
