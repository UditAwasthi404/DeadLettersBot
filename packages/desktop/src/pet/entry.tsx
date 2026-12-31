import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { CompanionPill, type CompanionPillState } from "../features/companion/CompanionPill.tsx";
import { useVoiceDictation } from "../features/voice/useVoiceDictation.ts";
import "../design/dlb-tokens.css";
import "../design/onboarding.css";
import "./pet.css";

const IDLE: CompanionPillState = {
  narration: "Ready",
  running: false,
  paused: false,
};

function PetApp() {
  const [state, setState] = useState<CompanionPillState>(IDLE);
  const dragMoved = useRef(false);
  const voice = useVoiceDictation({
    onFinal: (text) => {
      void window.agentOS.companion?.dictate?.(text);
    },
  });

  useEffect(() => {
    void window.agentOS.pet.setInteractive(true);
    const stop = window.agentOS.companion?.onState?.((next) => {
      setState({
        mood: next.mood,
        narration: next.narration || "Ready",
        running: Boolean(next.running),
        paused: Boolean(next.paused),
      });
    });
    return () => stop?.();
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      void window.agentOS.companion?.control(state.paused ? "stop" : "pause");
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [state.paused]);

  return (
    <main
      className="pet-root dlb-companion-root"
      onPointerDown={(event) => {
        dragMoved.current = false;
        if ((event.target as HTMLElement).closest("button")) return;
        window.agentOS.pet.dragStart();
      }}
      onPointerMove={() => {
        dragMoved.current = true;
      }}
      onPointerUp={() => window.agentOS.pet.dragEnd()}
    >
      <CompanionPill
        state={{ ...state, listening: voice.listening, interim: voice.interim }}
        onPause={() => void window.agentOS.companion?.control("pause")}
        onResume={() => void window.agentOS.companion?.control("resume")}
        onTakeOver={() => void window.agentOS.companion?.control("takeover")}
        onStop={() => void window.agentOS.companion?.control("stop")}
        onToggleVoice={voice.toggle}
        onVoiceHoldStart={voice.holdStart}
        onVoiceHoldEnd={voice.holdEnd}
      />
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
