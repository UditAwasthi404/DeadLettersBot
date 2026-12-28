import { join } from "node:path";
import {
  BrowserWindow,
  type Display,
  type NativeImage,
  app,
  desktopCapturer,
  ipcMain,
  screen,
} from "electron";
import { COMPANION_ARG, COMPANION_PARTITION } from "../companion-session";
import { formatPointAndChatPrompt, logicalSelectionToPhysicalCrop } from "./point-chat-math";
import type { PointChatInitPayload, PointChatSubmitPayload } from "./types";

export interface ForegroundWindowMetadata {
  title: string;
  app: string;
  pid?: number;
  masterBotId?: string | null;
}

type OverlayAttachment = {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  uri: string;
};

export interface PointAndChatOverlayOptions {
  devUrl?: string;
  getSelectedAgentId: () => string;
  inspectForegroundWindow?: () => Promise<ForegroundWindowMetadata>;
  addAttachment: (
    agentId: string,
    file: { name: string; mimeType: string; dataBase64: string },
  ) => Promise<OverlayAttachment>;
  sendPrompt: (
    agentId: string,
    prompt: string,
    attachments: OverlayAttachment[],
    nonce: string,
  ) => void;
  onDispatched?: (prompt: string, agentId: string) => void;
}

export class PointAndChatOverlay {
  private readonly options: PointAndChatOverlayOptions;
  private overlayWindow: BrowserWindow | null = null;
  private activeCapture: {
    image: NativeImage;
    display: Display;
    init: PointChatInitPayload;
    masterBotId: string | null;
  } | null = null;
  private opening = false;

  constructor(options: PointAndChatOverlayOptions) {
    this.options = options;
    this.registerIpc();
  }

  async open(): Promise<void> {
    if (this.opening) return;
    if (this.overlayWindow && !this.overlayWindow.isDestroyed() && this.overlayWindow.isVisible()) {
      this.close();
      return;
    }
    this.opening = true;
    try {
      const cursor = screen.getCursorScreenPoint();
      const display = screen.getDisplayNearestPoint(cursor);
      const scaleFactor = display.scaleFactor || 1;
      const physicalW = Math.max(1, Math.round(display.bounds.width * scaleFactor));
      const physicalH = Math.max(1, Math.round(display.bounds.height * scaleFactor));

      // Capture foreground window metadata BEFORE showing the overlay so we don't inspect our own window.
      let meta: ForegroundWindowMetadata = { title: "", app: "", masterBotId: null };
      if (this.options.inspectForegroundWindow) {
        meta = await this.options.inspectForegroundWindow().catch(() => meta);
      }

      const sources = await desktopCapturer.getSources({
        types: ["screen", ...(meta.title ? [] : (["window"] as const))],
        thumbnailSize: { width: physicalW, height: physicalH },
        fetchWindowIcons: false,
      });

      const screenSource =
        sources.find((item) => item.display_id === String(display.id)) ??
        sources.find((item) => item.id.startsWith("screen:")) ??
        sources[0];
      if (!screenSource || screenSource.thumbnail.isEmpty()) {
        console.warn("[desktop] Point & Chat screen capture unavailable");
        return;
      }

      if (!meta.title) {
        const topWin = sources.find(
          (item) =>
            item.id.startsWith("window:") && item.name && !item.name.includes("DeadLetterBot"),
        );
        if (topWin) {
          meta = { ...meta, title: topWin.name };
        }
      }

      const init: PointChatInitPayload = {
        previewDataUrl: screenSource.thumbnail.toDataURL(),
        app: meta.app,
        title: meta.title,
        ...(meta.pid ? { pid: meta.pid } : {}),
        displayBounds: { ...display.bounds },
        scaleFactor,
      };
      this.activeCapture = {
        image: screenSource.thumbnail,
        display,
        init,
        masterBotId: meta.masterBotId ?? null,
      };

      const win = this.ensureWindow(display);
      win.setBounds(display.bounds, false);
      if (!win.webContents.isLoading()) {
        win.webContents.send("point-chat:init", init);
      }
      win.show();
      win.focus();
    } catch (error) {
      console.warn("[desktop] failed to open Point & Chat overlay", error);
    } finally {
      this.opening = false;
    }
  }

  close(): void {
    this.activeCapture = null;
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      this.overlayWindow.hide();
    }
  }

  destroy(): void {
    this.activeCapture = null;
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      this.overlayWindow.destroy();
    }
    this.overlayWindow = null;
  }

  private ensureWindow(display: Display): BrowserWindow {
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      return this.overlayWindow;
    }
    const win = new BrowserWindow({
      title: "DeadLetterBot Point & Chat",
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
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
      },
    });
    win.setAlwaysOnTop(true, "screen-saver");
    const devUrl = this.options.devUrl ?? (!app.isPackaged ? "http://127.0.0.1:5173" : undefined);
    if (devUrl) {
      void win.loadURL(new URL("point-chat.html", `${devUrl.replace(/\/$/, "")}/`).toString());
    } else {
      void win.loadFile(join(__dirname, "../../dist/point-chat.html"));
    }
    win.webContents.on("did-finish-load", () => {
      if (this.activeCapture) {
        win.webContents.send("point-chat:init", this.activeCapture.init);
      }
    });
    win.on("closed", () => {
      this.overlayWindow = null;
      this.activeCapture = null;
    });
    this.overlayWindow = win;
    return win;
  }

  private registerIpc(): void {
    ipcMain.handle("point-chat:get-init", (event) => {
      if (event.sender !== this.overlayWindow?.webContents) return null;
      return this.activeCapture?.init ?? null;
    });

    ipcMain.handle("point-chat:cancel", (event) => {
      if (event.sender !== this.overlayWindow?.webContents) return;
      this.close();
    });

    ipcMain.handle("point-chat:submit", async (event, payload: PointChatSubmitPayload) => {
      if (event.sender !== this.overlayWindow?.webContents) {
        return { ok: false, error: "Point & Chat is unavailable from this window" };
      }
      const capture = this.activeCapture;
      if (!capture) {
        this.close();
        return { ok: false, error: "Screen capture expired; press the shortcut again." };
      }
      const agentId = this.options.getSelectedAgentId() || capture.masterBotId || "";
      if (!agentId) {
        return {
          ok: false,
          error: "Select an agent in DeadLetterBot first so Point & Chat knows who to send to.",
        };
      }

      const imageSize = capture.image.getSize();
      const physicalCrop = logicalSelectionToPhysicalCrop(
        payload.rect,
        {
          bounds: capture.display.bounds,
          scaleFactor: capture.display.scaleFactor || 1,
        },
        imageSize,
      );
      const croppedPngBase64 = capture.image.crop(physicalCrop).toPNG().toString("base64");
      const fullPrompt = formatPointAndChatPrompt(payload.prompt ?? "", {
        app: capture.init.app,
        title: capture.init.title,
      });

      // Close the overlay immediately so the user can keep working right away.
      this.close();

      void (async () => {
        try {
          const attachment = await this.options.addAttachment(agentId, {
            name: `point-chat-${Date.now()}.png`,
            mimeType: "image/png",
            dataBase64: croppedPngBase64,
          });
          this.options.sendPrompt(agentId, fullPrompt, [attachment], crypto.randomUUID());
          this.options.onDispatched?.(fullPrompt, agentId);
        } catch (error) {
          console.warn("[desktop] Point & Chat dispatch failed", error);
        }
      })();

      return { ok: true };
    });
  }
}
