# OpenDive feature ledger

Build: working tree on `0c2e4f5`, Windows physical host `DESKTOP-QD2AHDC`. Flags stay off unless set to exactly `1`. Live Windows evidence is pending because this machine is not a disposable guest.

| Row | Owner | Flag | Platform | Status | Evidence |
|---|---|---|---|---|---|
| Shared control schema | host-line, host-schema, fast-host-lane | AGENTOS_HOST_SHORT_LINE | Windows | implemented, off | Round-trip and rejection tests passed. Five sample steps: JSON 211 chars, short lines 128 chars. Flag off. Not a desktop timing. |
| Short plans | host-short-plan, fast-host-lane | AGENTOS_HOST_SHORT_PLANS | Windows | implemented, unmeasured | Unit tests, including revision drop and permission withdrawal. Live interrupt matrix pending. |
| Fresh controls | host-marks, host-observe, host-driver | none | Windows | partial | UIA listing exists. 150-label budget is used by perception signatures. Live duplicate-label matrix pending. |
| Coordinate profile | host-coordinates | AGENTOS_HOST_COORD_PROFILE | Windows | implemented, off | Unit tests. Two-display DPI grid pending. |
| Typed open | host-open | AGENTOS_HOST_TYPED_OPEN | Windows | implemented, off | Unit tests. Live launch check pending. |
| Bounded history and recovery | host-context, host-recovery, host-finish | AGENTOS_HOST_RECOVERY, AGENTOS_HOST_COMPACT_CONTEXT | Windows | implemented, off | Unit tests. Live recovery pending. |
| Approval target binding | host-computer, host-session, runner | none | Windows | implemented, desktop not relaunched | Unit test refuses a changed target. Gateway copy includes the tools digest check. Digest is a 64-bit FNV pair. |
| Preview | host-preview, host-session, composer | AGENTOS_HOST_PREVIEW | Windows | implemented, off | Mutating preview issues no input. Masked capture is wired and not live-tested. |
| Companion pointer | host-session overlay | AGENTOS_HOST_PREVIEW for caption | Windows | partial | Existing click-through ghost. Caption only when preview flag is on. |
| Takeover and Resume | host-session | none | Windows | existing | Not remeasured on a guest. |
| Voice download | whisper-download, WhisperDownloadPanel | consent required | Windows | partial | Settings asks before download. No pinned digest is configured, so the panel refuses the fetch. Dictation still uses the browser speech path. Desktop not relaunched. |
| Provider readiness | provider-setup, role-router | strict pin | Windows | partial | Settings shows requested and effective route text. Strict grok-4.7 route proved with a synthetic request. Desktop not relaunched. |
| Codex answer-only | codex-answer | AGENTOS_CODEX_ANSWER | Windows | fail-closed stub | Unit tests. No Codex process is launched. |
| Spend | RunPerfPanel | none | Windows | partial | Missing price is shown as unknown. |
| Updates and macOS | desktop packaging | none | Windows, macOS | pending | macOS unverified. |
| Placement and handoff | placement, handoff, DestinationPicker | local default | Windows | implemented, local | 500-row both directions, power loss, duplicate delivery, stale workers and failed restores passed in process. Cloud VM stays unavailable until a cloud backend is configured. Azure was not deployed. |
| Gemini Live Guide | live-guide, live-media, LivePanel | AGENTOS_GEMINI_LIVE | Windows | implemented, on for this machine | Local and gateway synthetic smokes returned audio and the MANGO transcript. Combined LEMON + camera cue passed with a continuous question. Control dispatch stays off. |
| Gemini Live Control | live-control, runner | AGENTOS_GEMINI_LIVE_CONTROL | Windows | gated | Start Control stays disabled. Partial or interrupted replies cannot trigger input. |
