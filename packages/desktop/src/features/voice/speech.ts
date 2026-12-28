export type SpeechSession = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  onresult:
    | ((event: {
        resultIndex: number;
        results: ArrayLike<{ isFinal: boolean; 0?: { transcript: string } } | undefined>;
      }) => void)
    | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
};

export function speechRecognitionCtor(): (new () => SpeechSession) | null {
  const host = window as Window & {
    SpeechRecognition?: new () => SpeechSession;
    webkitSpeechRecognition?: new () => SpeechSession;
  };
  return host.SpeechRecognition ?? host.webkitSpeechRecognition ?? null;
}

export function voiceSupported(): boolean {
  return Boolean(speechRecognitionCtor()) || Boolean(navigator.mediaDevices?.getUserMedia);
}
