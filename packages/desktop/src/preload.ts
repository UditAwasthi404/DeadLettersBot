import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { OAuthService } from "./oauth-services";
import type {
  PetBridgeEvent,
  PetSettings,
  PointChatInitPayload,
  PointChatSubmitPayload,
} from "./pet/types";
import type { GlassChrome, WindowMaterial } from "./window-material";

type CompanionAppearance = { keys: string[]; values: Record<string, string> };
type StorageChange = { key: string; oldValue: string | null; newValue: string | null };

const page = globalThis as unknown as {
  localStorage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  };
  dispatchEvent(event: unknown): boolean;
  StorageEvent: new (type: string, init: StorageChange) => unknown;
};

function applyCompanionAppearance(appearance: CompanionAppearance | null, notify: boolean): void {
  if (!appearance) return;
  try {
    for (const key of appearance.keys) {
      const next = appearance.values[key] ?? null;
      const previous = page.localStorage.getItem(key);
      if (previous === next) continue;
      if (next === null) page.localStorage.removeItem(key);
      else page.localStorage.setItem(key, next);
      if (notify) {
        page.dispatchEvent(
          new page.StorageEvent("storage", { key, oldValue: previous, newValue: next }),
        );
      }
    }
  } catch {
    // Storage can be unavailable during teardown.
  }
}

if (process.argv.includes("--agentos-companion")) {
  applyCompanionAppearance(ipcRenderer.sendSync("companion:read-appearance"), false);
  ipcRenderer.on("companion:appearance", (_event, appearance: CompanionAppearance) =>
    applyCompanionAppearance(appearance, true),
  );
}

contextBridge.exposeInMainWorld("agentOS", {
  platform: process.platform,
  liveEnabled: process.env.AGENTOS_GEMINI_LIVE === "1",
  liveControl: {
    arm:(agent:string)=>ipcRenderer.invoke("live:arm",agent),
    frame:(id:string)=>ipcRenderer.invoke("live:frame",id),
    act:(id:string,proposal:unknown)=>ipcRenderer.invoke("live:act",id,proposal),
    disarm:(id:string)=>ipcRenderer.invoke("live:disarm",id),
    onStop:(listener:(id:string)=>void)=>{
      const handler=(_event:unknown,id:string)=>listener(id);
      ipcRenderer.on("live:stopped",handler);
      return ()=>ipcRenderer.removeListener("live:stopped",handler);
    }
  },
  previewEnabled: process.env.AGENTOS_HOST_PREVIEW === "1",
  liveMaskedScreen: () =>
    ipcRenderer.invoke("live:maskedScreen") as Promise<
      { ok: true; masked: true; data: string; width: number; height: number } | { ok: false; error: string }
    >,
  nativeCaption: process.argv.includes("--agentos-native-caption"),
  windowControl: (action: "minimize" | "maximize" | "close") =>
    ipcRenderer.invoke("app:window-control", action),
  setNativeTheme: (theme: "light" | "dark") => ipcRenderer.invoke("app:set-theme", theme),
  window: {
    getChrome: () => ipcRenderer.invoke("window:get-chrome") as Promise<GlassChrome>,
    setMaterial: (material: WindowMaterial) =>
      ipcRenderer.invoke("window:set-material", material) as Promise<GlassChrome>,
    setZoom: (factor: number) => ipcRenderer.invoke("window:set-zoom", factor) as Promise<void>,
    mirrorAppearance: (values: Record<string, string>) =>
      ipcRenderer.send("companion:write-appearance", values),
  },
  apiRequest: (request: {
    baseUrl: string;
    token: string;
    path: string;
    method?: string;
    body?: unknown;
  }) => ipcRenderer.invoke("api:request", request),
  connect: (baseUrl: string, token: string) =>
    ipcRenderer.invoke("gateway:connect", baseUrl, token),
  updateToken: (token: string) => ipcRenderer.invoke("gateway:updateToken", token),
  restoreSession: () =>
    ipcRenderer.invoke("gateway:restore") as Promise<{ baseUrl: string; token: string } | null>,
  send: (frame: unknown) => ipcRenderer.invoke("gateway:send", frame),
  disconnect: () => ipcRenderer.invoke("gateway:disconnect"),
  openExternal: (url: string) => ipcRenderer.invoke("app:open-external", url),
  openVnc: (botId: string) => ipcRenderer.invoke("vnc:open", botId),
  sendVnc: (bytes: Uint8Array) => ipcRenderer.invoke("vnc:send", bytes),
  closeVnc: () => ipcRenderer.invoke("vnc:close"),
  onVncData: (handler: (bytes: Uint8Array) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, bytes: Uint8Array) => handler(bytes);
    ipcRenderer.on("vnc:data", listener);
    return () => ipcRenderer.removeListener("vnc:data", listener);
  },
  onVncStatus: (handler: (status: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: string) => handler(status);
    ipcRenderer.on("vnc:status", listener);
    return () => ipcRenderer.removeListener("vnc:status", listener);
  },
  connectService: (
    baseUrl: string,
    token: string,
    service: OAuthService,
  ) => ipcRenderer.invoke("connector:connect", baseUrl, token, service),
  setLocalPolicy: (botId: string, policy: "never" | "always_confirm" | "always_allow") =>
    ipcRenderer.invoke("local:setPolicy", botId, policy),
  onLocalExec: (handler: (frame: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, frame: unknown) => handler(frame);
    ipcRenderer.on("local:execRequest", listener);
    return () => ipcRenderer.removeListener("local:execRequest", listener);
  },
  replyLocalExec: (decision: "allow" | "deny" | "allow_session", frame: unknown) =>
    ipcRenderer.invoke("local:execReply", decision, frame),
  host: {
    getState: () => ipcRenderer.invoke("host:getState"),
    optIn: (enabled: boolean) => ipcRenderer.invoke("host:optIn", enabled),
    setSpeed: (speed: "instant" | "fast" | "visible") => ipcRenderer.invoke("host:setSpeed", speed),
    setCategories: (categories: string[]) => ipcRenderer.invoke("host:setCategories", categories),
    setMaster: (botId: string | null) => ipcRenderer.invoke("host:setMaster", botId),
    getLog: () => ipcRenderer.invoke("host:getLog"),
    stop: () => ipcRenderer.invoke("host:stop"),
    resume: () => ipcRenderer.invoke("host:resume"),
    retry: () => ipcRenderer.invoke("host:retry"),
    getExecutionMode: () => ipcRenderer.invoke("execution:getMode"),
    setExecutionMode: (mode: "sandbox" | "protected_pc") =>
      ipcRenderer.invoke("execution:setMode", mode),
    getPolicyRules: () => ipcRenderer.invoke("policy:getRules"),
    setPolicyRules: (rules: unknown) => ipcRenderer.invoke("policy:setRules", rules),
    onStatus: (handler: (state: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: unknown) => handler(state);
      ipcRenderer.on("host:status", listener);
      return () => ipcRenderer.removeListener("host:status", listener);
    },
    onLog: (handler: (entries: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, entries: unknown) => handler(entries);
      ipcRenderer.on("host:log", listener);
      return () => ipcRenderer.removeListener("host:log", listener);
    },
  },
  onUpdateAvailable: (handler: () => void) => {
    const listener = () => handler();
    ipcRenderer.on("update:available", listener);
    return () => ipcRenderer.removeListener("update:available", listener);
  },
  onUpdateReady: (handler: () => void) => {
    const listener = () => handler();
    ipcRenderer.on("update:ready", listener);
    return () => ipcRenderer.removeListener("update:ready", listener);
  },
  restartToUpdate: () => ipcRenderer.invoke("app:restart"),
  onFrame: (handler: (frame: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, frame: unknown) => handler(frame);
    ipcRenderer.on("gateway:frame", listener);
    return () => ipcRenderer.removeListener("gateway:frame", listener);
  },
  perf: {
    appendRun: (record: unknown) => ipcRenderer.invoke("perf:append", record) as Promise<void>,
  },
  skills: {
    list: () => ipcRenderer.invoke("skills:list"),
    search: (query: string) => ipcRenderer.invoke("skills:search", query),
    get: (id: string) => ipcRenderer.invoke("skills:get", id),
    save: (payload: unknown) => ipcRenderer.invoke("skills:save", payload),
    update: (id: string, patch: unknown) => ipcRenderer.invoke("skills:update", id, patch),
    delete: (id: string) => ipcRenderer.invoke("skills:delete", id),
    compile: (payload: unknown) => ipcRenderer.invoke("skills:compile", payload),
    run: (id: string, params?: Record<string, string>) =>
      ipcRenderer.invoke("skills:run", id, params),
  },
  routines: {
    list: () => ipcRenderer.invoke("routines:list"),
    get: (id: string) => ipcRenderer.invoke("routines:get", id),
    save: (payload: unknown) => ipcRenderer.invoke("routines:save", payload),
    update: (id: string, patch: unknown) => ipcRenderer.invoke("routines:update", id, patch),
    delete: (id: string) => ipcRenderer.invoke("routines:delete", id),
    parseSchedule: (phrase: string) => ipcRenderer.invoke("routines:parseSchedule", phrase),
    history: (id: string) => ipcRenderer.invoke("routines:history", id),
    run: (id: string) => ipcRenderer.invoke("routines:run", id),
  },
  memory: {
    list: (layer?: "working" | "semantic" | "procedural") =>
      ipcRenderer.invoke("memory:list", layer),
    search: (query: string, layer?: "working" | "semantic" | "procedural") =>
      ipcRenderer.invoke("memory:search", query, layer),
    save: (payload: unknown) => ipcRenderer.invoke("memory:save", payload),
    update: (id: string, patch: unknown) => ipcRenderer.invoke("memory:update", id, patch),
    pin: (id: string, pinned?: boolean) => ipcRenderer.invoke("memory:pin", id, pinned),
    delete: (id: string) => ipcRenderer.invoke("memory:delete", id),
    clearWorking: (sessionId?: string) => ipcRenderer.invoke("memory:clearWorking", sessionId),
  },
  onboarding: {
    detectOllama: () => ipcRenderer.invoke("onboarding:detectOllama"),
    detectDocker: () => ipcRenderer.invoke("onboarding:detectDocker"),
    probeKey: (key: string, provider: string) =>
      ipcRenderer.invoke("onboarding:probeKey", key, provider),
  },
  companion: {
    publishState: (state: unknown) => ipcRenderer.send("companion:publish-state", state),
    onState: (
      handler: (state: { narration: string; running: boolean; paused: boolean; mood?: import("./pet/types.ts").PetMood }) => void,
    ) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        state: { narration: string; running: boolean; paused: boolean; mood?: import("./pet/types.ts").PetMood },
      ) => handler(state);
      ipcRenderer.on("companion:state", listener);
      return () => ipcRenderer.removeListener("companion:state", listener);
    },
    control: (action: "pause" | "resume" | "takeover" | "stop") =>
      ipcRenderer.invoke("companion:control", action),
    onControl: (handler: (action: "pause" | "resume" | "takeover" | "stop") => void) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        action: "pause" | "resume" | "takeover" | "stop",
      ) => handler(action);
      ipcRenderer.on("companion:control", listener);
      return () => ipcRenderer.removeListener("companion:control", listener);
    },
    dictate: (text: string) => ipcRenderer.invoke("companion:dictate", text),
    onDictate: (handler: (text: string) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, text: string) => handler(text);
      ipcRenderer.on("companion:dictate", listener);
      return () => ipcRenderer.removeListener("companion:dictate", listener);
    },
  },
  notify: (title: string, body: string) =>
    ipcRenderer.invoke("app:notify", title, body) as Promise<void>,
  crash: {
    setEnabled: (enabled: boolean) =>
      ipcRenderer.invoke("crash:setEnabled", enabled) as Promise<void>,
    write: (report: { kind: string; message: string; stack?: string }) =>
      ipcRenderer.invoke("crash:write", report) as Promise<void>,
  },
  files: {
    save: (file: { name: string; dataBase64: string }) =>
      ipcRenderer.invoke("files:save", file) as Promise<{ path: string }>,
    reveal: (path: string) => ipcRenderer.invoke("files:reveal", path) as Promise<void>,
    pathForFile: (file: File) => {
      try {
        return webUtils.getPathForFile(file);
      } catch {
        return "";
      }
    },
    upload: (payload: {
      id: string;
      botId: string;
      baseUrl: string;
      token: string;
      name: string;
      mimeType: string;
      sizeBytes: number;
      path?: string;
      bytes?: ArrayBuffer;
    }) =>
      ipcRenderer.invoke("files:upload", payload) as Promise<{
        id: string;
        name: string;
        mimeType: string;
        sizeBytes: number;
        uri: string;
      }>,
    cancelUpload: (id: string) => ipcRenderer.invoke("files:upload-cancel", id) as Promise<void>,
    onUploadProgress: (
      handler: (event: { id: string; loaded: number; total: number; status: string }) => void,
    ) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        payload: { id: string; loaded: number; total: number; status: string },
      ) => handler(payload);
      ipcRenderer.on("files:upload-progress", listener);
      return () => ipcRenderer.removeListener("files:upload-progress", listener);
    },
    library: {
      list: (botId?: string) => ipcRenderer.invoke("files:library-list", botId) as Promise<unknown>,
      ingest: (files: unknown) =>
        ipcRenderer.invoke("files:library-ingest", files) as Promise<unknown>,
      rename: (id: string, name: string) =>
        ipcRenderer.invoke("files:library-rename", id, name) as Promise<unknown>,
      delete: (id: string) => ipcRenderer.invoke("files:library-delete", id) as Promise<unknown>,
      restore: (id: string) => ipcRenderer.invoke("files:library-restore", id) as Promise<unknown>,
      preview: (id: string) => ipcRenderer.invoke("files:library-preview", id) as Promise<unknown>,
      reveal: (id: string) => ipcRenderer.invoke("files:library-reveal", id) as Promise<void>,
      open: (id: string) => ipcRenderer.invoke("files:library-open", id) as Promise<void>,
    },
  },
  onStatus: (handler: (status: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: string) => handler(status);
    ipcRenderer.on("gateway:status", listener);
    return () => ipcRenderer.removeListener("gateway:status", listener);
  },
  pet: {
    getSettings: () => ipcRenderer.invoke("pet:get-settings") as Promise<PetSettings>,
    updateSettings: (patch: Partial<PetSettings>) =>
      ipcRenderer.invoke("pet:update-settings", patch) as Promise<PetSettings>,
    setContext: (agentId: string) =>
      ipcRenderer.invoke("pet:set-context", agentId) as Promise<void>,
    submit: (request: {
      prompt: string;
      attachments: Array<{
        id: string;
        name: string;
        mimeType: string;
        sizeBytes: number;
        uri: string;
      }>;
    }) => ipcRenderer.invoke("pet:submit", request) as Promise<boolean>,
    addAttachment: (file: { name: string; mimeType: string; dataBase64: string }) =>
      ipcRenderer.invoke("pet:add-attachment", file),
    decide: (request: {
      agentId: string;
      runId: string;
      actionId: string;
      decision: "allow_once" | "deny";
    }) => ipcRenderer.invoke("pet:decision", request) as Promise<boolean>,
    localDecision: (
      choice: "allow" | "deny" | "allow_session",
      frame: { runId: string; actionId: string },
    ) => ipcRenderer.invoke("pet:local-decision", choice, frame) as Promise<void>,
    updateRecentPrompt: (prompt: string) =>
      ipcRenderer.invoke("pet:recent-prompt", prompt) as Promise<PetSettings>,
    setExpanded: (expanded: boolean) =>
      ipcRenderer.invoke("pet:set-expanded", expanded) as Promise<void>,
    setInteractive: (interactive: boolean) =>
      ipcRenderer.invoke("pet:set-interactive", interactive) as Promise<void>,
    dragStart: () => {
      ipcRenderer.send("pet:drag-start");
    },
    dragEnd: () => {
      ipcRenderer.send("pet:drag-end");
    },
    focusMain: () => ipcRenderer.invoke("pet:focus-main") as Promise<void>,
    focusTask: (task: { agentId?: string; runId?: string }) =>
      ipcRenderer.invoke("pet:focus-task", task) as Promise<void>,
    resetPosition: () => ipcRenderer.invoke("pet:reset-position") as Promise<void>,
    openSettings: () => ipcRenderer.send("pet:open-settings"),
    onEvent: (handler: (event: PetBridgeEvent) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, event: PetBridgeEvent) => handler(event);
      ipcRenderer.on("pet:event", listener);
      return () => ipcRenderer.removeListener("pet:event", listener);
    },
    onSettings: (handler: (settings: PetSettings) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, settings: PetSettings) =>
        handler(settings);
      ipcRenderer.on("pet:settings", listener);
      return () => ipcRenderer.removeListener("pet:settings", listener);
    },
    onOpenSettings: (handler: () => void) => {
      const listener = () => handler();
      ipcRenderer.on("pet:open-settings", listener);
      return () => ipcRenderer.removeListener("pet:open-settings", listener);
    },
    onFocusTask: (handler: (task: { agentId?: string; runId?: string }) => void) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        task: { agentId?: string; runId?: string },
      ) => handler(task);
      ipcRenderer.on("pet:focus-task", listener);
      return () => ipcRenderer.removeListener("pet:focus-task", listener);
    },
    settingsOpened: () => ipcRenderer.send("pet:main-settings-opened"),
  },
  pointChat: {
    getInit: () =>
      ipcRenderer.invoke("point-chat:get-init") as Promise<PointChatInitPayload | null>,
    submit: (payload: PointChatSubmitPayload) =>
      ipcRenderer.invoke("point-chat:submit", payload) as Promise<{
        ok: boolean;
        error?: string;
      }>,
    cancel: () => ipcRenderer.invoke("point-chat:cancel") as Promise<void>,
    onInit: (handler: (payload: PointChatInitPayload) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: PointChatInitPayload) =>
        handler(payload);
      ipcRenderer.on("point-chat:init", listener);
      return () => ipcRenderer.removeListener("point-chat:init", listener);
    },
  },
});
