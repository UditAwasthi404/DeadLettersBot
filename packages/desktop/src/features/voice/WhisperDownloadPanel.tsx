import { useState } from "react";
import { decideWhisperDownload } from "./whisper-download.ts";

/** Consent gate for local Whisper weights. Nothing is fetched from this panel. */
export function WhisperDownloadPanel() {
  const [consented, setConsented] = useState(false);
  const [status, setStatus] = useState("Local dictation still uses the browser speech path.");
  const [progress, setProgress] = useState(0);

  function requestDownload() {
    const decision = decideWhisperDownload({
      consented,
      url: "https://invalid.example/whisper",
      expectedSha256: "",
    });
    setProgress(0);
    setStatus(decision.ok ? "Download is ready to start." : decision.error);
  }

  return (
    <article className="dlb-settings-group" data-settings-group="voice">
      <h3>Voice download</h3>
      <p className="dlb-settings-hint">
        Local Whisper weights download only after you agree. The digest must be pinned. Cancel leaves dictation unchanged.
      </p>
      <label className="skill-approval-toggle">
        <input
          type="checkbox"
          checked={consented}
          onChange={(event) => setConsented(event.target.checked)}
        />
        I agree to download the local speech model
      </label>
      <p aria-label="Whisper download progress">{progress}%</p>
      <button type="button" onClick={requestDownload} disabled={!consented}>
        Download speech model
      </button>
      <button
        type="button"
        onClick={() => {
          setProgress(0);
          setStatus("Download cancelled. Dictation is unchanged.");
        }}
      >
        Cancel download
      </button>
      <button type="button" onClick={requestDownload} disabled={!consented}>
        Retry download
      </button>
      <p className="dlb-settings-hint">{status}</p>
    </article>
  );
}
