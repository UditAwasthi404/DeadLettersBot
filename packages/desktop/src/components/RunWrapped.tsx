import { ChevronLeft, ChevronRight, Share2, X } from "lucide-react";
import * as React from "react";
import { ContourField } from "../design/ContourField.tsx";
import { generateContourPaths } from "../design/contour-gen.ts";
import {
  formatDuration,
  type RunWrappedStats,
} from "../design/run-wrapped.ts";

type CardId =
  | "map"
  | "actions"
  | "reads"
  | "tokens"
  | "files"
  | "status";

const CARD_ORDER: CardId[] = ["map", "actions", "reads", "tokens", "files", "status"];

type RunWrappedProps = {
  stats: RunWrappedStats;
  open: boolean;
  onClose: () => void;
};

function cardTitle(id: CardId): string {
  switch (id) {
    case "map":
      return "Your run as a map";
    case "actions":
      return "Actions & time";
    case "reads":
      return "How it looked";
    case "tokens":
      return "Tokens";
    case "files":
      return "Files made";
    case "status":
      return "Agent Status";
  }
}

function CardBody({ id, stats }: { id: CardId; stats: RunWrappedStats }) {
  switch (id) {
    case "map":
      return (
        <div className="wrapped-map">
          <ContourField variant="card" accent="lavender" seed={hashSeed(stats.runId)} force animated={false} />
          <ul>
            {(stats.sites.length ? stats.sites : ["No pages opened"]).map((site) => (
              <li key={site}>
                <span className="wrapped-pin" aria-hidden="true" />
                {site}
              </li>
            ))}
          </ul>
        </div>
      );
    case "actions":
      return (
        <div className="wrapped-stat-stack">
          <p>
            <strong>{stats.actionCount}</strong>
            <span>actions</span>
          </p>
          <p>
            <strong>{formatDuration(stats.durationMs)}</strong>
            <span>elapsed</span>
          </p>
        </div>
      );
    case "reads":
      return (
        <div className="wrapped-stat-stack">
          <p>
            <strong>{stats.textReads}</strong>
            <span>text reads</span>
          </p>
          <p>
            <strong>{stats.screenshotReads}</strong>
            <span>screenshot reads</span>
          </p>
        </div>
      );
    case "tokens":
      return (
        <div className="wrapped-stat-stack">
          <p>
            <strong>{stats.tokensSaved == null ? "—" : stats.tokensSaved.toLocaleString()}</strong>
            <span>{stats.tokensSaved == null ? "not reported for this run" : "tokens recorded"}</span>
          </p>
        </div>
      );
    case "files":
      return (
        <div className="wrapped-list">
          {stats.filesMade.length ? (
            <ul>
              {stats.filesMade.map((file) => (
                <li key={file}>{file}</li>
              ))}
            </ul>
          ) : (
            <p className="wrapped-empty">No files written in this run.</p>
          )}
        </div>
      );
    case "status":
      return (
        <div className="wrapped-status">
          <p className="wrapped-status-label">{stats.statusLabel}</p>
          <p className="wrapped-status-note">From this run’s real behaviour — not a random badge.</p>
        </div>
      );
  }
}

function hashSeed(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

async function exportCardPng(stats: RunWrappedStats, cardId: CardId): Promise<void> {
  const width = 1080;
  const height = 1920;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");

  ctx.fillStyle = "#1A1A1C";
  ctx.fillRect(0, 0, width, height);

  const paths = generateContourPaths({
    width,
    height,
    cols: 28,
    rows: 48,
    levels: 9,
    seed: hashSeed(`${stats.runId}:${cardId}`),
  });
  ctx.strokeStyle = "rgba(185, 167, 245, 0.22)";
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  for (const path of paths) {
    try {
      const p = new Path2D(path.d);
      ctx.stroke(p);
    } catch {
      // Path2D may reject odd segments; skip.
    }
  }

  ctx.fillStyle = "#F3EFE8";
  ctx.font = "700 64px Fraunces, Georgia, serif";
  wrapText(ctx, cardTitle(cardId), 96, 220, width - 192, 72);

  ctx.fillStyle = "#C8F169";
  ctx.font = "600 48px Figtree, sans-serif";
  const lines = shareLines(stats, cardId);
  let y = 420;
  for (const line of lines) {
    wrapText(ctx, line, 96, y, width - 192, 58);
    y += 72;
  }

  ctx.fillStyle = "#A9A5A0";
  ctx.font = "500 28px Figtree, sans-serif";
  ctx.fillText("AgentOS · Run Wrapped", 96, height - 96);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not encode PNG");
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `agentos-wrapped-${stats.runId.slice(0, 8)}-${cardId}.png`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function shareLines(stats: RunWrappedStats, cardId: CardId): string[] {
  switch (cardId) {
    case "map":
      return stats.sites.length ? stats.sites.slice(0, 8) : ["No pages opened"];
    case "actions":
      return [`${stats.actionCount} actions`, formatDuration(stats.durationMs)];
    case "reads":
      return [`${stats.textReads} text`, `${stats.screenshotReads} screenshots`];
    case "tokens":
      return [
        stats.tokensSaved == null ? "Not reported" : `${stats.tokensSaved.toLocaleString()} tokens`,
      ];
    case "files":
      return stats.filesMade.length ? stats.filesMade.slice(0, 8) : ["No files written"];
    case "status":
      return [stats.statusLabel];
  }
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
) {
  const words = text.split(/\s+/);
  let line = "";
  let cursorY = y;
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      ctx.fillText(line, x, cursorY);
      line = word;
      cursorY += lineHeight;
    } else {
      line = next;
    }
  }
  if (line) ctx.fillText(line, x, cursorY);
}

export function RunWrapped({ stats, open, onClose }: RunWrappedProps) {
  const [index, setIndex] = React.useState(0);
  const cardId = CARD_ORDER[index] ?? "map";
  const cardRef = React.useRef<HTMLElement>(null);

  React.useEffect(() => {
    if (open) setIndex(0);
  }, [open, stats.runId]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        event.preventDefault();
        setIndex((value) => Math.min(CARD_ORDER.length - 1, value + 1));
      }
      if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        event.preventDefault();
        setIndex((value) => Math.max(0, value - 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="wrapped-overlay" role="dialog" aria-modal="true" aria-label="Run Wrapped">
      <div className="wrapped-shell">
        <header className="wrapped-toolbar">
          <strong>Run Wrapped</strong>
          <div className="wrapped-toolbar-actions">
            <button
              type="button"
              className="aos-btn"
              onClick={() =>
                void exportCardPng(stats, cardId).catch(() => {
                  // Share is best-effort; keep the deck usable.
                })
              }
            >
              <Share2 size={14} aria-hidden="true" />
              Share PNG
            </button>
            <button type="button" className="aos-btn" aria-label="Close Run Wrapped" onClick={onClose}>
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </header>

        <article ref={cardRef} className="wrapped-card" data-card={cardId}>
          <ContourField
            variant="card"
            accent={cardId === "status" ? "lime" : "olive"}
            seed={hashSeed(stats.runId) + index}
            force
            animated={false}
          />
          <p className="wrapped-kicker">AgentOS</p>
          <h2>{cardTitle(cardId)}</h2>
          <CardBody id={cardId} stats={stats} />
          <p className="wrapped-progress">
            {index + 1} / {CARD_ORDER.length}
          </p>
        </article>

        <div className="wrapped-nav">
          <button
            type="button"
            className="aos-btn"
            disabled={index === 0}
            aria-label="Previous card"
            onClick={() => setIndex((value) => Math.max(0, value - 1))}
          >
            <ChevronLeft size={16} aria-hidden="true" />
            Back
          </button>
          <button
            type="button"
            className="aos-btn primary"
            disabled={index >= CARD_ORDER.length - 1}
            aria-label="Next card"
            onClick={() => setIndex((value) => Math.min(CARD_ORDER.length - 1, value + 1))}
          >
            Next
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}

export default RunWrapped;
