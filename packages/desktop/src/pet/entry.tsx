import { type PointerEvent, StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { NimbusKitty } from "./NimbusKitty";
import { PetBubble } from "./PetBubble";
import { PetInput } from "./PetInput";
import type { PetSettings } from "./types";
import { DEFAULT_PET_SETTINGS } from "./types";
import { usePetState } from "./usePetState";
import "./pet.css";

function playMew(): void {
  try {
    const context = new AudioContext();
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.055, context.currentTime + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.46);
    gain.connect(context.destination);
    for (const [index, frequency] of [660, 880].entries()) {
      const oscillator = context.createOscillator();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      oscillator.connect(gain);
      oscillator.start(context.currentTime + index * 0.12);
      oscillator.stop(context.currentTime + 0.48);
    }
    window.setTimeout(() => void context.close(), 700);
  } catch {
    // Audio is optional and can be unavailable in some desktop sessions.
  }
}

function PetApp() {
  const [settings, setSettings] = useState<PetSettings>(DEFAULT_PET_SETTINGS);
  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);
  const pet = usePetState(settings);
  const dragStarted = useRef(false);
  const dragMoved = useRef(false);
  const interactiveRef = useRef(false);
  const previousMood = useRef(pet.mood);
  const dragOrigin = useRef<{ x: number; y: number } | null>(null);
  const isExpanded = pet.inputOpen || Boolean(pet.notice);

  useEffect(() => {
    if (pet.mood !== "idle" || pet.inputOpen || pet.notice) return;
    const timer = window.setTimeout(() => pet.setMood("sleeping"), 5 * 60 * 1000);
    return () => window.clearTimeout(timer);
  }, [pet.mood, pet.inputOpen, pet.notice, pet.setMood]);

  useEffect(() => {
    let active = true;
    void window.agentOS.pet.getSettings().then((next) => {
      if (active) setSettings(next);
    });
    const stop = window.agentOS.pet.onEvent((event) => {
      if (event.type === "settings") setSettings(event.settings);
    });
    return () => {
      active = false;
      stop();
    };
  }, []);

  useEffect(() => {
    if (pet.mood === "success" && previousMood.current !== "success" && pet.settings.sound)
      playMew();
    previousMood.current = pet.mood;
  }, [pet.mood, pet.settings.sound]);

  useEffect(() => {
    void window.agentOS.pet.setExpanded(isExpanded);
    interactiveRef.current = isExpanded;
    void window.agentOS.pet.setInteractive(isExpanded);
  }, [isExpanded]);

  useEffect(() => {
    const handleMouseMove = (event: MouseEvent) => {
      const target = document.elementFromPoint(event.clientX, event.clientY);
      const interactive = Boolean(
        target?.closest(".nimbus-kitty-button, .pet-input-card, .pet-bubble"),
      );
      if (interactiveRef.current === interactive) return;
      interactiveRef.current = interactive;
      void window.agentOS.pet.setInteractive(interactive);
    };
    window.addEventListener("mousemove", handleMouseMove);
    return () => window.removeEventListener("mousemove", handleMouseMove);
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape" && pet.inputOpen) pet.closeInput();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [pet.inputOpen, pet.closeInput]);

  function startDrag(event: PointerEvent<HTMLButtonElement>) {
    dragStarted.current = true;
    dragMoved.current = false;
    dragOrigin.current = { x: event.screenX, y: event.screenY };
    event.currentTarget.setPointerCapture(event.pointerId);
    void window.agentOS.pet.dragStart({ x: event.screenX, y: event.screenY });
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    if (!dragStarted.current || !dragOrigin.current) return;
    if (
      Math.abs(event.screenX - dragOrigin.current.x) +
        Math.abs(event.screenY - dragOrigin.current.y) >
      5
    )
      dragMoved.current = true;
    void window.agentOS.pet.dragMove({ x: event.screenX, y: event.screenY });
  }

  function endDrag() {
    if (!dragStarted.current) return;
    dragStarted.current = false;
    dragOrigin.current = null;
    void window.agentOS.pet.dragEnd();
    if (dragMoved.current)
      window.setTimeout(() => {
        dragMoved.current = false;
      }, 0);
  }

  return (
    <main className={`pet-root${isExpanded ? " is-expanded" : ""}`}>
      <div className="pet-air">
        {pet.inputOpen ? (
          <PetInput
            settings={pet.settings}
            initialFiles={droppedFiles}
            onInitialFilesHandled={() => setDroppedFiles([])}
            onClose={pet.closeInput}
            onSent={(prompt) => {
              pet.sent();
              void window.agentOS.pet.updateRecentPrompt(prompt);
            }}
          />
        ) : pet.notice ? (
          <PetBubble
            notice={pet.notice}
            queuedCount={pet.queuedCount}
            onOpen={() => {
              void window.agentOS.pet.focusTask({
                agentId: pet.notice?.agentId,
                runId: pet.notice?.runId,
              });
              pet.dismissNotice();
            }}
            onTakeover={() => {
              void window.agentOS.pet.focusTask({
                agentId: pet.notice?.agentId,
                runId: pet.notice?.runId,
              });
              pet.dismissNotice();
            }}
            onApprove={() => {
              if (pet.notice?.localFrame)
                void window.agentOS.pet.localDecision("allow", pet.notice.localFrame);
              else if (pet.notice?.runId && pet.notice.agentId && pet.notice.actionId)
                void window.agentOS.pet.decide({
                  agentId: pet.notice.agentId,
                  runId: pet.notice.runId,
                  actionId: pet.notice.actionId,
                  decision: "allow_once",
                });
              pet.dismissNotice();
            }}
            onDeny={() => {
              if (pet.notice?.localFrame)
                void window.agentOS.pet.localDecision("deny", pet.notice.localFrame);
              else if (pet.notice?.runId && pet.notice.agentId && pet.notice.actionId)
                void window.agentOS.pet.decide({
                  agentId: pet.notice.agentId,
                  runId: pet.notice.runId,
                  actionId: pet.notice.actionId,
                  decision: "deny",
                });
              pet.dismissNotice();
            }}
            onDismiss={pet.dismissNotice}
          />
        ) : null}
      </div>
      <div className="pet-kitty-dock">
        <NimbusKitty
          mood={pet.mood}
          size={pet.settings.size}
          queuedCount={pet.queuedCount}
          onActivate={() => {
            if (dragMoved.current) {
              dragMoved.current = false;
              return;
            }
            pet.openInput();
          }}
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerLeave={() => {
            if (!dragStarted.current && !isExpanded) {
              interactiveRef.current = false;
              void window.agentOS.pet.setInteractive(false);
            }
            if (pet.mood === "hover") pet.setMood("idle");
          }}
          onMouseMove={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            const x = Math.max(
              -2.4,
              Math.min(2.4, (event.clientX - bounds.left - bounds.width / 2) / 24),
            );
            const y = Math.max(
              -1.6,
              Math.min(1.6, (event.clientY - bounds.top - bounds.height / 2) / 36),
            );
            event.currentTarget.style.setProperty("--gaze-x", `${x}px`);
            event.currentTarget.style.setProperty("--gaze-y", `${y}px`);
            if (!interactiveRef.current) {
              interactiveRef.current = true;
              void window.agentOS.pet.setInteractive(true);
            }
            if (!pet.inputOpen && !pet.notice && pet.mood !== "thinking" && pet.mood !== "working")
              pet.setMood("hover");
          }}
          onDropFiles={(files) => {
            setDroppedFiles(Array.from(files));
            pet.openInput();
          }}
        />
      </div>
    </main>
  );
}

const root = document.getElementById("root");
async function mountPet(): Promise<void> {
  if (!root) return;
  if (typeof window.agentOS?.pet?.getSettings !== "function") {
    try {
      const { installTauriAgentOS } = await import("../tauri-agentos");
      await installTauriAgentOS();
    } catch {
      // Pet requires the Tauri host bridge.
    }
  }
  createRoot(root).render(
    <StrictMode>
      <PetApp />
    </StrictMode>,
  );
}
void mountPet();
