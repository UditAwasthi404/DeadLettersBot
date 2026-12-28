import { useState } from "react";
import { type PromptExtra, hostFromUrl } from "../composer-paste.ts";
import { FileText, Link2, X } from "../design/icons/index.ts";

export type ComposerChip = PromptExtra & {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  uri: string;
  kind?: "file" | "image" | "text" | "link";
  previewUrl?: string;
  text?: string;
  lineCount?: number;
  status?: "uploading" | "ready" | "error";
  error?: string;
  progress?: number;
};

type ComposerTrayProps = {
  chips: readonly ComposerChip[];
  onRemove: (id: string) => void;
  onRetry?: (id: string) => void;
  onCancel?: (id: string) => void;
  onEditText?: (chip: ComposerChip) => void;
};

export function ComposerTray({
  chips,
  onRemove,
  onRetry,
  onCancel,
  onEditText,
}: ComposerTrayProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);
  if (!chips.length && !zoom) return null;
  return (
    <div className="attachment-list">
      {chips.map((chip) => {
        const expanded = openId === chip.id;
        return (
          <article
            key={chip.id}
            className={`attachment-chip is-${chip.kind ?? "file"}${chip.status === "error" ? " is-error" : ""}${chip.status === "uploading" ? " is-uploading" : ""}`}
          >
            {chip.kind === "image" && chip.previewUrl ? (
              <button
                type="button"
                className="attachment-thumb"
                onClick={() => setZoom(chip.previewUrl ?? null)}
              >
                <img src={chip.previewUrl} alt="" />
              </button>
            ) : chip.kind === "link" ? (
              <Link2 size={16} aria-hidden="true" />
            ) : (
              <FileText size={16} aria-hidden="true" />
            )}
            <button
              type="button"
              className="attachment-name"
              onClick={() => {
                if (chip.kind === "text") setOpenId(expanded ? null : chip.id);
              }}
            >
              {chip.kind === "link" && chip.text ? hostFromUrl(chip.text) : chip.name}
            </button>
            {chip.status === "uploading" ? (
              <button
                type="button"
                className="attachment-text-action"
                onClick={() => onCancel?.(chip.id)}
              >
                Cancel
              </button>
            ) : null}
            {chip.status === "error" ? (
              <button
                type="button"
                className="attachment-text-action"
                onClick={() => onRetry?.(chip.id)}
              >
                Retry
              </button>
            ) : null}
            {chip.kind === "text" && onEditText ? (
              <button
                type="button"
                className="attachment-text-action"
                onClick={() => onEditText(chip)}
              >
                Edit
              </button>
            ) : null}
            <button
              type="button"
              className="attachment-remove"
              aria-label={`Remove ${chip.name}`}
              onClick={() => onRemove(chip.id)}
            >
              <X size={12} aria-hidden="true" />
            </button>
            {expanded && chip.text ? <pre className="attachment-expanded">{chip.text}</pre> : null}
            {chip.status === "uploading" ? (
              <progress
                className="attachment-progress"
                max={100}
                value={Math.round((chip.progress ?? 0) * 100)}
                aria-label={`Uploading ${chip.name}`}
              />
            ) : null}
            {chip.error ? <p className="attachment-error">{chip.error}</p> : null}
          </article>
        );
      })}
      {zoom ? (
        <button type="button" className="attachment-lightbox" onClick={() => setZoom(null)}>
          <img src={zoom} alt="Attachment preview" />
        </button>
      ) : null}
    </div>
  );
}
