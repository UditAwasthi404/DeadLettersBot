import { Button, TextArea } from "@radix-ui/themes";
import {
  type FormEvent,
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { ComposerSuggest } from "../../components/ComposerSuggest.tsx";
import { type ComposerChip, ComposerTray } from "../../components/ComposerTray.tsx";
import {
  attachmentRejectReason,
  classifyPaste,
  composerBoxHeight,
  draftStorageKey,
  hostFromUrl,
  lineCount,
  pastedTextLabel,
} from "../../composer-paste.ts";
import {
  type ComposerSuggestion,
  type ComposerSurface,
  activeToken,
  applyToken,
  filterMentions,
  filterSlash,
} from "../../composer-suggest.ts";
import { ArrowUp, LoaderCircle, Mic, Plus, Square } from "../../design/icons/index.ts";
import { useVoiceDictation } from "../voice/useVoiceDictation.ts";

export type ComposerHandle = {
  setDraft: (text: string) => void;
  appendDraft: (text: string) => void;
  clear: () => void;
  restore: (prompt: string, attachments: ComposerChip[]) => void;
  focus: () => void;
  getDraft: () => string;
  attachFiles: (files: FileList | File[]) => Promise<void>;
};

export type ComposerMention = { id: string; label: string; hint: string };

type ComposerProps = {
  conversationId: string;
  botId: string;
  botName: string;
  connected: boolean;
  token: string;
  baseUrl: string;
  activeRun: string;
  sendingPrompt: boolean;
  queuedFollowUp: { prompt: string; attachments: ComposerChip[] } | null;
  composerSurface: ComposerSurface;
  modelLabel: string;
  mentionOptions: ComposerMention[];
  lastUserText: string;
  listening: boolean;
  voiceInterim: string;
  voiceLevels: number[];
  hostBanner?: { line: string; fixLabel: string; onFix: () => void } | null;
  onSurfaceChange: (surface: ComposerSurface) => void;
  onOpenModel: () => void;
  onOpenAutomation: () => void;
  onClearChat: () => void;
  onSubmit: (prompt: string, attachments: ComposerChip[]) => void;
  onStop: () => void;
  onQueueCancel: () => void;
  onQueueSendNow: () => void;
  onToggleVoice: () => void;
  onPause?: () => void;
  onVoiceText?: (text: string) => void;
  onError: (message: string) => void;
};

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x2000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x2000));
  }
  return btoa(binary);
}

export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(
  {
    conversationId,
    botId,
    botName,
    connected,
    token,
    baseUrl,
    activeRun,
    sendingPrompt,
    queuedFollowUp,
    composerSurface,
    modelLabel,
    mentionOptions,
    lastUserText,
    listening,
    voiceInterim,
    voiceLevels,
    hostBanner,
    onSurfaceChange,
    onOpenModel,
    onOpenAutomation,
    onClearChat,
    onSubmit,
    onStop,
    onQueueCancel,
    onQueueSendNow,
    onToggleVoice,
    onPause,
    onVoiceText,
    onError,
  },
  ref,
) {
  const [draft, setDraft] = useState("");
  const [caret, setCaret] = useState(0);
  const [suggestIndex, setSuggestIndex] = useState(0);
  const [pendingFiles, setPendingFiles] = useState<ComposerChip[]>([]);
  const [multiline, setMultiline] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const retryFiles = useRef(new Map<string, File>());
  const shiftHeld = useRef(false);
  const draftOwner = useRef(conversationId);
  const skipDraftSave = useRef(false);
  const voice = useVoiceDictation({
    onFinal: (text) => {
      if (onVoiceText) onVoiceText(text);
      else setDraft((current) => (current ? `${current} ${text}` : text));
    },
    onUnsupported: () => onToggleVoice(),
  });
  const voiceLive = listening || voice.listening;
  const voiceLine = voice.interim || voiceInterim;

  useImperativeHandle(ref, () => ({
    setDraft: (text: string) => {
      setDraft(text);
      setCaret(text.length);
    },
    appendDraft: (text: string) => {
      setDraft((current) => (current ? `${current} ${text}` : text));
    },
    clear: () => {
      setDraft("");
      setPendingFiles([]);
    },
    restore: (prompt: string, attachments: ComposerChip[]) => {
      setDraft((current) => current || prompt);
      setPendingFiles((current) => (current.length ? current : attachments));
    },
    focus: () => composerRef.current?.focus(),
    getDraft: () => draft,
    attachFiles: (files) => addDroppedFiles(files),
  }));

  useEffect(() => {
    const previous = draftOwner.current;
    if (previous === conversationId) return;
    try {
      if (previous) {
        if (draft) localStorage.setItem(draftStorageKey(previous), draft);
        else localStorage.removeItem(draftStorageKey(previous));
      }
      const saved = conversationId
        ? (localStorage.getItem(draftStorageKey(conversationId)) ?? "")
        : "";
      skipDraftSave.current = true;
      setDraft(saved);
    } catch {
      setDraft("");
    }
    draftOwner.current = conversationId;
  }, [conversationId, draft]);

  useEffect(() => {
    if (skipDraftSave.current) {
      skipDraftSave.current = false;
      return;
    }
    if (!conversationId || draftOwner.current !== conversationId) return;
    try {
      if (draft) localStorage.setItem(draftStorageKey(conversationId), draft);
      else localStorage.removeItem(draftStorageKey(conversationId));
    } catch {
      // ignore quota
    }
  }, [draft, conversationId]);

  useEffect(() => {
    const node = composerRef.current;
    if (node && !draft) node.style.height = "";
  }, [draft]);

  const composerToken = activeToken(draft, caret);
  const suggestions: ComposerSuggestion[] = composerToken
    ? composerToken.kind === "slash"
      ? filterSlash(composerToken.query)
      : filterMentions(composerToken.query, [
          ...mentionOptions,
          ...pendingFiles
            .filter((file) => file.kind === "file" || file.kind === "image")
            .map((file) => ({ id: `chip:${file.id}`, label: file.name, hint: "File" })),
        ])
    : [];
  const suggestionPick = Math.min(suggestIndex, Math.max(0, suggestions.length - 1));

  function chooseSuggestion(item: ComposerSuggestion) {
    if (!composerToken) return;
    const next = applyToken(draft, composerToken, caret, item.insert);
    setDraft(next.text);
    setCaret(next.caret);
    setSuggestIndex(0);
    if (item.action === "computer") onSurfaceChange("host");
    if (item.action === "routine") onOpenAutomation();
    if (item.action === "model") onOpenModel();
    if (item.action === "clear") onClearChat();
  }

  async function uploadChip(id: string, file: File) {
    if (!botId || !token) return;
    try {
      const stored = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${botId}/attachments`,
        method: "POST",
        body: {
          name: file.name || "Pasted image",
          mimeType: file.type || "application/octet-stream",
          dataBase64: await fileToBase64(file),
        },
      })) as ComposerChip;
      retryFiles.current.delete(id);
      setPendingFiles((current) =>
        current.map((item) =>
          item.id === id
            ? {
                ...item,
                ...stored,
                kind: item.kind,
                previewUrl: item.previewUrl,
                status: "ready",
                error: undefined,
              }
            : item,
        ),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setPendingFiles((current) =>
        current.map((item) =>
          item.id === id ? { ...item, status: "error", error: message } : item,
        ),
      );
    }
  }

  async function addDroppedFiles(files: FileList | File[]) {
    if (!botId || !token) {
      onError("Connect and choose a bot before attaching files.");
      return;
    }
    let used = pendingFiles.reduce((sum, file) => sum + file.sizeBytes, 0);
    for (const file of Array.from(files)) {
      const name = file.name || "Pasted image";
      const reason = attachmentRejectReason(name, file.size, used);
      if (reason) {
        onError(reason);
        if (reason.includes("25 MB")) break;
        continue;
      }
      used += file.size;
      const id = crypto.randomUUID();
      const previewUrl = file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined;
      retryFiles.current.set(id, file);
      setPendingFiles((current) => [
        ...current,
        {
          id,
          name,
          mimeType: file.type || "application/octet-stream",
          sizeBytes: file.size,
          uri: "",
          kind: previewUrl ? "image" : "file",
          previewUrl,
          status: "uploading",
        },
      ]);
      void uploadChip(id, file);
    }
  }

  function addTextChip(text: string) {
    const id = crypto.randomUUID();
    setPendingFiles((current) => [
      ...current,
      {
        id,
        name: pastedTextLabel(text),
        mimeType: "text/plain",
        sizeBytes: new Blob([text]).size,
        uri: "",
        kind: "text",
        text,
        lineCount: lineCount(text),
        status: "ready",
      },
    ]);
  }

  function addLinkChip(url: string) {
    const id = crypto.randomUUID();
    setPendingFiles((current) => [
      ...current,
      {
        id,
        name: hostFromUrl(url),
        mimeType: "text/uri-list",
        sizeBytes: url.length,
        uri: "",
        kind: "link",
        text: url,
        status: "ready",
      },
    ]);
  }

  function removeChip(id: string) {
    setPendingFiles((current) => {
      const chip = current.find((item) => item.id === id);
      if (chip?.previewUrl) URL.revokeObjectURL(chip.previewUrl);
      return current.filter((item) => item.id !== id);
    });
    retryFiles.current.delete(id);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (sendingPrompt || !connected) return;
    const prompt = draft.trim();
    if ((!prompt && pendingFiles.length === 0) || !botId) return;
    onSubmit(prompt, pendingFiles);
    setDraft("");
    setPendingFiles([]);
  }

  const idleStop = Boolean(activeRun) && !draft.trim() && pendingFiles.length === 0;

  return (
    <div className="composer-dock">
      {hostBanner ? (
        <output className="host-setup-banner">
          <p>{hostBanner.line}</p>
          <button type="button" onClick={hostBanner.onFix}>
            {hostBanner.fixLabel}
          </button>
        </output>
      ) : null}
      <form
        className={[
          "composer",
          multiline ? "is-multiline" : "",
          draft.trim() || pendingFiles.length > 0 ? "is-ready" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        onSubmit={submit}
      >
        {queuedFollowUp ? (
          <p className="composer-queue">
            <span>
              Will send after this step
              {queuedFollowUp.prompt ? `: ${queuedFollowUp.prompt.slice(0, 80)}` : ""}
            </span>
            <button type="button" onClick={onQueueCancel}>
              Cancel
            </button>
            <button type="button" onClick={onQueueSendNow}>
              Send now
            </button>
          </p>
        ) : null}
        <ComposerTray
          chips={pendingFiles}
          onRemove={removeChip}
          onRetry={(id) => {
            const file = retryFiles.current.get(id);
            if (!file) return;
            setPendingFiles((current) =>
              current.map((item) =>
                item.id === id ? { ...item, status: "uploading", error: undefined } : item,
              ),
            );
            void uploadChip(id, file);
          }}
          onEditText={(chip) => {
            if (!chip.text) return;
            setDraft((current) => (current ? `${current}\n\n${chip.text}` : (chip.text ?? "")));
            removeChip(chip.id);
          }}
        />
        <button
          type="button"
          className="composer-icon"
          title="Attach files"
          aria-label="Attach files"
          disabled={!botId}
          onClick={() => fileInputRef.current?.click()}
        >
          <Plus size={18} aria-hidden="true" />
        </button>
        <TextArea
          ref={composerRef}
          aria-label={botId ? `Message ${botName}` : "Connect and choose a bot"}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setCaret(event.target.selectionStart ?? event.target.value.length);
            setSuggestIndex(0);
            const node = event.target;
            node.style.height = "0px";
            const next = composerBoxHeight(node.scrollHeight, window.innerHeight);
            node.style.height = `${next}px`;
            setMultiline(next > 48);
          }}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
          onPaste={(event) => {
            const data = event.clipboardData;
            const files: File[] = [];
            const push = (file: File | null) => {
              if (!file) return;
              if (
                files.some(
                  (existing) =>
                    existing.name === file.name &&
                    existing.size === file.size &&
                    existing.type === file.type &&
                    existing.lastModified === file.lastModified,
                )
              ) {
                return;
              }
              files.push(file);
            };
            if (data.files) for (const file of Array.from(data.files)) push(file);
            if (data.items) {
              for (const item of Array.from(data.items)) {
                if (item.kind === "file") push(item.getAsFile());
              }
            }
            const plain = data.getData("text/plain") ?? "";
            const kind = classifyPaste({
              shiftKey: shiftHeld.current,
              plainText: plain,
              fileCount: files.length,
            });
            if (kind === "inline") return;
            event.preventDefault();
            if (kind === "files") {
              void addDroppedFiles(files).catch((err) =>
                onError(err instanceof Error ? err.message : String(err)),
              );
            } else if (kind === "text-chip") addTextChip(plain);
            else if (kind === "link") addLinkChip(plain.trim());
          }}
          placeholder="Ask DeadLettersBot"
          disabled={!botId}
          rows={1}
          onKeyUp={(event) => {
            if (event.key === "Shift") shiftHeld.current = false;
          }}
          onKeyDown={(event) => {
            if (event.key === "Shift") shiftHeld.current = true;
            if (suggestions.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
              event.preventDefault();
              setSuggestIndex((current) => {
                const next = event.key === "ArrowDown" ? current + 1 : current - 1;
                return (next + suggestions.length) % suggestions.length;
              });
              return;
            }
            if (suggestions.length > 0 && event.key === "Enter" && suggestions[suggestionPick]) {
              event.preventDefault();
              chooseSuggestion(suggestions[suggestionPick]);
              return;
            }
            if (event.key === "Escape") {
              if (activeRun) {
                event.preventDefault();
                onStop();
                return;
              }
              event.currentTarget.blur();
              return;
            }
            if (event.key === "ArrowUp" && !draft && event.currentTarget.selectionStart === 0) {
              if (lastUserText) {
                event.preventDefault();
                setDraft(lastUserText);
              }
              return;
            }
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          className="app-textarea"
        />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            const files = event.target.files;
            if (files?.length)
              void addDroppedFiles(files).catch((err) =>
                onError(err instanceof Error ? err.message : String(err)),
              );
            event.target.value = "";
          }}
        />
        <ComposerSuggest
          items={suggestions}
          selected={suggestionPick}
          onHover={setSuggestIndex}
          onChoose={chooseSuggestion}
        />
        {voiceLine ? <p className="composer-interim">{voiceLine}</p> : null}
        <div className="composer-footer">
          <button type="button" className="composer-mode" onClick={onOpenModel}>
            {modelLabel}
          </button>
          <button
            type="button"
            className={`composer-mode${composerSurface !== "chat" ? " is-on" : ""}`}
            aria-pressed={composerSurface !== "chat"}
            title="Where this message runs. This PC is the real computer. VM is the cloud browser."
            onClick={() => {
              onSurfaceChange(
                composerSurface === "chat" ? "host" : composerSurface === "host" ? "vm" : "chat",
              );
            }}
          >
            {composerSurface === "host" ? "This PC" : composerSurface === "vm" ? "VM" : "Chat"}
          </button>
          {voiceLive ? (
            <span className="composer-wave" aria-hidden="true">
              {(voiceLevels.length ? voiceLevels : [0.3, 0.7, 0.5, 0.8, 0.4]).map(
                (level, index) => (
                  <i
                    key={`voice-${index}-${level}`}
                    style={{ height: `${4 + Math.round(level * 12)}px` }}
                  />
                ),
              )}
            </span>
          ) : null}
          <button
            type="button"
            className={`composer-icon${voiceLive ? " is-listening" : ""}`}
            aria-label={voiceLive ? "Stop voice input" : "Voice input"}
            aria-pressed={voiceLive}
            title={voiceLive ? "Stop dictation" : "Hold to talk, or click to dictate"}
            onPointerDown={(event) => {
              event.preventDefault();
              voice.holdStart();
            }}
            onPointerUp={voice.holdEnd}
            onPointerLeave={voice.holdEnd}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                voice.toggle();
              }
            }}
          >
            <Mic size={16} aria-hidden="true" />
          </button>
          <Button
            type={idleStop ? "button" : "submit"}
            variant="solid"
            className={`primary composer-send${idleStop ? " is-stop" : ""}`}
            disabled={
              idleStop
                ? false
                : sendingPrompt ||
                  !botId ||
                  !connected ||
                  (!draft.trim() && pendingFiles.length === 0)
            }
            aria-busy={sendingPrompt}
            aria-label={idleStop ? "Stop run" : sendingPrompt ? "Sending message" : "Send message"}
            title="Send · Enter"
            onClick={idleStop ? () => onStop() : undefined}
          >
            <span className="composer-send-glyph">
              {sendingPrompt ? (
                <LoaderCircle className="glyph spin" aria-hidden="true" />
              ) : (
                <>
                  <ArrowUp className="glyph composer-glyph-send" aria-hidden="true" />
                  <Square className="glyph composer-glyph-stop" aria-hidden="true" />
                </>
              )}
            </span>
          </Button>
        </div>
      </form>
    </div>
  );
});
