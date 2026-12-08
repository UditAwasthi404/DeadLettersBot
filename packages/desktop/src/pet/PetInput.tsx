import { useEffect, useRef, useState } from "react";
import type { PetSettings } from "./types";

interface PetAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  uri: string;
}

interface PetInputProps {
  settings: PetSettings;
  initialFiles: File[];
  onInitialFilesHandled: () => void;
  onClose: () => void;
  onSent: (prompt: string) => void;
}

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

export function PetInput({
  settings,
  initialFiles,
  onInitialFilesHandled,
  onClose,
  onSent,
}: PetInputProps) {
  const [prompt, setPrompt] = useState("");
  const [attachments, setAttachments] = useState<PetAttachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const textInput = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    textInput.current?.focus();
  }, []);

  useEffect(() => {
    if (initialFiles.length === 0) return;
    void attachFiles(initialFiles);
    onInitialFilesHandled();
  }, [initialFiles, onInitialFilesHandled]);

  async function attachFiles(files: FileList | File[]) {
    setError("");
    let total = attachments.reduce((sum, attachment) => sum + attachment.sizeBytes, 0);
    const next = [...attachments];
    for (const file of Array.from(files)) {
      if (file.size < 1 || file.size > MAX_FILE_BYTES) {
        setError(`${file.name} must be smaller than 10 MB.`);
        continue;
      }
      if (total + file.size > MAX_TOTAL_BYTES) {
        setError("Attachments must total less than 25 MB.");
        break;
      }
      try {
        const dataBase64 = await readBase64(file);
        const saved = await window.agentOS.pet.addAttachment({
          name: file.name,
          mimeType: file.type || "application/octet-stream",
          dataBase64,
        });
        next.push(saved);
        total += file.size;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    }
    setAttachments(next);
  }

  async function send() {
    const trimmed = prompt.trim();
    if (busy || (!trimmed && attachments.length === 0)) return;
    setBusy(true);
    setError("");
    try {
      await window.agentOS.pet.submit({ prompt: trimmed, attachments });
      onSent(trimmed || `Review ${attachments.map((item) => item.name).join(", ")}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="pet-input-card"
      aria-label="New agent task"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        void attachFiles(event.dataTransfer.files);
      }}
    >
      <header className="pet-input-heading">
        <div>
          <span className="pet-input-eyebrow">NIMBUS KITTY</span>
          <strong>What should I do?</strong>
        </div>
        <button type="button" className="pet-close" aria-label="Close input" onClick={onClose}>
          ×
        </button>
      </header>
      {settings.recentPrompts.length > 0 && (
        <div className="pet-prompt-chips" aria-label="Recent prompts">
          {settings.recentPrompts.slice(0, 3).map((recent) => (
            <button
              key={recent}
              type="button"
              onClick={() => {
                setPrompt(recent);
                textInput.current?.focus();
              }}
            >
              {recent}
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={textInput}
        value={prompt}
        maxLength={20000}
        placeholder="Ask DeadLetterBot to take care of something…"
        onChange={(event) => setPrompt(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            void send();
          }
        }}
      />
      {attachments.length > 0 && (
        <div className="pet-input-attachments">
          {attachments.map((attachment) => (
            <span key={attachment.id}>
              {attachment.name}
              <button
                type="button"
                aria-label={`Remove ${attachment.name}`}
                onClick={() =>
                  setAttachments((current) => current.filter((item) => item.id !== attachment.id))
                }
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {error && (
        <p className="pet-input-error" role="alert">
          {error}
        </p>
      )}
      <footer className="pet-input-footer">
        <button
          type="button"
          className="pet-attach"
          aria-label="Attach a file or screenshot"
          title="Attach a file or screenshot"
          onClick={() => fileInput.current?.click()}
        >
          📎
        </button>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            if (event.target.files) void attachFiles(event.target.files);
            event.target.value = "";
          }}
        />
        <span>Enter to send · Shift+Enter for a new line</span>
        <button
          type="button"
          className="pet-send"
          disabled={busy || (!prompt.trim() && attachments.length === 0)}
          onClick={() => void send()}
        >
          {busy ? "Sending…" : "Send ↑"}
        </button>
      </footer>
    </section>
  );
}
