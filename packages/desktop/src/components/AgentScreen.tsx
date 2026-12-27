import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Check,
  ChevronRight,
  Clock,
  Eye,
  Globe,
  Minimize2,
  MonitorX,
  MousePointer2,
  Pause,
  Play,
  RefreshCw,
  Square,
  SquareTerminal,
  X,
} from "../design/icons/index.ts";
import { agentDeskFor } from "../design/theme-rasters.ts";
import { t } from "../i18n/index.ts";
import {
  DEFAULT_FRAME_HEIGHT,
  DEFAULT_FRAME_WIDTH,
  type FitRect,
  containRect,
} from "../screen-fit.ts";
import { useOptionalThemeMode } from "../theme.tsx";
import { AgentAvatar } from "./AgentAvatar.tsx";
import { AppButton } from "./AppButton.tsx";
import { LivePill } from "./LivePill.tsx";
import { PlanChecklist, type PlanStep } from "./PlanChecklist.tsx";
import { Spinner } from "./Spinner.tsx";
import { Timeline, type TimelineEvent } from "./Timeline.tsx";

export type ScreenMode = "view" | "control" | "handoff";
export type ScreenPhase = "connecting" | "live" | "error";
export type DesktopApp = "browser" | "terminal";
export type ScreenPresentation = "docked" | "expanded" | "fullscreen";

const MODE_LABEL: Record<ScreenMode, string> = {
  view: "Agent is working",
  control: "You're in control",
  handoff: "Waiting for you",
};

export type AgentPointer = { x: number; y: number; click?: boolean };

type AgentScreenProps = {
  presentation?: ScreenPresentation;
  mode: ScreenMode;
  phase: ScreenPhase;
  botName: string;
  modelLabel?: string;
  status: string;
  error: string;
  reason?: string;
  paused?: boolean;
  interactive: boolean;
  activeApp?: DesktopApp;
  planSteps?: readonly PlanStep[];
  stepProgress?: { step: number; stepBudget: number } | null;
  timeline?: readonly TimelineEvent[];
  agentPointer?: AgentPointer | null;
  stripCollapsed?: boolean;
  canvasRef: (node: HTMLCanvasElement | null) => void;
  /** Optional low-latency WebRTC MediaStream; falls back seamlessly to `canvasRef` RFB when null or interactive. */
  videoStream?: MediaStream | null;
  onRetry: () => void;
  onClose: () => void;
  onSetMode: (mode: "view" | "control") => void;
  onReturnControl: () => void;
  onTogglePause?: () => void;
  onStop?: () => void;
  canStop?: boolean;
  onFocusApp?: (app: DesktopApp) => void;
  onPresentationChange?: (next: ScreenPresentation) => void;
  onToggleStrip?: () => void;
  /** stage: 16:9 picture only. The parent owns the header, tabs, and Take over. */
  chrome?: "full" | "stage";
};

function mapFrameToFit(pointer: AgentPointer, fit: FitRect, frameW: number, frameH: number) {
  if (fit.width < 1 || fit.height < 1 || frameW < 1 || frameH < 1) return { x: 0, y: 0 };
  return {
    x: fit.x + (pointer.x / frameW) * fit.width,
    y: fit.y + (pointer.y / frameH) * fit.height,
  };
}

/** Map frame CSS coords onto the stage, honoring object-fit:contain inside the canvas. */
function mapPointerToStage(
  pointer: AgentPointer,
  stage: HTMLElement,
  canvas: HTMLCanvasElement,
  frameW: number,
  frameH: number,
): { x: number; y: number } {
  const stageBounds = stage.getBoundingClientRect();
  const canvasBounds = canvas.getBoundingClientRect();
  const content = containRect(canvasBounds.width, canvasBounds.height, frameW, frameH);
  const mapped = mapFrameToFit(pointer, content, frameW, frameH);
  return {
    x: canvasBounds.left - stageBounds.left + mapped.x,
    y: canvasBounds.top - stageBounds.top + mapped.y,
  };
}

export function AgentScreen({
  presentation = "docked",
  mode,
  phase,
  botName,
  modelLabel = "Default model",
  status,
  error,
  reason,
  paused = false,
  interactive,
  activeApp = "browser",
  planSteps = [],
  stepProgress = null,
  timeline = [],
  agentPointer = null,
  stripCollapsed = false,
  canvasRef,
  videoStream = null,
  onRetry,
  onClose,
  onSetMode,
  onReturnControl,
  onTogglePause,
  onStop,
  canStop = false,
  onFocusApp,
  onPresentationChange,
  onToggleStrip,
  chrome = "full",
}: AgentScreenProps) {
  const theme = useOptionalThemeMode();
  const deskImage = agentDeskFor(theme?.brandTheme ?? "deadletter");
  const controlling = interactive && phase === "live";
  const watching = !interactive && phase === "live";
  const overlay = presentation !== "docked" || controlling || mode === "handoff";
  const subtitle =
    mode === "handoff" && reason ? reason : mode === "view" && status ? status : MODE_LABEL[mode];
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasNodeRef = useRef<HTMLCanvasElement | null>(null);
  const videoNodeRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const video = videoNodeRef.current;
    if (!video) return;
    if (videoStream && !interactive) {
      if (video.srcObject !== videoStream) {
        video.srcObject = videoStream;
      }
      void video.play().catch(() => {});
    } else if (video.srcObject) {
      video.srcObject = null;
    }
  }, [videoStream, interactive]);
  const [fit, setFit] = useState<FitRect>({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    scale: 0,
  });
  const [frameSize, setFrameSize] = useState({
    width: DEFAULT_FRAME_WIDTH,
    height: DEFAULT_FRAME_HEIGHT,
  });
  const [localCursor, setLocalCursor] = useState<{ x: number; y: number } | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number; click?: boolean } | null>(null);
  const [connectingLong, setConnectingLong] = useState(false);
  const [infoTab, setInfoTab] = useState<"activity" | "library">("activity");
  const [suggestionsHidden, setSuggestionsHidden] = useState(false);
  const clock = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  const setCanvasNode = (node: HTMLCanvasElement | null) => {
    canvasNodeRef.current = node;
    canvasRef(node);
    if (!node || node.width < 1 || node.height < 1) return;
    setFrameSize((prev) =>
      prev.width === node.width && prev.height === node.height
        ? prev
        : { width: node.width, height: node.height },
    );
  };

  useEffect(() => {
    if (phase !== "connecting") {
      setConnectingLong(false);
      return;
    }
    const timer = window.setTimeout(() => setConnectingLong(true), 10_000);
    return () => window.clearTimeout(timer);
  }, [phase]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const recompute = () => {
      const node = canvasNodeRef.current;
      const frameW = node && node.width > 0 ? node.width : frameSize.width;
      const frameH = node && node.height > 0 ? node.height : frameSize.height;
      if (node && (node.width !== frameSize.width || node.height !== frameSize.height)) {
        setFrameSize((prev) =>
          prev.width === frameW && prev.height === frameH
            ? prev
            : { width: frameW, height: frameH },
        );
      }
      const bounds = stage.getBoundingClientRect();
      const next = containRect(bounds.width, bounds.height, frameW, frameH);
      setFit((prev) =>
        prev.x === next.x &&
        prev.y === next.y &&
        prev.width === next.width &&
        prev.height === next.height
          ? prev
          : next,
      );
    };

    recompute();
    const resizeObserver = new ResizeObserver(recompute);
    resizeObserver.observe(stage);
    const canvas = canvasNodeRef.current;
    let mutationObserver: MutationObserver | null = null;
    if (canvas) {
      mutationObserver = new MutationObserver(recompute);
      mutationObserver.observe(canvas, { attributes: true, attributeFilter: ["width", "height"] });
    }
    window.addEventListener("resize", recompute);
    return () => {
      resizeObserver.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener("resize", recompute);
    };
  }, [frameSize.width, frameSize.height, overlay, presentation, phase]);

  useEffect(() => {
    if (!watching || !agentPointer) {
      setGhost(null);
      return;
    }
    const stage = stageRef.current;
    const canvas = canvasNodeRef.current;
    const frameW = canvas && canvas.width > 0 ? canvas.width : frameSize.width;
    const frameH = canvas && canvas.height > 0 ? canvas.height : frameSize.height;
    if (stage && canvas && frameW > 0 && frameH > 0) {
      const mapped = mapPointerToStage(agentPointer, stage, canvas, frameW, frameH);
      setGhost({ ...mapped, click: agentPointer.click });
      return;
    }
    if (fit.width >= 1) {
      const mapped = mapFrameToFit(agentPointer, fit, frameW, frameH);
      setGhost({ ...mapped, click: agentPointer.click });
      return;
    }
    setGhost(null);
  }, [watching, agentPointer, fit, frameSize.width, frameSize.height, presentation, phase]);

  const trackCursor = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!controlling) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    setLocalCursor({
      x: event.clientX - bounds.left,
      y: event.clientY - bounds.top,
    });
  };

  const dockedInfo = !overlay;
  const awake =
    phase === "live" ? (paused ? "Paused" : "Awake") : phase === "error" ? "Offline" : "Starting";

  const minimize = () => {
    onPresentationChange?.("docked");
    if (controlling) onSetMode("view");
  };

  const canvasStyle: CSSProperties | undefined = overlay
    ? {
        position: "absolute",
        left: fit.x,
        top: fit.y,
        width: Math.max(0, fit.width),
        height: Math.max(0, fit.height),
      }
    : undefined;

  if (chrome === "stage") {
    return (
      <section
        className={`agent-screen agent-screen--stage no-drag${phase !== "live" ? " is-idle" : ""}`}
        aria-label={`${botName}'s computer`}
      >
        <div ref={stageRef} className="agent-desktop-stage" data-testid="agent-desktop-stage">
          {videoStream && !interactive && (
            <video
              ref={videoNodeRef}
              playsInline
              muted
              autoPlay
              className="agent-screen-canvas agent-screen-video"
              aria-label="Remote agent VM WebRTC video"
              data-testid="agent-screen-video"
            />
          )}
          <canvas
            ref={setCanvasNode}
            width={DEFAULT_FRAME_WIDTH}
            height={DEFAULT_FRAME_HEIGHT}
            className="agent-screen-canvas"
            style={videoStream && !interactive ? { opacity: 0, pointerEvents: "none" } : undefined}
            aria-label="Remote agent VM screen"
            tabIndex={-1}
            data-testid="agent-screen-canvas"
          />
          <div className="agent-desktop-backdrop" aria-hidden="true">
            <img src={deskImage} alt="" />
          </div>
          {phase !== "live" && (
            <div className="agent-screen-overlay">
              {phase === "connecting" ? (
                <Spinner label={t("connecting")} />
              ) : (
                <span>{error || t("displayUnavailable")}</span>
              )}
            </div>
          )}
        </div>
      </section>
    );
  }

  return (
    <section
      className={`agent-screen no-drag agent-screen--${overlay ? "fullscreen" : presentation}${controlling ? " is-controlling" : ""}${watching && overlay ? " is-watching" : ""}`}
      role={dockedInfo ? "region" : "dialog"}
      aria-label={`${botName}'s computer`}
      data-frame-width={frameSize.width}
      data-frame-height={frameSize.height}
      data-fit-width={Math.round(fit.width)}
      data-fit-height={Math.round(fit.height)}
    >
      {overlay && (
        <button
          type="button"
          className="agent-screen-minimize"
          aria-label={t("minimizeComputer")}
          onClick={minimize}
        >
          <Minimize2 size={16} aria-hidden="true" />
        </button>
      )}

      {!overlay && (
        <header className="agent-screen-bar">
          <div className="agent-screen-identity">
            <AgentAvatar kind="agent" name={botName} />
            <div>
              <strong>{botName}</strong>
              <span>{modelLabel}</span>
            </div>
          </div>
          <p className="agent-screen-activity">{subtitle}</p>
          {stepProgress && (
            <div
              className="agent-progress"
              tabIndex={0}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={stepProgress.stepBudget}
              aria-valuenow={stepProgress.step}
              aria-label={t("stepOf", {
                step: String(stepProgress.step),
                total: String(stepProgress.stepBudget),
              })}
            >
              <span
                style={{
                  width: `${Math.min(100, (stepProgress.step / Math.max(1, stepProgress.stepBudget)) * 100)}%`,
                }}
              />
            </div>
          )}
          <LivePill
            live={phase === "live"}
            label={
              phase === "connecting"
                ? t("connecting")
                : phase === "error"
                  ? t("offline")
                  : t("live")
            }
            className={phase === "connecting" ? "is-connecting" : ""}
          />
          <div className="agent-screen-actions">
            {onTogglePause && (
              <AppButton
                type="button"
                className="agent-screen-action-icon"
                onClick={onTogglePause}
                aria-label={paused ? t("resume") : t("pause")}
                title={paused ? t("resume") : t("pause")}
              >
                {paused ? (
                  <Play size={14} aria-hidden="true" />
                ) : (
                  <Pause size={14} aria-hidden="true" />
                )}
                <span className="agent-screen-action-label">
                  {paused ? t("resume") : t("pause")}
                </span>
              </AppButton>
            )}
            {canStop && onStop && (
              <AppButton
                type="button"
                className="stop-button agent-screen-action-icon"
                onClick={onStop}
                aria-label="Stop"
                title="Stop"
              >
                <Square size={12} fill="currentColor" aria-hidden="true" />
                <span className="agent-screen-action-label">Stop</span>
              </AppButton>
            )}
            <AppButton
              type="button"
              className="primary"
              disabled={phase !== "live"}
              onClick={() => {
                onPresentationChange?.("fullscreen");
                onSetMode("control");
              }}
            >
              <MousePointer2 size={14} aria-hidden="true" />
              <span>{t("takeOver")}</span>
            </AppButton>
            {phase !== "connecting" && (
              <AppButton
                type="button"
                className="agent-screen-action-icon"
                onClick={onRetry}
                aria-label={t("reconnect")}
                title={t("reconnect")}
              >
                <RefreshCw size={14} aria-hidden="true" />
              </AppButton>
            )}
            <AppButton
              type="button"
              className="agent-screen-close"
              aria-label={t("closeComputer")}
              onClick={onClose}
            >
              <X size={15} aria-hidden="true" />
            </AppButton>
          </div>
        </header>
      )}

      <div
        className={`agent-desktop${interactive ? " is-interactive" : ""}${overlay ? " agent-desktop--overlay" : ""}`}
      >
        {dockedInfo && (
          <div className="info-profile">
            <AgentAvatar kind="agent" name={botName} />
            <strong>{botName}</strong>
            <span title={modelLabel}>{modelLabel}</span>
          </div>
        )}
        {dockedInfo && (
          <div className="info-tabs" role="tablist" aria-label="Agent details">
            {(["activity", "library"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={infoTab === tab}
                className={infoTab === tab ? "is-selected" : ""}
                onClick={() => setInfoTab(tab)}
              >
                {tab === "activity" ? "Activity" : "Library"}
              </button>
            ))}
          </div>
        )}
        {dockedInfo && infoTab === "activity" && (
          <section className="info-block">
            <h4>Coding</h4>
            <div className="info-stack">
              {(planSteps.length > 0
                ? planSteps
                : [{ id: "current", title: subtitle, state: "running" as const }]
              ).map((step) => {
                const meta =
                  step.state === "completed"
                    ? "Finished"
                    : step.state === "running"
                      ? "Working"
                      : step.state === "failed"
                        ? "Stopped"
                        : "";
                return (
                  <div className="info-card" key={step.id}>
                    <span className={`info-status info-status--${step.state}`} aria-hidden="true">
                      {step.state === "completed" ? <Check size={12} /> : null}
                    </span>
                    <span className="info-card-title" title={step.title}>
                      {step.title}
                    </span>
                    {meta ? <span className="info-card-meta">{meta}</span> : null}
                    <ChevronRight size={16} aria-hidden="true" />
                  </div>
                );
              })}
            </div>
          </section>
        )}
        {dockedInfo && infoTab === "activity" && !suggestionsHidden && (
          <section className="info-block info-suggested">
            <h4>
              Suggested
              <button type="button" onClick={() => setSuggestionsHidden(true)}>
                Hide
              </button>
            </h4>
            <div className="info-card">
              <Clock size={16} aria-hidden="true" />
              <span
                className="info-card-title"
                title="Open the computer when a step needs the screen"
              >
                Open the computer when a step needs the screen
              </span>
              <ChevronRight size={16} aria-hidden="true" />
            </div>
          </section>
        )}
        {dockedInfo && infoTab === "library" && (
          <section className="info-block">
            <h4>Library</h4>
            <div className="info-card">
              <span>
                <strong>Nothing saved from this chat yet</strong>
                <span>Files the agent keeps will show up here</span>
              </span>
            </div>
          </section>
        )}
        {dockedInfo && infoTab === "activity" && <h4 className="info-heading">Computer</h4>}

        <div className={dockedInfo ? "computer-card" : "stage-wrap"}>
          {dockedInfo && (
            <button
              type="button"
              className="computer-card-copy"
              onClick={() => onPresentationChange?.("fullscreen")}
            >
              <strong>{botName}&apos;s computer</strong>
              <span>{awake}</span>
            </button>
          )}
          <div
            ref={stageRef}
            className="agent-desktop-stage"
            data-testid="agent-desktop-stage"
            onPointerMove={trackCursor}
            onPointerLeave={() => setLocalCursor(null)}
          >
            {videoStream && !interactive && (
              <video
                ref={videoNodeRef}
                playsInline
                muted
                autoPlay
                className="agent-screen-canvas agent-screen-video"
                style={canvasStyle}
                aria-label="Remote agent VM WebRTC video"
                data-testid="agent-screen-video"
              />
            )}
            <canvas
              ref={setCanvasNode}
              width={DEFAULT_FRAME_WIDTH}
              height={DEFAULT_FRAME_HEIGHT}
              className="agent-screen-canvas"
              style={
                videoStream && !interactive
                  ? { ...canvasStyle, opacity: 0, pointerEvents: "none" }
                  : canvasStyle
              }
              aria-label="Remote agent VM screen"
              tabIndex={interactive ? 0 : -1}
              data-testid="agent-screen-canvas"
            />
            {controlling && localCursor && (
              <div
                className="agent-local-cursor"
                style={{ transform: `translate(${localCursor.x}px, ${localCursor.y}px)` }}
                aria-hidden="true"
              />
            )}
            {watching && ghost && (
              <div
                className={`agent-ghost-cursor${ghost.click ? " is-click" : ""}`}
                style={{ transform: `translate(${ghost.x}px, ${ghost.y}px)` }}
                aria-hidden="true"
              >
                <MousePointer2 size={20} strokeWidth={2.4} aria-hidden="true" />
              </div>
            )}
            <div className="agent-desktop-backdrop" aria-hidden="true">
              <img src={deskImage} alt="" />
            </div>
            {phase === "connecting" && (
              <div className="agent-screen-overlay">
                <Spinner label={connectingLong ? t("stillConnecting") : t("connecting")} />
                {overlay && (
                  <>
                    <strong>{connectingLong ? t("stillConnecting") : t("startingDesktop")}</strong>
                    <span>{status || t("bootingDesktop")}</span>
                    {connectingLong && (
                      <AppButton type="button" className="primary" onClick={onRetry}>
                        <RefreshCw size={14} aria-hidden="true" />
                        {t("reconnect")}
                      </AppButton>
                    )}
                  </>
                )}
              </div>
            )}
            {phase === "error" && (
              <div className="agent-screen-overlay agent-screen-overlay--error" role="alert">
                <span className="agent-screen-error-icon" aria-hidden="true">
                  <MonitorX size={22} />
                </span>
                {overlay && (
                  <>
                    <strong>{t("computerUnavailable")}</strong>
                    <span>{error || t("displayUnavailable")}</span>
                    <div className="agent-screen-error-actions">
                      <AppButton type="button" className="primary" onClick={onRetry}>
                        <RefreshCw size={14} aria-hidden="true" />
                        {t("reconnect")}
                      </AppButton>
                      <AppButton type="button" onClick={onClose}>
                        {t("close")}
                      </AppButton>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {overlay && (
          <>
            <div className="agent-screen-hover-tools" aria-label="Computer controls">
              {onTogglePause && mode !== "handoff" && (
                <AppButton
                  type="button"
                  onClick={onTogglePause}
                  aria-label={paused ? t("resume") : t("pause")}
                >
                  {paused ? (
                    <Play size={14} aria-hidden="true" />
                  ) : (
                    <Pause size={14} aria-hidden="true" />
                  )}
                  {paused ? t("resume") : t("pause")}
                </AppButton>
              )}
              {canStop && onStop && (
                <AppButton type="button" className="stop-button" onClick={onStop} aria-label="Stop">
                  <Square size={12} fill="currentColor" aria-hidden="true" />
                  Stop
                </AppButton>
              )}
              {phase !== "connecting" && (
                <AppButton type="button" onClick={onRetry} aria-label={t("reconnect")}>
                  <RefreshCw size={14} aria-hidden="true" />
                </AppButton>
              )}
            </div>

            <div className="agent-takeover-pill" role="status">
              {mode === "handoff" ? (
                <>
                  <span className="agent-takeover-label">
                    <MousePointer2 size={14} aria-hidden="true" />
                    {subtitle}
                  </span>
                  <AppButton type="button" className="primary" onClick={onReturnControl}>
                    {t("doneReturn")}
                  </AppButton>
                </>
              ) : controlling ? (
                <>
                  <span className="agent-takeover-label">
                    <MousePointer2 size={14} aria-hidden="true" />
                    {t("inControl")}
                  </span>
                  <AppButton type="button" className="primary" onClick={() => onSetMode("view")}>
                    {t("handBack")}
                  </AppButton>
                </>
              ) : (
                <>
                  <span className="agent-takeover-label">
                    <Eye size={14} aria-hidden="true" />
                    {t("watching")}
                  </span>
                  <AppButton
                    type="button"
                    className="primary"
                    disabled={phase !== "live"}
                    onClick={() => onSetMode("control")}
                  >
                    {t("takeControl")}
                  </AppButton>
                </>
              )}
            </div>
          </>
        )}

        {dockedInfo && (planSteps.length > 0 || stepProgress || timeline.length > 0) && (
          <div className={`agent-strip${stripCollapsed ? " is-collapsed" : ""}`}>
            <div className="agent-strip-head">
              <button type="button" className="agent-strip-toggle" onClick={onToggleStrip}>
                {stripCollapsed ? t("showStrip") : t("hideStrip")}
              </button>
              {stepProgress && (
                <span className="agent-strip-step" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {t("stepOf", {
                    step: String(stepProgress.step),
                    total: String(stepProgress.stepBudget),
                  })}
                </span>
              )}
            </div>
            {!stripCollapsed && (
              <div className="agent-strip-body">
                {planSteps.length > 0 && (
                  <PlanChecklist
                    steps={planSteps}
                    className="aos-plan--compact"
                    title={t("plan")}
                  />
                )}
                {timeline.length > 0 && (
                  <Timeline
                    events={timeline}
                    title={t("recentActions")}
                    className="aos-timeline--compact"
                  />
                )}
              </div>
            )}
          </div>
        )}

        {dockedInfo && (
          <nav className="agent-taskbar" aria-label="Desktop apps">
            <div className="agent-taskbar-apps">
              <button
                type="button"
                className={`agent-taskbar-app${activeApp === "browser" ? " is-active" : ""}`}
                disabled={phase !== "live" || !onFocusApp}
                onClick={() => onFocusApp?.("browser")}
              >
                <span className="agent-taskbar-icon agent-taskbar-icon--browser" aria-hidden="true">
                  <Globe size={18} />
                </span>
                <span>Chrome</span>
              </button>
              <button
                type="button"
                className={`agent-taskbar-app${activeApp === "terminal" ? " is-active" : ""}`}
                disabled={phase !== "live" || !onFocusApp}
                onClick={() => onFocusApp?.("terminal")}
              >
                <span
                  className="agent-taskbar-icon agent-taskbar-icon--terminal"
                  aria-hidden="true"
                >
                  <SquareTerminal size={18} />
                </span>
                <span>Terminal</span>
              </button>
            </div>
            <div className="agent-taskbar-tray">
              <span className="agent-taskbar-clock" style={{ fontVariantNumeric: "tabular-nums" }}>
                {clock}
              </span>
            </div>
          </nav>
        )}
      </div>
    </section>
  );
}
