import { useCallback, useEffect, useRef, useState } from "react";
import type { KittyMood } from "./NimbusKitty";
import type { PetBridgeEvent, PetNotice, PetSettings } from "./types";

export function usePetState(initialSettings: PetSettings) {
  const [settings, setSettings] = useState(initialSettings);
  const [mood, setMood] = useState<KittyMood>("idle");
  const [inputOpen, setInputOpen] = useState(false);
  const [notice, setNotice] = useState<PetNotice | null>(null);
  const [queue, setQueue] = useState<PetNotice[]>([]);
  const noticeRef = useRef<PetNotice | null>(null);
  const queueRef = useRef<PetNotice[]>([]);

  const setCurrentNotice = useCallback((next: PetNotice | null) => {
    noticeRef.current = next;
    setNotice(next);
  }, []);

  const moodForNotice = useCallback((next: PetNotice | null): KittyMood => {
    if (!next) return "idle";
    if (next.kind === "confirmation" || next.kind === "input") return "attention";
    if (/complete|success|finished/i.test(next.title)) return "success";
    if (/failed|error/i.test(next.title)) return "error";
    return "working";
  }, []);

  const advanceNotice = useCallback(() => {
    const [next, ...rest] = queueRef.current;
    queueRef.current = rest;
    setQueue(rest);
    setCurrentNotice(next ?? null);
    setMood(moodForNotice(next ?? null));
  }, [moodForNotice, setCurrentNotice]);

  useEffect(() => {
    setSettings(initialSettings);
  }, [initialSettings]);

  useEffect(
    () =>
      window.agentOS.pet.onEvent((event: PetBridgeEvent) => {
        if (event.type === "settings") {
          setSettings(event.settings);
          return;
        }
        if (event.type === "open-input") {
          setInputOpen(true);
          setCurrentNotice(null);
          setMood("listening");
          return;
        }
        if (event.type === "sleep") {
          setInputOpen(false);
          setMood(event.sleeping ? "sleeping" : "idle");
          if (event.sleeping) {
            queueRef.current = [];
            setQueue([]);
            setCurrentNotice(null);
          }
          return;
        }
        if (event.type === "prompt-sent") {
          setInputOpen(false);
          setCurrentNotice(null);
          setMood("thinking");
          return;
        }
        if (event.type === "notice") {
          setInputOpen(false);
          if (noticeRef.current) {
            queueRef.current = [...queueRef.current, event.notice];
            setQueue(queueRef.current);
          } else setCurrentNotice(event.notice);
          if (!noticeRef.current || noticeRef.current.id === event.notice.id)
            setMood(moodForNotice(event.notice));
        }
      }),
    [moodForNotice, setCurrentNotice],
  );

  useEffect(() => {
    if (!notice?.transient) return;
    const timer = window.setTimeout(() => {
      advanceNotice();
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [notice, advanceNotice]);

  const dismissNotice = useCallback(() => {
    advanceNotice();
  }, [advanceNotice]);

  const closeInput = useCallback(() => {
    setInputOpen(false);
    setMood(noticeRef.current ? moodForNotice(noticeRef.current) : "idle");
  }, [moodForNotice]);

  const openInput = useCallback(() => {
    setInputOpen(true);
    setCurrentNotice(null);
    setMood("listening");
  }, [setCurrentNotice]);

  const sent = useCallback(() => {
    setInputOpen(false);
    setCurrentNotice(null);
    setMood("thinking");
  }, [setCurrentNotice]);

  return {
    settings,
    mood,
    inputOpen,
    notice,
    queuedCount: queue.length,
    setInputOpen,
    setMood,
    openInput,
    closeInput,
    sent,
    dismissNotice,
  };
}
