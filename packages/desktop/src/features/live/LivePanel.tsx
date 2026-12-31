import { useEffect, useRef, useState } from "react";
import { GuideCall } from "./guide-call.ts";
import type { LiveSources } from "./live-session.ts";
import "./live-panel.css";

type LivePanelProps = {
  controlAgent?: string;
  grokPinned: boolean;
  baseUrl: string;
  token: string;
  onClose: () => void;
};

const icons = {
  screen: "M2 4H22V17H2Z M12 17V21 M7 21H17",
  camera: "M3 6H15V18H3Z M15 10L21 7V17L15 14",
  mic: "M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0Z M5 11v1a7 7 0 0 0 14 0v-1 M12 19V22",
  sound: "M3 9H7L12 5V19L7 15H3Z M16 9Q19 12 16 15 M19 6Q25 12 19 18",
  close: "M6 6L18 18 M6 18L18 6",
  wave: "M2 10V14 M7 6V18 M12 2V22 M17 7V17 M22 10V14",
};
function Icon({ name, off = false }: { name: keyof typeof icons; off?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path d={icons[name]} />
      {off && <path d="M3 3L21 21" />}
    </svg>
  );
}

function Clock() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span className="gl-time">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}

export function LivePanel({ baseUrl, token, onClose, controlAgent, grokPinned }: LivePanelProps) {
  const [control, setControl] = useState(false);
  const [sources, setSources] = useState<LiveSources>({ screen: true, camera: false, mic: true });
  const [phase, setPhase] = useState<"ready" | "connecting" | "active" | "ended" | "failed">(
    "ready",
  );
  const [caption, setCaption] = useState("");
  const [message, setMessage] = useState("");
  const [controls, setControls] = useState({ paused: false, muted: false, quiet: false });
  const [compact, setCompact] = useState(false);
  const { paused, muted, quiet } = controls;
  const call = useRef<GuideCall | null>(null);
  const latestToken = useRef(token);
  latestToken.current = token;
  const captions = useRef<HTMLDivElement>(null);
  const active = phase === "active",
    connecting = phase === "connecting";
  useEffect(() => {
    setPhase("ready");
    setMessage("");
    setCaption("");
    return () => {
      call.current?.close();
      call.current = null;
    };
  }, [baseUrl, controlAgent]);
  useEffect(() => {
    if (captions.current) captions.current.scrollTop = captions.current.scrollHeight;
  }, [caption, compact]);

  async function start() {
    if (control && !controlAgent) return;
    if (call.current || !Object.values(sources).some(Boolean)) return;
    setCaption("");
    setMessage("");
    setControls({ paused: false, muted: false, quiet: false });
    setPhase("connecting");
    const session: GuideCall = new GuideCall(
      sources,
      (route, body) =>
        window.agentOS.apiRequest({
          baseUrl,
          token: latestToken.current,
          path: "/v1/live/" + route,
          method: "POST",
          body,
        }),
      setCaption,
      (reason) => {
        if (call.current !== session) return;
        call.current = null;
        setMessage(reason);
        setCompact(false);
        setPhase("failed");
      },
      setMessage,
      control ? controlAgent : undefined,
    );
    call.current = session;
    if ((await session.start()) && call.current === session) setPhase("active");
  }
  function end() {
    call.current?.close();
    call.current = null;
    setCaption("");
    setMessage("");
    setCompact(false);
    setPhase("ended");
  }
  function toggle(key: keyof typeof controls) {
    const next = { ...controls, [key]: !controls[key] };
    call.current?.setControls(next.paused, next.muted, next.quiet);
    setControls(next);
  }
  const sharing = [
    sources.screen && "Screen",
    sources.camera && "Camera",
    sources.mic && !muted && "Mic",
  ]
    .filter(Boolean)
    .join(" + ");
  const status = active
    ? paused
      ? "Paused"
      : message
        ? "Check sharing"
        : muted
          ? "Mic muted"
          : control
            ? "Controlling"
            : "Connected"
    : connecting
      ? "Connecting…"
      : phase === "failed"
        ? "Disconnected"
        : phase === "ended"
          ? "Call ended"
          : control
            ? "Control"
            : "Guide";
  return (
    <section
      className="live-panel"
      aria-label="Gemini Live"
      data-phase={phase}
      data-paused={paused}
    >
      <header>
        <span className="gl-logo">
          <Icon name="wave" />
        </span>
        <strong>Gemini Live</strong>
        {active && <Clock />}
        <span className="gl-status" role="status">
          {status}
        </span>
        {active && (
          <button
            type="button"
            aria-label={compact ? "Expand call" : "Collapse call"}
            onClick={() => setCompact(!compact)}
          >
            {compact ? "＋" : "−"}
          </button>
        )}
        <button
          type="button"
          aria-label={active ? "End call and close" : "Close Live"}
          onClick={() => {
            end();
            onClose();
          }}
        >
          <Icon name="close" />
        </button>
      </header>
      {active ? (
        <>
          <div className="gl-sharing">
            {paused ? "Sharing paused" : sharing ? "Sharing · " + sharing : "No sources active"}
          </div>
          {!compact && (
            <div ref={captions} className="gl-caption" aria-live="polite">
              {paused
                ? "Resume when you’re ready."
                : caption ||
                  (sources.mic && !muted ? "Ask Gemini a question out loud." : "Microphone off.")}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="gl-modes">
            <button
              type="button"
              disabled={connecting}
              aria-pressed={!control}
              onClick={() => setControl(false)}
            >
              Guide
            </button>
            <button
              type="button"
              disabled={connecting}
              aria-pressed={control}
              onClick={() => {
                setControl(true);
                setSources({ screen: true, mic: true, camera: false });
              }}
            >
              Control
            </button>
          </div>
          <p>
            {control
              ? !controlAgent
                ? "Select the master bot and enable On My PC to use Control."
                : (grokPinned ? "Gemini will control this call only. " : "") +
                  "Share your primary screen and speak to click, scroll or type. The app will minimize. Move your mouse to take over or press Esc twice to stop."
              : "Choose what Gemini can see and hear. Guide can answer questions, but can’t click or type."}
          </p>
          <div className="gl-sources">
            {(["screen", "camera", "mic"] as const).map((key) => (
              <button
                key={key}
                type="button"
                disabled={connecting || control}
                aria-pressed={sources[key]}
                onClick={() => setSources({ ...sources, [key]: !sources[key] })}
              >
                <Icon name={key} />
                {{ screen: "Screen", camera: "Camera", mic: "Mic" }[key]}
                <span>{sources[key] ? "On" : "Off"}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {message && <p role="alert">{message}</p>}
      <footer>
        {active ? (
          <>
            {sources.camera && (
              <button
                type="button"
                aria-label="Turn off camera"
                title="Turn off camera"
                onClick={() => {
                  call.current?.turnOffCamera();
                  setSources({ ...sources, camera: false });
                  if (!sources.screen && !sources.mic) end();
                }}
              >
                <Icon name="camera" />
              </button>
            )}
            {sources.mic && (
              <button
                type="button"
                aria-label={muted ? "Unmute mic" : "Mute mic"}
                title={muted ? "Unmute mic" : "Mute mic"}
                aria-pressed={muted}
                onClick={() => toggle("muted")}
              >
                <Icon name="mic" off={muted} />
              </button>
            )}
            <button
              type="button"
              aria-label={quiet ? "Unmute speaker" : "Mute speaker"}
              title={quiet ? "Unmute speaker" : "Mute speaker"}
              aria-pressed={quiet}
              onClick={() => toggle("quiet")}
            >
              <Icon name="sound" off={quiet} />
            </button>
            {!control && (
              <button type="button" onClick={() => toggle("paused")}>
                {paused ? "Resume" : "Pause"}
              </button>
            )}
            <button type="button" className="gl-end" onClick={end}>
              End call
            </button>
          </>
        ) : connecting ? (
          <button type="button" onClick={end}>
            Cancel
          </button>
        ) : (
          <button
            type="button"
            className="gl-start"
            disabled={!Object.values(sources).some(Boolean) || (control && !controlAgent)}
            onClick={() => void start()}
          >
            <Icon name="wave" />
            {control
              ? "Start Control"
              : phase === "failed"
                ? "Retry call"
                : phase === "ended"
                  ? "Start again"
                  : "Start Guide"}
          </button>
        )}
      </footer>
    </section>
  );
}
