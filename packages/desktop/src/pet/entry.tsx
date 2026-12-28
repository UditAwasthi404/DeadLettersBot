import { type PointerEvent, StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { BrandThemeId } from "../design/brand-themes.ts";
import { readStoredPalette, STORAGE_PALETTE } from "../design/personalization.ts";
import { NimbusKitty } from "./NimbusKitty";
import { PetBubble } from "./PetBubble";
import { PetInput } from "./PetInput";
import type { PetSettings } from "./types";
import { DEFAULT_PET_SETTINGS } from "./types";
import { usePetState } from "./usePetState";
import "../design/themes.css";
import "../design/liquid-glass.css";
import "./pet.css";
import "./pet-skins.css";
import "../design/monochrome-tokens.css";

const DRAG_THRESHOLD_PX = 5;
const SETTLE_MS = 250;
const TILT_MAX_DEG = 8;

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

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function readBrandTheme(): BrandThemeId {
  try {
    const raw = localStorage.getItem("agentos:brand-theme");
    if (raw === "kitty" || raw === "ultron" || raw === "deadletter" || raw === "glass") return raw;
    if (raw === "ultron-kitty" || localStorage.getItem("agentos:palette") === "ultron") return "ultron";
  } catch {
    // ignore
  }
  return "deadletter";
}

function PetApp() {
  const [settings, setSettings] = useState<PetSettings>(DEFAULT_PET_SETTINGS);
  const [skin, setSkin] = useState<BrandThemeId>(readBrandTheme);
  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);
  const [carried, setCarried] = useState(false);
  const [settling, setSettling] = useState(false);
  const pet = usePetState(settings);
  const dragStarted = useRef(false);
  const dragMoved = useRef(false);
  const interactiveRef = useRef(false);
  const previousMood = useRef(pet.mood);
  const dragOrigin = useRef<{ x: number; y: number } | null>(null);
  const lastScreenX = useRef(0);
  const tiltRef = useRef(0);
  const rootRef = useRef<HTMLElement | null>(null);
  const settleTimer = useRef<number | null>(null);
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
      if (event.type === "settings") {
        setSettings(event.settings);
        if (event.settings.brandTheme) {
          setSkin(event.settings.brandTheme);
          document.documentElement.dataset.brandTheme = event.settings.brandTheme;
        }
      }
    });
    return () => {
      active = false;
      stop();
    };
  }, []);

  useEffect(() => {
    const apply = (next: BrandThemeId) => {
      setSkin(next);
      document.documentElement.dataset.brandTheme = next;
    };
    apply(settings.brandTheme || readBrandTheme());
  }, [settings.brandTheme]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== "agentos:brand-theme" || !event.newValue) return;
      const next = event.newValue;
      if (next !== "kitty" && next !== "ultron" && next !== "deadletter") return;
      setSkin(next);
      document.documentElement.dataset.brandTheme = next;
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    const syncPalette = () => {
      document.documentElement.dataset.palette = readStoredPalette();
    };
    syncPalette();
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_PALETTE) syncPalette();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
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
      if (dragStarted.current) return;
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

  useEffect(
    () => () => {
      if (settleTimer.current) window.clearTimeout(settleTimer.current);
    },
    [],
  );

  function setCarryTilt(degrees: number) {
    tiltRef.current = degrees;
    rootRef.current?.style.setProperty("--carry-tilt", `${degrees}deg`);
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>) {
    dragStarted.current = true;
    dragMoved.current = false;
    dragOrigin.current = { x: event.screenX, y: event.screenY };
    lastScreenX.current = event.screenX;
    setCarryTilt(0);
    setCarried(false);
    setSettling(false);
    if (settleTimer.current) {
      window.clearTimeout(settleTimer.current);
      settleTimer.current = null;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    window.agentOS.pet.dragStart();
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    if (!dragStarted.current || !dragOrigin.current) return;
    const distance =
      Math.abs(event.screenX - dragOrigin.current.x) +
      Math.abs(event.screenY - dragOrigin.current.y);
    if (distance <= DRAG_THRESHOLD_PX) return;
    if (!dragMoved.current) {
      dragMoved.current = true;
      setCarried(true);
    }
    if (!prefersReducedMotion()) {
      const dx = event.screenX - lastScreenX.current;
      lastScreenX.current = event.screenX;
      const target = Math.max(-TILT_MAX_DEG, Math.min(TILT_MAX_DEG, dx * 1.35));
      setCarryTilt(tiltRef.current * 0.62 + target * 0.38);
    }
  }

  function endDrag() {
    if (!dragStarted.current) return;
    const wasMoved = dragMoved.current;
    dragStarted.current = false;
    dragOrigin.current = null;
    window.agentOS.pet.dragEnd();
    setCarried(false);
    setCarryTilt(0);
    if (wasMoved) {
      if (!prefersReducedMotion()) {
        setSettling(true);
        settleTimer.current = window.setTimeout(() => {
          setSettling(false);
          settleTimer.current = null;
        }, SETTLE_MS);
      }
      window.setTimeout(() => {
        dragMoved.current = false;
      }, 0);
    }
  }

  const rootClass = [
    "pet-root",
    isExpanded ? "is-expanded" : "",
    carried ? "is-carried" : "",
    settling ? "is-settling" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <main ref={rootRef} className={rootClass}>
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
          skin={skin}
          dragging={carried}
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
            if (dragStarted.current) return;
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
if (root) {
  createRoot(root).render(
    <StrictMode>
      <PetApp />
    </StrictMode>,
  );
}
