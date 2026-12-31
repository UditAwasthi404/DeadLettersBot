import { Button, TextArea } from "@radix-ui/themes";
import {
  type FormEvent,
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { filesFromDataTransfer } from "../../clipboard-files.ts";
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
import { easeFieldHeight } from "../../design/motion.ts";
import type { FileLibraryItem } from "../../file-library.ts";
import { createUploadQueue } from "../../upload-queue.ts";
import { DestinationPicker } from "../host/DestinationPicker.tsx";
import { useVoiceDictation } from "../voice/useVoiceDictation.ts";
import { ComposerFlow } from "./ComposerFlow.tsx";
import { PermissionModePicker } from "./PermissionModePicker.tsx";
import type { PermissionMode } from "./permission-mode.ts";
import { uploadComposerFile } from "./upload-client.ts";

export type ComposerHandle = {
  setDraft: (text: string) => void;
  appendDraft: (text: string) => void;
  clear: () => void;
  restore: (prompt: string, attachments: ComposerChip[]) => void;
  focus: () => void;
  getDraft: () => string;
  attachFiles: (files: FileList | File[]) => Promise<void>;
  attachLibrary: (file: FileLibraryItem) => void;
};

export type ComposerMention = { id: string; label: string; hint: string };

type ComposerProps = {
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
  /** False marks This PC unavailable in the destination picker. */
  hostReady?: boolean;
  /** False marks VM unavailable in the destination picker. */
  vmReady?: boolean;
  hostUnavailableReason?: string;
  vmUnavailableReason?: string;
  cloudReady?: boolean;
  cloudUnavailableReason?: string;
  composerPlacement?: import("../host/destination.ts").PlacementChoice;
  onPlacementChange?: (placement: import("../host/destination.ts").PlacementChoice) => void;
  /** Labels new input "Update this task" while a run is active. */
  updateTask?: boolean;
  permissionMode?: PermissionMode;
  permissionBusy?: boolean;
  onPermissionMode?: (mode: PermissionMode) => void;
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
  previewEnabled?: boolean;
  preview?: boolean;
  onPreviewChange?: (preview: boolean) => void;
  liveEnabled?: boolean;
  onOpenLive?: () => void;
};

function readDraft(botId: string): string {
  if (!botId) return "";
  try {
    return localStorage.getItem(draftStorageKey(botId)) ?? "";
  } catch {
    return "";
  }
}

function saveDraft(botId: string, draft: string) {
  if (!botId) return;
  try {
    if (draft) localStorage.setItem(draftStorageKey(botId), draft);
    else localStorage.removeItem(draftStorageKey(botId));
  } catch {
    // ignore quota
  }
}

function revokeChipUrls(chips: readonly ComposerChip[]) {
  for (const chip of chips) {
    if (chip.previewUrl) URL.revokeObjectURL(chip.previewUrl);
  }
}

export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(
  {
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
    hostReady,
    vmReady,
    hostUnavailableReason,
    vmUnavailableReason,
    cloudReady,
    cloudUnavailableReason,
    composerPlacement,
    onPlacementChange,
    updateTask,
    permissionMode,
    permissionBusy,
    onPermissionMode,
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
    previewEnabled,
    preview,
    onPreviewChange,
    liveEnabled,
    onOpenLive,
  },
  ref,
) {
  const [draft, setDraft] = useState(() => readDraft(botId));
  const [caret, setCaret] = useState(0);
  const [suggestIndex, setSuggestIndex] = useState(0);
  const [pendingFiles, setPendingFiles] = useState<ComposerChip[]>([]);
  const [multiline, setMultiline] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const retryFiles = useRef(new Map<string, File>());
  const pendingRef = useRef<ComposerChip[]>([]);
  const shiftHeld = useRef(false);
  const [draftOwner, setDraftOwner] = useState(botId);
  const uploadAuth = useRef({ botId, baseUrl, token });
  uploadAuth.current = { botId, baseUrl, token };
  const addDroppedFilesRef = useRef<(files: FileList | File[]) => Promise<void>>(async () => {});
  const stashedFiles = useRef(new Map<string, ComposerChip[]>());
  const uploadQueue = useRef<ReturnType<typeof createUploadQueue> | null>(null);
  if (!uploadQueue.current) {
    uploadQueue.current = createUploadQueue({
      concurrency: 3,
      run: (job, signal, onProgress) =>
        uploadComposerFile({
          job,
          botId: uploadAuth.current.botId,
          baseUrl: uploadAuth.current.baseUrl,
          token: uploadAuth.current.token,
          signal,
          onProgress,
        }),
      onChange: (event) => {
        const apply = (current: ComposerChip[]): ComposerChip[] =>
          current.map((item) => {
            if (item.id !== event.id) return item;
            if (event.status === "ready" && event.result) {
              retryFiles.current.delete(item.id);
              return {
                ...item,
                ...event.result,
                kind: item.kind,
                previewUrl: item.previewUrl,
                status: "ready",
                progress: 1,
                error: undefined,
              };
            }
            if (event.status === "error") {
              return {
                ...item,
                status: "error",
                error: event.error,
                progress: event.loaded / Math.max(1, event.total),
              };
            }
            if (event.status === "cancelled") {
              return { ...item, status: "error", error: "Upload cancelled", progress: 0 };
            }
            return {
              ...item,
              status: "uploading",
              progress: event.total ? event.loaded / event.total : item.progress,
            };
          });
        for (const [owner, files] of stashedFiles.current)
          stashedFiles.current.set(owner, apply(files));
        setPendingFiles(apply);
      },
    });
  }
  // Each bot keeps its own unsent draft and attachments.
  if (draftOwner !== botId) {
    setDraftOwner(botId);
    setDraft(draftOwner || !draft ? readDraft(botId) : draft);
    setCaret(0);
    setMultiline(false);
    if (draftOwner) {
      // An approval can switch bots without warning, so keep attachments for the return.
      if (pendingFiles.length) stashedFiles.current.set(draftOwner, pendingFiles);
      else stashedFiles.current.delete(draftOwner);
      setPendingFiles(stashedFiles.current.get(botId) ?? []);
    }
  }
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
      setPendingFiles((current) => {
        revokeChipUrls(current);
        return [];
      });
    },
    restore: (prompt: string, attachments: ComposerChip[]) => {
      setDraft((current) => current || prompt);
      setPendingFiles((current) => (current.length ? current : attachments));
    },
    focus: () => composerRef.current?.focus(),
    getDraft: () => draft,
    attachFiles: (files) => addDroppedFiles(files),
    attachLibrary: (file) => attachLibraryFile(file),
  }));

  useEffect(() => {
    saveDraft(draftOwner, draft);
  }, [draft, draftOwner]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: size a restored draft once per bot.
  useEffect(() => {
    const node = composerRef.current;
    if (!node) return;
    if (!draft) {
      node.style.height = "";
      return;
    }
    const next = composerBoxHeight(node.scrollHeight, window.innerHeight);
    node.style.height = `${next}px`;
    setMultiline(next > 48);
  }, [draftOwner]);

  useEffect(() => {
    const node = composerRef.current;
    if (node && !draft && node.style.height)
      easeFieldHeight(node, () => {
        node.style.height = "";
      });
  }, [draft]);

  useEffect(() => {
    pendingRef.current = pendingFiles;
  }, [pendingFiles]);

  useEffect(() => {
    const stashed = stashedFiles.current;
    return () => {
      revokeChipUrls(pendingRef.current);
      for (const files of stashed.values()) revokeChipUrls(files);
    };
  }, []);

  useEffect(() => {
    const onProgress = window.agentOS?.files?.onUploadProgress;
    if (!onProgress) return;
    return onProgress((event) => {
      setPendingFiles((current) =>
        current.map((item) =>
          item.id === event.id && item.status === "uploading"
            ? {
                ...item,
                progress: event.total ? event.loaded / event.total : item.progress,
              }
            : item,
        ),
      );
    });
  }, []);

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (event.defaultPrevented) return;
      const files = filesFromDataTransfer(event.clipboardData);
      if (!files.length) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT")) return;
      event.preventDefault();
      void addDroppedFilesRef
        .current(files)
        .catch((err) => onError(err instanceof Error ? err.message : String(err)));
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [onError]);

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

  function attachLibraryFile(file: FileLibraryItem) {
    void (async () => {
      let uri = file.uri ?? "";
      const attachmentId = file.attachmentId ?? file.id;
      if (!uri && attachmentId && botId && token) {
        try {
          const params = new URLSearchParams({ name: file.name, mimeType: file.mimeType });
          const stored = (await window.agentOS.apiRequest({
            baseUrl,
            token,
            path: `/v1/bots/${encodeURIComponent(botId)}/attachments/${encodeURIComponent(attachmentId)}?${params}`,
            method: "GET",
          })) as { uri?: string };
          uri = stored.uri ?? "";
        } catch (err) {
          onError(err instanceof Error ? err.message : String(err));
          return;
        }
      }
      if (!attachmentId || !uri) {
        onError("That library file is not ready to attach.");
        return;
      }
      setPendingFiles((current) => {
        if (current.some((chip) => chip.id === attachmentId || chip.uri === uri)) {
          return current;
        }
        return [
          ...current,
          {
            id: attachmentId,
            name: file.name,
            mimeType: file.mimeType,
            sizeBytes: file.sizeBytes,
            uri,
            kind: file.mimeType.startsWith("image/") ? "image" : "file",
            status: "ready",
          },
        ];
      });
    })();
  }

  async function addDroppedFiles(files: FileList | File[]) {
    addDroppedFilesRef.current = addDroppedFiles;
    if (!botId || !token) {
      onError("Connect and choose a bot before attaching files.");
      return;
    }
    let used = pendingRef.current.reduce((sum, file) => sum + file.sizeBytes, 0);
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
          progress: 0.04,
        },
      ]);
      uploadQueue.current?.enqueue({
        id,
        name,
        mimeType: file.type || "application/octet-stream",
        sizeBytes: file.size,
        file,
        path: window.agentOS?.files?.pathForFile?.(file),
      });
    }
  }
  addDroppedFilesRef.current = addDroppedFiles;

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
    uploadQueue.current?.cancel(id);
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
    setPendingFiles((current) => {
      revokeChipUrls(current);
      return [];
    });
  }

  const idleStop = Boolean(activeRun) && !draft.trim() && pendingFiles.length === 0;
  const updating = Boolean(updateTask && activeRun && botId);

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
      <div className="dlb-composer-context">
        {updating ? (
          <p className="dlb-composer-update" aria-hidden="true">
            Update this task
          </p>
        ) : null}
        <DestinationPicker
          compact
          value={composerPlacement ?? composerSurface}
          onChange={onSurfaceChange}
          onPlacementChange={onPlacementChange}
          hostReady={hostReady}
          vmReady={vmReady}
          cloudReady={cloudReady ?? false}
          hostUnavailableReason={hostUnavailableReason}
          vmUnavailableReason={vmUnavailableReason}
          cloudUnavailableReason={cloudUnavailableReason}
        />
      </div>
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
          onCancel={(id) => {
            uploadQueue.current?.cancel(id);
          }}
          onRetry={(id) => {
            const file = retryFiles.current.get(id);
            if (!file) return;
            setPendingFiles((current) =>
              current.map((item) =>
                item.id === id
                  ? { ...item, status: "uploading", error: undefined, progress: 0.04 }
                  : item,
              ),
            );
            if (uploadQueue.current?.get(id)) uploadQueue.current.retry(id);
            else {
              uploadQueue.current?.enqueue({
                id,
                name: file.name || "Pasted image",
                mimeType: file.type || "application/octet-stream",
                sizeBytes: file.size,
                file,
                path: window.agentOS?.files?.pathForFile?.(file),
              });
            }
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
        <ComposerFlow value={draft}>
        <TextArea
          ref={composerRef}
          aria-label={
            updating
              ? "Update this task"
              : botId
                ? `Message ${botName}`
                : "Connect and choose a bot"
          }
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setCaret(event.target.selectionStart ?? event.target.value.length);
            setSuggestIndex(0);
            const node = event.target;
            easeFieldHeight(node, () => {
              node.style.height = "0px";
              const next = composerBoxHeight(node.scrollHeight, window.innerHeight);
              node.style.height = `${next}px`;
              setMultiline(next > 48);
            });
          }}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
          onPaste={(event) => {
            const data = event.clipboardData;
            const files = filesFromDataTransfer(data);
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
          placeholder={
            updating ? "Update this task" : botId ? `Message ${botName}` : "Ask DeadLettersBot"
          }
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
        </ComposerFlow>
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
          {permissionMode && onPermissionMode ? (
            <PermissionModePicker
              value={permissionMode}
              disabled={!botId || !connected}
              busy={permissionBusy}
              onChange={onPermissionMode}
            />
          ) : null}
          <button type="button" className="composer-mode" onClick={onOpenModel}>
            {modelLabel}
          </button>
          {previewEnabled && onPreviewChange ? (
            <button
              type="button"
              className="composer-mode"
              aria-pressed={preview === true}
              onClick={() => onPreviewChange(!preview)}
            >
              {preview ? "Preview on" : "Preview"}
            </button>
          ) : null}
          {liveEnabled && onOpenLive ? (
            <button type="button" className="composer-mode" onClick={onOpenLive}>
              Live
            </button>
          ) : null}
          {voiceLive ? (
            <span className="composer-wave" aria-hidden="true">
              {(voiceLevels.length ? voiceLevels : [0.3, 0.7, 0.5, 0.8, 0.4]).map(
                (level, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: fixed bar positions.
                  <i
                    key={index}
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
            aria-label={
              idleStop
                ? "Stop run"
                : sendingPrompt
                  ? "Sending message"
                  : updating
                    ? "Send update to this task"
                    : "Send message"
            }
            title={updating && !idleStop ? "Update this task · Enter" : "Send · Enter"}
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
