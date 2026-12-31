import type { OAuthService } from "./oauth-services";
import type { HostLogUi, HostUiState } from "./host-ui";
import type {
  PetBridgeEvent,
  PetSettings,
  PointChatInitPayload,
  PointChatSubmitPayload,
} from "./pet/types";
import type { GlassChrome, WindowMaterial } from "./window-material.ts";

declare global {
  interface Window {
    agentOS: {
      platform: string;
      liveEnabled?: boolean;
      liveControl?: {
        arm(agent:string):Promise<string>;
        frame(id:string):Promise<{ok:true;masked:true;data:string;frameId:string}|null>;
        act(id:string,proposal:import("./live-action").LiveProposal):Promise<import("./live-action").LiveOutcome>;
        disarm(id:string):Promise<void>;
        onStop(listener:(id:string)=>void):()=>void;
      };
      previewEnabled?: boolean;
      liveMaskedScreen?(): Promise<
        | { ok: true; masked: true; data: string; width: number; height: number }
        | { ok: false; error: string }
      >;
      nativeCaption?: boolean;
      windowControl?(action: "minimize" | "maximize" | "close"): Promise<void>;
      setNativeTheme?(theme: "light" | "dark"): Promise<void>;
      window?: {
        getChrome(): Promise<GlassChrome>;
        setMaterial(material: WindowMaterial): Promise<GlassChrome>;
        setZoom?(factor: number): Promise<void>;
        mirrorAppearance?(values: Record<string, string>): void;
      };
      apiRequest(request: {
        baseUrl: string;
        token: string;
        path: string;
        method?: string;
        body?: unknown;
      }): Promise<unknown>;
      connect(baseUrl: string, token: string): Promise<boolean>;
      updateToken(token: string): Promise<boolean>;
      restoreSession(): Promise<{ baseUrl: string; token: string } | null>;
      send(frame: unknown): Promise<void>;
      disconnect(): Promise<void>;
      openExternal(url: string): Promise<void>;
      openVnc(botId: string): Promise<boolean>;
      sendVnc(bytes: Uint8Array): Promise<void>;
      closeVnc(): Promise<void>;
      onVncData(handler: (bytes: Uint8Array) => void): () => void;
      onVncStatus(handler: (status: string) => void): () => void;
      connectService(
        baseUrl: string,
        token: string,
        service: OAuthService,
      ): Promise<boolean>;
      setLocalPolicy(
        botId: string,
        policy: "never" | "always_confirm" | "always_allow",
      ): Promise<void>;
      onLocalExec(handler: (frame: unknown) => void): () => void;
      replyLocalExec(decision: "allow" | "deny" | "allow_session", frame: unknown): Promise<void>;
      host: {
        getState(): Promise<HostUiState>;
        optIn(enabled: boolean): Promise<HostUiState>;
        setSpeed(speed: "instant" | "fast" | "visible"): Promise<HostUiState>;
        setCategories(categories: string[]): Promise<HostUiState>;
        setMaster(botId: string | null): Promise<HostUiState>;
        getLog(): Promise<HostLogUi[]>;
        stop(): Promise<HostUiState>;
        resume(): Promise<HostUiState>;
        retry(): Promise<HostUiState>;
        getExecutionMode(): Promise<"sandbox" | "protected_pc">;
        setExecutionMode(mode: "sandbox" | "protected_pc"): Promise<HostUiState>;
        getPolicyRules(): Promise<unknown>;
        setPolicyRules(rules: unknown): Promise<unknown>;
        onStatus(handler: (state: HostUiState) => void): () => void;
        onLog(handler: (entries: HostLogUi[]) => void): () => void;
      };
      onUpdateAvailable(handler: () => void): () => void;
      onUpdateReady(handler: () => void): () => void;
      restartToUpdate(): Promise<void>;
      onFrame(handler: (frame: unknown) => void): () => void;
      perf?: {
        appendRun(record: unknown): Promise<void>;
      };
      skills?: {
        list(): Promise<unknown>;
        search(query: string): Promise<unknown>;
        get(id: string): Promise<unknown>;
        save(payload: unknown): Promise<unknown>;
        update(id: string, patch: unknown): Promise<unknown>;
        delete(id: string): Promise<boolean>;
        compile(payload: unknown): Promise<unknown>;
        run(id: string, params?: Record<string, string>): Promise<unknown>;
      };
      routines?: {
        list(): Promise<unknown>;
        get(id: string): Promise<unknown>;
        save(payload: unknown): Promise<unknown>;
        update(id: string, patch: unknown): Promise<unknown>;
        delete(id: string): Promise<boolean>;
        parseSchedule(phrase: string): Promise<unknown>;
        history(id: string): Promise<unknown>;
        run(id: string): Promise<unknown>;
      };
      memory?: {
        list(layer?: "working" | "semantic" | "procedural"): Promise<unknown>;
        search(query: string, layer?: "working" | "semantic" | "procedural"): Promise<unknown>;
        save(payload: unknown): Promise<unknown>;
        update(id: string, patch: unknown): Promise<unknown>;
        pin(id: string, pinned?: boolean): Promise<unknown>;
        delete(id: string): Promise<boolean>;
        clearWorking(sessionId?: string): Promise<unknown>;
      };
      onboarding?: {
        detectOllama(): Promise<
          | { ok: true; model: string }
          | { ok: false; reason: "no_ollama" | "no_model" | "offline" | "timeout" }
        >;
        detectDocker(): Promise<boolean>;
        probeKey(
          key: string,
          provider: string,
        ): Promise<
          | { ok: true; provider: string; model: string }
          | {
              ok: false;
              errorClass: "auth" | "rate_limit" | "offline" | "timeout" | "unknown";
              message: string;
            }
        >;
      };
      companion?: {
        publishState(state: { narration: string; running: boolean; paused: boolean; mood?: import("./pet/types.ts").PetMood }): void;
        onState(
          handler: (state: { narration: string; running: boolean; paused: boolean; mood?: import("./pet/types.ts").PetMood }) => void,
        ): () => void;
        control(action: "pause" | "resume" | "takeover" | "stop"): Promise<void>;
        onControl(handler: (action: "pause" | "resume" | "takeover" | "stop") => void): () => void;
        dictate(text: string): Promise<void>;
        onDictate(handler: (text: string) => void): () => void;
      };
      notify?(title: string, body: string): Promise<void>;
      crash?: {
        setEnabled(enabled: boolean): Promise<void>;
        write(report: { kind: string; message: string; stack?: string }): Promise<void>;
      };
      files?: {
        save(file: { name: string; dataBase64: string }): Promise<{ path: string }>;
        reveal(path: string): Promise<void>;
        pathForFile?(file: File): string;
        upload?(payload: {
          id: string;
          botId: string;
          baseUrl: string;
          token: string;
          name: string;
          mimeType: string;
          sizeBytes: number;
          path?: string;
          bytes?: ArrayBuffer;
        }): Promise<{
          id: string;
          name: string;
          mimeType: string;
          sizeBytes: number;
          uri: string;
        }>;
        cancelUpload?(id: string): Promise<void>;
        onUploadProgress?(
          handler: (event: { id: string; loaded: number; total: number; status: string }) => void,
        ): () => void;
        library?: {
          list(botId?: string): Promise<unknown>;
          ingest(files: unknown): Promise<unknown>;
          rename(id: string, name: string): Promise<unknown>;
          delete(id: string): Promise<unknown>;
          restore(id: string): Promise<unknown>;
          preview(id: string): Promise<unknown>;
          reveal(id: string): Promise<void>;
          open(id: string): Promise<void>;
        };
      };
      onStatus(handler: (status: string) => void): () => void;
      pet: {
        getSettings(): Promise<PetSettings>;
        updateSettings(patch: Partial<PetSettings>): Promise<PetSettings>;
        setContext(agentId: string): Promise<void>;
        submit(request: {
          prompt: string;
          attachments: Array<{
            id: string;
            name: string;
            mimeType: string;
            sizeBytes: number;
            uri: string;
          }>;
        }): Promise<boolean>;
        addAttachment(file: { name: string; mimeType: string; dataBase64: string }): Promise<{
          id: string;
          name: string;
          mimeType: string;
          sizeBytes: number;
          uri: string;
        }>;
        decide(request: {
          agentId: string;
          runId: string;
          actionId: string;
          decision: "allow_once" | "deny";
        }): Promise<boolean>;
        localDecision(
          choice: "allow" | "deny" | "allow_session",
          frame: { runId: string; actionId: string },
        ): Promise<void>;
        updateRecentPrompt(prompt: string): Promise<PetSettings>;
        setExpanded(expanded: boolean): Promise<void>;
        setInteractive(interactive: boolean): Promise<void>;
        dragStart(): void;
        dragEnd(): void;
        focusMain(): Promise<void>;
        focusTask(task: { agentId?: string; runId?: string }): Promise<void>;
        resetPosition(): Promise<void>;
        openSettings(): void;
        onEvent(handler: (event: PetBridgeEvent) => void): () => void;
        onSettings(handler: (settings: PetSettings) => void): () => void;
        onOpenSettings(handler: () => void): () => void;
        onFocusTask(handler: (task: { agentId?: string; runId?: string }) => void): () => void;
        settingsOpened(): void;
      };
      pointChat: {
        getInit(): Promise<PointChatInitPayload | null>;
        submit(payload: PointChatSubmitPayload): Promise<{ ok: boolean; error?: string }>;
        cancel(): Promise<void>;
        onInit(handler: (payload: PointChatInitPayload) => void): () => void;
      };
    };
  }
}
