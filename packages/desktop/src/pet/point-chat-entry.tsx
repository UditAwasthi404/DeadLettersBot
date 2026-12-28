import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { readStoredPalette } from "../design/personalization.ts";
import type { PointChatInitPayload } from "./types";

const monochrome = readStoredPalette() === "monochrome";
const tint = (color: string, gray: string) => (monochrome ? gray : color);

interface DragBox {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

function normalizeBox(
  box: DragBox | null,
): { x: number; y: number; width: number; height: number } | null {
  if (!box) return null;
  const x = Math.min(box.startX, box.endX);
  const y = Math.min(box.startY, box.endY);
  const width = Math.abs(box.endX - box.startX);
  const height = Math.abs(box.endY - box.startY);
  if (width < 6 || height < 6) return null;
  return { x, y, width, height };
}

function PointAndChatApp() {
  const [init, setInit] = useState<PointChatInitPayload | null>(null);
  const [drag, setDrag] = useState<DragBox | null>(null);
  const [dragging, setDragging] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    void window.agentOS?.pointChat?.getInit().then((payload) => {
      if (active && payload) {
        setInit(payload);
        setDrag(null);
        setPrompt("");
        setError("");
      }
    });
    const stop = window.agentOS?.pointChat?.onInit((payload) => {
      setInit(payload);
      setDrag(null);
      setDragging(false);
      setPrompt("");
      setSubmitting(false);
      setError("");
    });
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        void window.agentOS?.pointChat?.cancel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      active = false;
      stop?.();
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const selection = useMemo(() => normalizeBox(drag), [drag]);

  useEffect(() => {
    if (!dragging && selection) {
      inputRef.current?.focus();
    }
  }, [dragging, selection]);

  const handleSubmit = async () => {
    if (!selection || !init || submitting) return;
    setSubmitting(true);
    setError("");
    const res = await window.agentOS.pointChat.submit({
      rect: {
        x: init.displayBounds.x + selection.x,
        y: init.displayBounds.y + selection.y,
        width: selection.width,
        height: selection.height,
      },
      prompt,
    });
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error || "Could not send region prompt");
    }
  };

  const composerTop = selection
    ? selection.y + selection.height + 64 < window.innerHeight
      ? selection.y + selection.height + 12
      : Math.max(12, selection.y - 58)
    : 24;
  const composerLeft = selection
    ? Math.min(Math.max(12, selection.x), Math.max(12, window.innerWidth - 440))
    : 24;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        cursor: dragging || !selection ? "crosshair" : "default",
        backgroundImage: init?.previewDataUrl ? `url(${init.previewDataUrl})` : undefined,
        backgroundSize: "100% 100%",
        backgroundPosition: "0 0",
      }}
      onMouseDown={(ev) => {
        if ((ev.target as HTMLElement).closest("[data-point-chat-composer]")) return;
        setError("");
        setDragging(true);
        setDrag({
          startX: ev.clientX,
          startY: ev.clientY,
          endX: ev.clientX,
          endY: ev.clientY,
        });
      }}
      onMouseMove={(ev) => {
        if (!dragging) return;
        setDrag((prev) =>
          prev
            ? {
                ...prev,
                endX: ev.clientX,
                endY: ev.clientY,
              }
            : null,
        );
      }}
      onMouseUp={() => {
        if (dragging) setDragging(false);
      }}
    >
      <div
        style={{
          position: "fixed",
          inset: 0,
          background: selection ? "transparent" : tint("rgba(10, 12, 18, 0.36)", "rgba(10, 10, 10, 0.36)"),
          pointerEvents: "none",
        }}
      />
      <div
        style={{
          position: "fixed",
          top: 16,
          left: "50%",
          transform: "translateX(-50%)",
          padding: "7px 14px",
          borderRadius: 999,
          background: tint("rgba(16, 18, 26, 0.86)", "rgba(17, 17, 17, 0.86)"),
          border: "1px solid rgba(255, 255, 255, 0.2)",
          color: "#f4f4f5",
          fontSize: 12,
          fontWeight: 600,
          letterSpacing: "0.01em",
          boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
          pointerEvents: "none",
        }}
      >
        {init?.app || init?.title
          ? `Point & Chat · ${[init.app, init.title].filter(Boolean).join(" — ")} · Drag to select, Esc to cancel`
          : "Point & Chat · Drag a screen region, then ask DeadLetterBot (Esc to cancel)"}
      </div>

      {selection && (
        <div
          style={{
            position: "fixed",
            left: selection.x,
            top: selection.y,
            width: selection.width,
            height: selection.height,
            border: tint("2px solid #f28b82", "2px solid #f5f5f5"),
            borderRadius: 6,
            boxShadow: tint(
              "0 0 0 9999px rgba(10, 12, 18, 0.45), 0 8px 28px rgba(0, 0, 0, 0.35)",
              "0 0 0 9999px rgba(10, 10, 10, 0.45), 0 8px 28px rgba(0, 0, 0, 0.35)",
            ),
            pointerEvents: "none",
          }}
        />
      )}

      {selection && !dragging && (
        <div
          data-point-chat-composer="true"
          style={{
            position: "fixed",
            left: composerLeft,
            top: composerTop,
            width: Math.min(420, window.innerWidth - 24),
            display: "flex",
            flexDirection: "column",
            gap: 6,
            padding: 8,
            borderRadius: 12,
            background: tint("rgba(18, 20, 28, 0.94)", "rgba(17, 17, 17, 0.94)"),
            border: "1px solid rgba(255, 255, 255, 0.22)",
            boxShadow: "0 14px 36px rgba(0, 0, 0, 0.48)",
            backdropFilter: "blur(16px)",
          }}
        >
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              ref={inputRef}
              type="text"
              value={prompt}
              onChange={(ev) => setPrompt(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === "Enter") {
                  ev.preventDefault();
                  void handleSubmit();
                } else if (ev.key === "Escape") {
                  ev.preventDefault();
                  void window.agentOS.pointChat.cancel();
                }
              }}
              placeholder="Ask about this region or tell DeadLetterBot what to do…"
              style={{
                flex: 1,
                height: 34,
                padding: "0 10px",
                borderRadius: 8,
                border: "1px solid rgba(255, 255, 255, 0.18)",
                background: "rgba(255, 255, 255, 0.07)",
                color: "#f4f4f5",
                fontSize: 13,
                outline: "none",
              }}
            />
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSubmit()}
              style={{
                height: 34,
                padding: "0 14px",
                borderRadius: 8,
                border: 0,
                background: tint("#f28b82", "#f2f2f2"),
                color: tint("#22100e", "#0a0a0a"),
                fontWeight: 650,
                fontSize: 13,
                cursor: submitting ? "wait" : "pointer",
              }}
            >
              {submitting ? "Sending…" : "Send"}
            </button>
          </div>
          {error && <div style={{ color: tint("#fca5a5", "#f5f5f5"), fontSize: 12, padding: "0 4px" }}>{error}</div>}
        </div>
      )}
    </div>
  );
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(<PointAndChatApp />);
}
