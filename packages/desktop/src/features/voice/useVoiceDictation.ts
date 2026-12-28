import { useCallback, useEffect, useRef, useState } from "react";
import { type SpeechSession, speechRecognitionCtor } from "./speech.ts";

type VoiceDictationOptions = {
  onFinal: (text: string) => void;
  onUnsupported?: () => void;
};

export function useVoiceDictation({ onFinal, onUnsupported }: VoiceDictationOptions) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const sessionRef = useRef<SpeechSession | { stop: () => void } | null>(null);
  const holdRef = useRef(false);
  const holdStartedAt = useRef(0);
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;

  const stop = useCallback(() => {
    sessionRef.current?.stop();
    sessionRef.current = null;
    setListening(false);
    setInterim("");
  }, []);

  const start = useCallback(async () => {
    if (sessionRef.current) return;
    const Ctor = speechRecognitionCtor();
    if (!Ctor) {
      if (!navigator.mediaDevices?.getUserMedia) {
        onUnsupported?.();
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        sessionRef.current = {
          stop: () => {
            for (const track of stream.getTracks()) track.stop();
          },
        };
        setListening(true);
        setInterim("Listening…");
      } catch {
        onUnsupported?.();
      }
      return;
    }
    const session = new Ctor();
    session.continuous = true;
    session.interimResults = true;
    session.lang = "en-US";
    session.onresult = (event) => {
      let finalText = "";
      let nextInterim = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const row = event.results[index];
        const said = row?.[0]?.transcript ?? "";
        if (row?.isFinal) finalText += said;
        else nextInterim += said;
      }
      if (finalText.trim()) onFinalRef.current(finalText.trim());
      setInterim(nextInterim.trim());
    };
    session.onerror = () => {
      setListening(false);
      setInterim("");
    };
    session.onend = () => {
      setListening(false);
      sessionRef.current = null;
    };
    sessionRef.current = session;
    session.start();
    setListening(true);
  }, [onUnsupported]);

  const toggle = useCallback(() => {
    if (listening) stop();
    else void start();
  }, [listening, start, stop]);

  const holdStart = useCallback(() => {
    if (listening) {
      stop();
      holdRef.current = false;
      return;
    }
    holdRef.current = true;
    holdStartedAt.current = Date.now();
    void start();
  }, [listening, start, stop]);

  const holdEnd = useCallback(() => {
    if (!holdRef.current) return;
    const held = Date.now() - holdStartedAt.current;
    holdRef.current = false;
    if (held >= 280) stop();
  }, [stop]);

  useEffect(() => () => stop(), [stop]);

  return { listening, interim, toggle, holdStart, holdEnd, stop };
}
