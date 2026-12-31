import { readFileSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  BrowserWindow,
  type Display,
  Menu,
  Notification,
  type Rectangle,
  Tray,
  app,
  globalShortcut,
  ipcMain,
  screen,
} from "electron";
import { COMPANION_ARG, COMPANION_PARTITION } from "../companion-session";
import { type ForegroundWindowMetadata, PointAndChatOverlay } from "./PointAndChatOverlay";
import { dragOffset, nextDragBounds } from "./drag-math";
import { createTrayIcon } from "./icon";
import {
  DEFAULT_PET_SETTINGS,
  type PetBridgeEvent,
  type PetNotice,
  type PetSettings,
} from "./types";

const PET_DRAG_TICK_MS = 8;
const PET_DRAG_MAX_MS = 10_000;
const PET_POSITION_SAVE_MS = 120;

type PetAttachment = { id: string; name: string; mimeType: string; sizeBytes: number; uri: string };
type ApprovalChoice = "allow" | "deny" | "allow_session";
type PetPosition = { x: number; y: number };
type PetPositionFile = { positions: Record<string, PetPosition>; activeDisplayId?: string };

interface PetWindowOptions {
  getMainWindow: () => BrowserWindow | null;
  sendPrompt: (
    agentId: string,
    prompt: string,
    attachments: PetAttachment[],
    nonce: string,
  ) => void;
  sendFrame: (frame: unknown) => void;
  addAttachment: (
    agentId: string,
    file: { name: string; mimeType: string; dataBase64: string },
  ) => Promise<PetAttachment>;
  inspectForegroundWindow?: () => Promise<ForegroundWindowMetadata>;
  localDecision: (decision: ApprovalChoice, frame: { runId: string; actionId: string }) => void;
  devUrl?: string;
}

function readSettings(path: string): PetSettings {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<PetSettings>;
    return {
      ...DEFAULT_PET_SETTINGS,
      ...raw,
      size: raw.size === "S" || raw.size === "L" ? raw.size : "M",
      brandTheme: ((): PetSettings["brandTheme"] => {
        const theme = String(raw.brandTheme ?? "");
        if (theme === "kitty" || theme === "ultron" || theme === "deadletter" || theme === "glass")
          return theme;
        if (theme === "ultron-kitty") return "ultron";
        return "deadletter";
      })(),
      recentPrompts: Array.isArray(raw.recentPrompts)
        ? raw.recentPrompts.filter((item): item is string => typeof item === "string").slice(0, 3)
        : [],
    };
  } catch {
    return { ...DEFAULT_PET_SETTINGS };
  }
}

function readPositions(path: string): PetPositionFile {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as PetPositionFile;
    return raw && typeof raw.positions === "object" ? raw : { positions: {} };
  } catch {
    return { positions: {} };
  }
}

const PILL_WIDTH = 440;
const PILL_HEIGHT = 80;

function clampPosition(
  position: PetPosition,
  area: Rectangle,
  width = PILL_WIDTH,
  height = PILL_HEIGHT,
): PetPosition {
  return {
    x: Math.min(Math.max(position.x, area.x), area.x + area.width - width),
    y: Math.min(Math.max(position.y, area.y), area.y + area.height - height),
  };
}

function validClock(value: unknown, fallback: string): string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : fallback;
}

export class PetWindow {
  private readonly settingsPath = join(app.getPath("userData"), "nimbus-kitty-settings.json");
  private readonly positionsPath = join(app.getPath("userData"), "nimbus-kitty-positions.json");
  private readonly options: PetWindowOptions;
  private settings: PetSettings;
  private positions: PetPositionFile;
  private petWindow: BrowserWindow | null = null;
  private tray: Tray | null = null;
  private selectedAgentId = "";
  private manualHidden = false;
  private expanded = false;
  private interactive = false;
  private dragging: {
    offset: PetPosition;
    width: number;
    height: number;
    lastX: number;
    lastY: number;
    startedAt: number;
  } | null = null;
  private dragTimer: ReturnType<typeof setInterval> | null = null;
  private dragSafetyCleanup: (() => void) | null = null;
  private positionSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private shortcut = "";
  private pointAndChatShortcut = "";
  private readonly pointAndChatOverlay: PointAndChatOverlay;
  private lastStep = "";
  private lastStepAt = 0;
  private queuedNoticeCount = 0;
  private scheduleTimer: ReturnType<typeof setInterval> | null = null;
  private pendingOpenInput = false;
  private lastSleepState: boolean | null = null;
  private failedRuns = new Set<string>();

  constructor(options: PetWindowOptions) {
    this.options = options;
    this.settings = readSettings(this.settingsPath);
    this.positions = readPositions(this.positionsPath);
    this.pointAndChatOverlay = new PointAndChatOverlay({
      devUrl: options.devUrl,
      getSelectedAgentId: () => this.selectedAgentId,
      inspectForegroundWindow: options.inspectForegroundWindow,
      addAttachment: options.addAttachment,
      sendPrompt: options.sendPrompt,
      onDispatched: (prompt, agentId) => {
        this.showPet();
        this.publish({ type: "prompt-sent", prompt });
        this.publishNotice(
          {
            id: crypto.randomUUID(),
            kind: "info",
            title: "Point & Chat sent",
            summary: "Inspecting selected screen region…",
            agentId,
            transient: true,
          },
          "step",
        );
      },
    });
    this.createTray();
    this.applyLaunchSetting();
    this.registerShortcut();
    if (this.settings.enabled) this.showPet();
    this.scheduleTimer = setInterval(() => this.publishSleepState(), 30_000);
    this.publishSleepState();
    this.registerIpc();
    screen.on("display-metrics-changed", () => this.repositionToBounds());
    screen.on("display-removed", () => this.repositionToBounds());
  }

  getSettings(): PetSettings {
    return { ...this.settings, recentPrompts: [...this.settings.recentPrompts] };
  }

  setAgentContext(agentId: string): void {
    this.selectedAgentId = String(agentId ?? "");
  }

  publishLocalApproval(frame: {
    runId: string;
    actionId: string;
    command: string;
    agentId?: string;
  }): void {
    const notice: PetNotice = {
      id: crypto.randomUUID(),
      kind: "confirmation",
      title: "Local command approval",
      summary: frame.command.slice(0, 180),
      runId: frame.runId,
      agentId: frame.agentId,
      localFrame: { runId: frame.runId, actionId: frame.actionId },
    };
    this.publishNotice(notice, "approval");
  }

  publishAgentFrame(frame: Record<string, unknown>): void {
    const type = String(frame.type ?? "");
    const runId = typeof frame.runId === "string" ? frame.runId : undefined;
    const agentId = typeof frame.agentId === "string" ? frame.agentId : undefined;
    if (type === "activity" || type === "toolStart") {
      const label =
        typeof frame.label === "string"
          ? frame.label
          : typeof frame.toolName === "string"
            ? `Using ${frame.toolName}`
            : "DeadLetterBot is working on your task";
      if (Date.now() - this.lastStepAt < 900 && label === this.lastStep) return;
      this.lastStep = label;
      this.lastStepAt = Date.now();
      this.publishNotice(
        {
          id: crypto.randomUUID(),
          kind: "info",
          title: "Working",
          summary: label,
          runId,
          agentId,
          transient: true,
        },
        "step",
      );
      return;
    }
    if (type === "needsApproval") {
      this.publishNotice(
        {
          id: crypto.randomUUID(),
          kind: "confirmation",
          title: "Approval needed",
          summary:
            typeof frame.actionDescription === "string"
              ? frame.actionDescription
              : "Waiting for permission to continue.",
          runId,
          agentId,
          actionId: typeof frame.actionId === "string" ? frame.actionId : undefined,
        },
        "approval",
      );
      return;
    }
    if (type === "secureHandoff") {
      this.publishNotice(
        {
          id: crypto.randomUUID(),
          kind: "input",
          title: "DeadLetterBot needs you",
          summary:
            typeof frame.reason === "string"
              ? frame.reason
              : "Take over the agent screen to continue.",
          runId,
          agentId,
          takeover: true,
        },
        "input",
      );
      return;
    }
    if (["needsInput", "inputRequired", "requestInput", "userInputRequired"].includes(type)) {
      this.publishNotice(
        {
          id: crypto.randomUUID(),
          kind: "input",
          title: "Reply needed",
          summary:
            typeof frame.message === "string"
              ? frame.message
              : "Open the task to provide the information DeadLetterBot needs.",
          runId,
          agentId,
        },
        "input",
      );
      return;
    }
    if (type === "settled") {
      if (runId && this.failedRuns.has(runId)) {
        this.failedRuns.delete(runId);
        return;
      }
      this.publishNotice(
        {
          id: crypto.randomUUID(),
          kind: "info",
          title: "Task complete",
          summary: "DeadLetterBot finished the task.",
          runId,
          agentId,
          transient: true,
        },
        "done",
      );
      return;
    }
    if (type === "error") {
      if (runId) this.failedRuns.add(runId);
      this.publishNotice(
        {
          id: crypto.randomUUID(),
          kind: "info",
          title: "Task failed",
          summary:
            typeof frame.message === "string"
              ? frame.message
              : "DeadLetterBot could not finish the task.",
          runId,
          agentId,
          transient: true,
        },
        "failed",
      );
    }
  }

  destroy(): void {
    if (this.scheduleTimer) clearInterval(this.scheduleTimer);
    this.scheduleTimer = null;
    if (this.shortcut) globalShortcut.unregister(this.shortcut);
    if (this.pointAndChatShortcut) globalShortcut.unregister(this.pointAndChatShortcut);
    this.pointAndChatOverlay.destroy();
    this.tray?.destroy();
    this.tray = null;
    this.petWindow?.destroy();
    this.petWindow = null;
  }

  private effectiveDnd(): boolean {
    if (this.settings.doNotDisturb) return true;
    if (!this.settings.dndScheduleEnabled) return false;
    const toMinutes = (value: string) => {
      const [hours, minutes] = value.split(":").map(Number);
      return (hours ?? 0) * 60 + (minutes ?? 0);
    };
    const now = new Date();
    const current = now.getHours() * 60 + now.getMinutes();
    const start = toMinutes(this.settings.dndStart);
    const end = toMinutes(this.settings.dndEnd);
    return start <= end ? current >= start && current < end : current >= start || current < end;
  }

  private publishSleepState(): void {
    const sleeping = this.effectiveDnd();
    if (this.lastSleepState !== sleeping) {
      this.lastSleepState = sleeping;
      this.publish({ type: "sleep", sleeping });
    }
    this.updateTrayMenu();
  }

  publishCompanionState(state: unknown): void {
    this.ensureWindow().webContents.send("companion:state", state);
  }

  private publish(event: PetBridgeEvent): void {
    this.petWindow?.webContents.send("pet:event", event);
  }

  private publishNotice(
    notice: PetNotice,
    category: "step" | "done" | "failed" | "approval" | "input",
  ): void {
    if (this.effectiveDnd()) return;
    const enabled =
      category === "step"
        ? this.settings.notifySteps
        : category === "done"
          ? this.settings.notifyDone
          : category === "failed"
            ? this.settings.notifyFailed
            : category === "approval"
              ? this.settings.notifyApprovals
              : this.settings.notifyInput;
    if (!enabled) return;
    this.queuedNoticeCount += 1;
    this.publish({ type: "notice", notice, queuedCount: this.queuedNoticeCount });
    if (
      (!this.petWindow?.isVisible() || !this.options.getMainWindow()?.isFocused()) &&
      Notification.isSupported()
    ) {
      const notification = new Notification({ title: notice.title, body: notice.summary });
      notification.on("click", () => this.focusMain());
      notification.show();
    }
  }

  private settingsChanged(): void {
    try {
      writeFileSync(this.settingsPath, JSON.stringify(this.settings, null, 2), "utf8");
    } catch (error) {
      console.warn("[desktop] could not save DeadLetterBot settings", error);
    }
    this.applyLaunchSetting();
    this.registerShortcut();
    this.tray?.setImage(createTrayIcon(this.settings.brandTheme));
    this.updateTrayMenu();
    if (!this.settings.enabled) this.petWindow?.hide();
    else if (!this.manualHidden) this.showPet();
    const snapshot = this.getSettings();
    this.options.getMainWindow()?.webContents.send("pet:settings", snapshot);
    this.petWindow?.webContents.send("pet:settings", snapshot);
    this.publish({ type: "settings", settings: snapshot });
    this.publishSleepState();
  }

  private applyLaunchSetting(): void {
    try {
      app.setLoginItemSettings({ openAtLogin: this.settings.launchOnLogin });
    } catch (error) {
      console.warn("[desktop] could not update launch-on-login", error);
    }
  }

  private updateSettings(patch: Partial<PetSettings>): PetSettings {
    const next = { ...this.settings, ...patch };
    next.size = next.size === "S" || next.size === "L" ? next.size : "M";
    const shortcutPattern =
      /^(?:Ctrl|Alt|Shift|Super|CommandOrControl)(?:\+(?:Ctrl|Alt|Shift|AltGraph|Super|Space|[A-Za-z0-9]+)){1,3}$/;
    const shortcut = typeof next.shortcut === "string" ? next.shortcut.trim().slice(0, 80) : "";
    next.shortcut = shortcutPattern.test(shortcut) ? shortcut : this.settings.shortcut;
    const pointShortcut =
      typeof next.pointAndChatShortcut === "string"
        ? next.pointAndChatShortcut.trim().slice(0, 80)
        : "";
    next.pointAndChatShortcut = shortcutPattern.test(pointShortcut)
      ? pointShortcut
      : this.settings.pointAndChatShortcut || DEFAULT_PET_SETTINGS.pointAndChatShortcut;
    next.dndStart = validClock(next.dndStart, this.settings.dndStart);
    next.dndEnd = validClock(next.dndEnd, this.settings.dndEnd);
    next.recentPrompts = this.settings.recentPrompts.slice(0, 3);
    this.settings = next;
    this.settingsChanged();
    return this.getSettings();
  }

  private updateRecentPrompt(prompt: string): PetSettings {
    const trimmed = prompt.trim().slice(0, 200);
    if (!trimmed) return this.getSettings();
    this.settings.recentPrompts = [
      trimmed,
      ...this.settings.recentPrompts.filter((item) => item !== trimmed),
    ].slice(0, 3);
    this.settingsChanged();
    return this.getSettings();
  }

  private registerShortcut(): void {
    if (this.shortcut) globalShortcut.unregister(this.shortcut);
    if (this.pointAndChatShortcut) globalShortcut.unregister(this.pointAndChatShortcut);
    if (!this.settings.enabled) {
      this.shortcut = "";
      this.pointAndChatShortcut = "";
      return;
    }
    const accelerator =
      process.platform === "darwin"
        ? this.settings.shortcut.replace(/^Ctrl\+/, "CommandOrControl+")
        : this.settings.shortcut;
    this.shortcut = accelerator;
    try {
      if (!globalShortcut.register(accelerator, () => this.openInput()))
        console.warn(`[desktop] DeadLetterBot shortcut unavailable: ${accelerator}`);
    } catch (error) {
      console.warn(`[desktop] invalid DeadLetterBot shortcut: ${accelerator}`, error);
    }

    const rawPointShortcut =
      this.settings.pointAndChatShortcut || DEFAULT_PET_SETTINGS.pointAndChatShortcut;
    const pointAccelerator =
      process.platform === "darwin"
        ? rawPointShortcut.replace(/^Ctrl\+/, "CommandOrControl+")
        : rawPointShortcut;
    if (pointAccelerator && pointAccelerator !== accelerator) {
      this.pointAndChatShortcut = pointAccelerator;
      try {
        if (!globalShortcut.register(pointAccelerator, () => void this.pointAndChatOverlay.open()))
          console.warn(`[desktop] Point & Chat shortcut unavailable: ${pointAccelerator}`);
      } catch (error) {
        console.warn(`[desktop] invalid Point & Chat shortcut: ${pointAccelerator}`, error);
      }
    } else {
      this.pointAndChatShortcut = "";
    }
  }

  private createTray(): void {
    this.tray = new Tray(createTrayIcon(this.settings.brandTheme));
    this.tray.setToolTip("DeadLetterBot");
    this.tray.on("double-click", () => this.togglePet());
    this.updateTrayMenu();
  }

  private updateTrayMenu(): void {
    if (!this.tray) return;
    const visible = Boolean(this.petWindow?.isVisible()) && !this.manualHidden;
    const menu = Menu.buildFromTemplate([
      { label: visible ? "Hide companion" : "Show companion", click: () => this.togglePet() },
      { label: "Point & Chat region", click: () => void this.pointAndChatOverlay.open() },
      { type: "separator" },
      {
        label: "Do Not Disturb",
        type: "checkbox",
        checked: this.effectiveDnd(),
        click: () => {
          if (this.settings.doNotDisturb) this.updateSettings({ doNotDisturb: false });
          else if (this.settings.dndScheduleEnabled && this.effectiveDnd())
            this.updateSettings({ dndScheduleEnabled: false });
          else this.updateSettings({ doNotDisturb: true });
        },
      },
      { label: "Settings", click: () => this.openSettings() },
      { type: "separator" },
      { label: "Quit DeadLetterBot", click: () => app.quit() },
    ]);
    this.tray.setContextMenu(menu);
  }

  private primaryPosition(): { display: Display; position: PetPosition } {
    const pointerDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const savedDisplay = this.positions.activeDisplayId
      ? screen.getAllDisplays().find((item) => String(item.id) === this.positions.activeDisplayId)
      : undefined;
    const display =
      savedDisplay ??
      (this.positions.positions[String(pointerDisplay.id)]
        ? pointerDisplay
        : screen.getPrimaryDisplay());
    const saved = this.positions.positions[String(display.id)];
    const position = saved ?? {
      x: display.workArea.x + display.workArea.width - PILL_WIDTH - 16,
      y: display.workArea.y + display.workArea.height - PILL_HEIGHT - 16,
    };
    return { display, position: clampPosition(position, display.workArea) };
  }

  private ensureWindow(): BrowserWindow {
    if (this.petWindow && !this.petWindow.isDestroyed()) return this.petWindow;
    const { position } = this.primaryPosition();
    this.petWindow = new BrowserWindow({
      title: "DeadLetterBot",
      width: PILL_WIDTH,
      height: PILL_HEIGHT,
      x: position.x,
      y: position.y,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      alwaysOnTop: true,
      skipTaskbar: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      focusable: true,
      show: false,
      webPreferences: {
        preload: join(__dirname, "../preload.js"),
        partition: COMPANION_PARTITION,
        additionalArguments: [COMPANION_ARG],
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    this.petWindow.webContents.setBackgroundThrottling(false);
    this.petWindow.setAlwaysOnTop(true, "screen-saver");
    this.petWindow.setIgnoreMouseEvents(true, { forward: true });
    const devUrl = this.options.devUrl ?? (!app.isPackaged ? "http://127.0.0.1:5173" : undefined);
    if (devUrl)
      void this.petWindow.loadURL(new URL("pet.html", `${devUrl.replace(/\/$/, "")}/`).toString());
    else void this.petWindow.loadFile(join(__dirname, "../../dist/pet.html"));
    this.petWindow.webContents.on("did-finish-load", () => {
      if (this.pendingOpenInput) {
        this.pendingOpenInput = false;
        this.publish({ type: "open-input" });
      }
      this.publish({ type: "settings", settings: this.getSettings() });
      this.publishSleepState();
    });
    this.petWindow.on("closed", () => {
      this.stopDragLoop();
      this.dragging = null;
      this.petWindow = null;
    });
    if (!app.isPackaged)
      this.petWindow.webContents.on("console-message", (_event, level, message) => {
        if (level >= 2) console.error("[pet renderer]", message);
      });
    return this.petWindow;
  }

  showPet(): void {
    this.manualHidden = false;
    const window = this.ensureWindow();
    if (!window.isVisible()) window.showInactive();
    this.updateTrayMenu();
  }

  private hidePet(): void {
    this.manualHidden = true;
    this.petWindow?.hide();
    this.updateTrayMenu();
  }

  private togglePet(): void {
    if (this.petWindow?.isVisible() && !this.manualHidden) this.hidePet();
    else this.showPet();
  }

  private openSettings(): void {
    const window = this.options.getMainWindow();
    if (!window || window.isDestroyed()) return;
    window.show();
    window.focus();
    window.webContents.send("pet:open-settings");
  }

  private openInput(): void {
    this.showPet();
    if (!this.petWindow?.webContents.isLoading()) this.publish({ type: "open-input" });
    else this.pendingOpenInput = true;
    this.setExpanded(true);
  }

  private focusMain(): void {
    const window = this.options.getMainWindow();
    if (!window || window.isDestroyed()) return;
    window.show();
    window.focus();
  }

  private focusTask(task: { agentId?: string; runId?: string }): void {
    const window = this.options.getMainWindow();
    if (!window || window.isDestroyed()) return;
    window.show();
    window.focus();
    window.webContents.send("pet:focus-task", { agentId: task.agentId, runId: task.runId });
  }

  private setExpanded(expanded: boolean): void {
    this.expanded = expanded;
    const window = this.ensureWindow();
    const width = expanded ? PILL_WIDTH : PILL_WIDTH;
    const height = expanded ? 88 : PILL_HEIGHT;
    const current = window.getBounds();
    const idleX = current.x + current.width - PILL_WIDTH;
    const idleY = current.y + current.height - PILL_HEIGHT;
    const display = screen.getDisplayNearestPoint({
      x: current.x + current.width / 2,
      y: current.y + current.height / 2,
    });
    const area = display.workArea;
    const x = Math.min(Math.max(idleX + PILL_WIDTH - width, area.x), area.x + area.width - width);
    const y = Math.min(
      Math.max(idleY + PILL_HEIGHT - height, area.y),
      area.y + area.height - height,
    );
    window.setBounds({ x, y, width, height }, false);
    this.interactive = false;
    window.setIgnoreMouseEvents(false, { forward: true });
  }

  private setInteractive(interactive: boolean): void {
    this.interactive = interactive;
    this.petWindow?.setIgnoreMouseEvents(!interactive, { forward: true });
  }

  private startDrag(): void {
    const window = this.ensureWindow();
    const bounds = window.getBounds();
    const cursor = screen.getCursorScreenPoint();
    this.stopDragLoop();
    this.dragging = {
      offset: dragOffset(cursor, { x: bounds.x, y: bounds.y }),
      width: bounds.width,
      height: bounds.height,
      lastX: bounds.x,
      lastY: bounds.y,
      startedAt: Date.now(),
    };
    this.attachDragSafety(window);
    this.dragTimer = setInterval(() => this.tickDrag(), PET_DRAG_TICK_MS);
    this.tickDrag();
  }

  private tickDrag(): void {
    if (!this.dragging) {
      this.stopDragLoop();
      return;
    }
    if (!this.petWindow || this.petWindow.isDestroyed()) {
      this.endDrag();
      return;
    }
    if (Date.now() - this.dragging.startedAt >= PET_DRAG_MAX_MS) {
      this.endDrag();
      return;
    }
    try {
      const cursor = screen.getCursorScreenPoint();
      const next = nextDragBounds(
        cursor,
        this.dragging.offset,
        { width: this.dragging.width, height: this.dragging.height },
        { x: this.dragging.lastX, y: this.dragging.lastY },
      );
      if (!next) return;
      this.petWindow.setBounds(next, false);
      this.dragging.lastX = next.x;
      this.dragging.lastY = next.y;
    } catch (error) {
      console.warn("[desktop] DeadLetterBot drag tick failed", error);
      this.endDrag();
    }
  }

  private attachDragSafety(window: BrowserWindow): void {
    this.detachDragSafety();
    const onStop = () => this.endDrag();
    window.on("blur", onStop);
    window.on("hide", onStop);
    this.dragSafetyCleanup = () => {
      if (!window.isDestroyed()) {
        window.removeListener("blur", onStop);
        window.removeListener("hide", onStop);
      }
      this.dragSafetyCleanup = null;
    };
  }

  private detachDragSafety(): void {
    this.dragSafetyCleanup?.();
    this.dragSafetyCleanup = null;
  }

  private stopDragLoop(): void {
    if (this.dragTimer) {
      clearInterval(this.dragTimer);
      this.dragTimer = null;
    }
    this.detachDragSafety();
  }

  private scheduleSavePositions(): void {
    if (this.positionSaveTimer) clearTimeout(this.positionSaveTimer);
    this.positionSaveTimer = setTimeout(() => {
      this.positionSaveTimer = null;
      void writeFile(this.positionsPath, JSON.stringify(this.positions, null, 2), "utf8").catch(
        (error) => {
          console.warn("[desktop] could not save DeadLetterBot position", error);
        },
      );
    }, PET_POSITION_SAVE_MS);
  }

  private endDrag(): void {
    const wasDragging = this.dragging !== null || this.dragTimer !== null;
    this.stopDragLoop();
    this.dragging = null;
    if (!wasDragging || !this.petWindow || this.petWindow.isDestroyed()) return;
    const bounds = this.petWindow.getBounds();
    let idle = {
      x: bounds.x + bounds.width - PILL_WIDTH,
      y: bounds.y + bounds.height - PILL_HEIGHT,
    };
    const display = screen.getDisplayNearestPoint({ x: idle.x + 80, y: idle.y + 80 });
    const area = display.workArea;
    const right = area.x + area.width - PILL_WIDTH;
    const bottom = area.y + area.height - PILL_HEIGHT;
    if (idle.x < area.x + 24) idle.x = area.x;
    else if (idle.x > right - 24) idle.x = right;
    if (idle.y < area.y + 24) idle.y = area.y;
    else if (idle.y > bottom - 24) idle.y = bottom;
    idle = clampPosition(idle, area);
    this.positions.positions[String(display.id)] = idle;
    this.positions.activeDisplayId = String(display.id);
    this.scheduleSavePositions();
    this.setExpanded(this.expanded);
  }

  private repositionToBounds(): void {
    if (!this.petWindow || this.petWindow.isDestroyed()) return;
    const bounds = this.petWindow.getBounds();
    const display = screen.getDisplayNearestPoint({
      x: bounds.x + bounds.width / 2,
      y: bounds.y + bounds.height / 2,
    });
    const idle = this.positions.positions[String(display.id)] ?? { x: bounds.x, y: bounds.y };
    const width = PILL_WIDTH;
    const height = this.expanded ? 88 : PILL_HEIGHT;
    const pos = clampPosition(
      { x: idle.x + PILL_WIDTH - width, y: idle.y + PILL_HEIGHT - height },
      display.workArea,
      width,
      height,
    );
    this.petWindow.setBounds({ ...pos, width, height }, false);
  }

  private resetPosition(): void {
    this.positions = { positions: {} };
    const { display, position } = this.primaryPosition();
    this.positions.positions[String(display.id)] = position;
    this.positions.activeDisplayId = String(display.id);
    this.scheduleSavePositions();
    const window = this.ensureWindow();
    const width = PILL_WIDTH;
    const height = this.expanded ? 88 : PILL_HEIGHT;
    window.setBounds(
      { x: position.x + PILL_WIDTH - width, y: position.y + PILL_HEIGHT - height, width, height },
      false,
    );
  }

  private registerIpc(): void {
    ipcMain.handle("pet:get-settings", (event) => {
      if (
        event.sender !== this.petWindow?.webContents &&
        event.sender !== this.options.getMainWindow()?.webContents
      )
        throw new Error("Companion settings are unavailable here");
      return this.getSettings();
    });
    ipcMain.handle("pet:update-settings", (event, patch: Partial<PetSettings>) => {
      if (event.sender !== this.options.getMainWindow()?.webContents)
        throw new Error("settings can only be changed from DeadLetterBot");
      return this.updateSettings(patch ?? {});
    });
    ipcMain.handle("pet:set-context", (event, agentId: string) => {
      if (event.sender !== this.options.getMainWindow()?.webContents)
        throw new Error("agent context can only be set from DeadLetterBot");
      this.setAgentContext(agentId);
    });
    ipcMain.handle(
      "pet:submit",
      (event, request: { prompt?: string; attachments?: PetAttachment[] }) => {
        if (event.sender !== this.petWindow?.webContents)
          throw new Error("tasks can only be submitted from the companion");
        const prompt = String(request?.prompt ?? "").trim();
        const attachments = Array.isArray(request?.attachments)
          ? request.attachments.slice(0, 8)
          : [];
        if (!this.selectedAgentId)
          throw new Error("Choose an agent in DeadLetterBot before sending a task");
        if (!prompt && attachments.length === 0) throw new Error("Enter a prompt or attach a file");
        this.options.sendPrompt(this.selectedAgentId, prompt, attachments, crypto.randomUUID());
        this.publish({ type: "prompt-sent", prompt });
        return true;
      },
    );
    ipcMain.handle(
      "pet:add-attachment",
      (event, file: { name?: string; mimeType?: string; dataBase64?: string }) => {
        if (event.sender !== this.petWindow?.webContents)
          throw new Error("attachments can only be added from the companion");
        if (!this.selectedAgentId)
          throw new Error("Choose an agent in DeadLetterBot before attaching a file");
        if (!file?.dataBase64 || file.dataBase64.length > 14_000_000)
          throw new Error("Attachment exceeds 10 MB");
        return this.options.addAttachment(this.selectedAgentId, {
          name: String(file.name ?? "attachment").slice(0, 255),
          mimeType: String(file.mimeType ?? "application/octet-stream").slice(0, 120),
          dataBase64: file.dataBase64,
        });
      },
    );
    ipcMain.handle(
      "pet:decision",
      (
        event,
        request: {
          agentId?: string;
          runId?: string;
          actionId?: string;
          decision?: "allow_once" | "deny";
        },
      ) => {
        if (event.sender !== this.petWindow?.webContents)
          throw new Error("decisions can only be made from the companion");
        if (
          !request?.agentId ||
          !request.runId ||
          !request.actionId ||
          (request.decision !== "allow_once" && request.decision !== "deny")
        )
          throw new Error("invalid approval decision");
        this.options.sendFrame({
          type: "approve",
          agentId: request.agentId,
          runId: request.runId,
          actionId: request.actionId,
          decision: request.decision,
        });
        return true;
      },
    );
    ipcMain.handle(
      "pet:local-decision",
      (event, choice: ApprovalChoice, frame: { runId?: string; actionId?: string }) => {
        if (event.sender !== this.petWindow?.webContents)
          throw new Error("decisions can only be made from the companion");
        if (!frame?.runId || !frame.actionId) throw new Error("invalid local approval");
        this.options.localDecision(choice, { runId: frame.runId, actionId: frame.actionId });
      },
    );
    ipcMain.handle("pet:recent-prompt", (event, prompt: string) => {
      if (event.sender !== this.petWindow?.webContents)
        throw new Error("recent prompts can only be updated from the companion");
      return this.updateRecentPrompt(String(prompt ?? ""));
    });
    ipcMain.handle("pet:set-expanded", (event, expanded: boolean) => {
      if (event.sender !== this.petWindow?.webContents) throw new Error("pet window only");
      this.setExpanded(Boolean(expanded));
    });
    ipcMain.handle("pet:set-interactive", (event, interactive: boolean) => {
      if (event.sender !== this.petWindow?.webContents) throw new Error("pet window only");
      this.setInteractive(Boolean(interactive));
    });
    ipcMain.on("pet:drag-start", (event) => {
      if (event.sender !== this.petWindow?.webContents) return;
      this.startDrag();
    });
    ipcMain.on("pet:drag-end", (event) => {
      if (event.sender !== this.petWindow?.webContents) return;
      this.endDrag();
    });
    ipcMain.handle("pet:focus-main", (event) => {
      if (event.sender !== this.petWindow?.webContents) throw new Error("pet window only");
      this.focusMain();
    });
    ipcMain.handle("pet:focus-task", (event, task: { agentId?: string; runId?: string }) => {
      if (event.sender !== this.petWindow?.webContents) throw new Error("pet window only");
      this.focusTask(task ?? {});
    });
    ipcMain.handle("pet:reset-position", (event) => {
      if (event.sender !== this.options.getMainWindow()?.webContents)
        throw new Error("position can only be reset from DeadLetterBot");
      this.resetPosition();
    });
    ipcMain.on("pet:open-settings", (event) => {
      if (event.sender !== this.petWindow?.webContents) return;
      this.openSettings();
    });
    ipcMain.on("pet:main-settings-opened", (event) => {
      if (event.sender !== this.options.getMainWindow()?.webContents) return;
      this.publish({ type: "settings", settings: this.getSettings() });
    });
  }
}
