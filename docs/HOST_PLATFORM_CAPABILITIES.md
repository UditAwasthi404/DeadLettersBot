# Host platform capabilities

**Recorded:** 29 December 2026  
**Validated on:** this Windows PC, source review of `packages/desktop/src/host-driver.ts` and `packages/desktop/src/host-session.ts`  
**macOS and Linux:** not independently validated. Do not claim Windows feature parity for those platforms.

This note publishes the host-control gaps required by [CONTROL_AND_DESKTOP_PLAN.md](./CONTROL_AND_DESKTOP_PLAN.md) delivery order 5. VM browser control is a separate path and is not a substitute for This PC.

## Supported configuration

The first supported host-control configuration is Windows. On that path the desktop starts one long-running PowerShell helper. The helper provides pointer and keyboard input, UI Automation, Windows OCR, GDI screen grab, page settle, URL open, pane scroll/read, and hit-testing.

Protected PC opt-in, local Stop, takeover, masking, and explicit Resume still apply on every platform that can start a helper. A missing capability must disable that path and say so. It must not silently fall back to the VM.

## Capability table

| Capability | Windows | macOS | Linux |
| --- | --- | --- | --- |
| Helper process | PowerShell `host-helper.ps1` | `python3` POSIX helper | `python3` POSIX helper |
| Pointer and keyboard | SendInput | CoreGraphics events | `xdotool` when installed |
| Window list, focus, launch | Windows helper | `osascript` / System Events | `wmctrl` / `xdotool` / `gtk-launch` when installed |
| Screen grab | GDI `BitBlt` | Missing. `grab` throws `screen grab needs Windows` | Missing. Same refusal |
| Page settle | Tile compare after grab | Skipped | Skipped |
| UI Automation elements and pattern actions | Implemented | Missing. Perceive returns empty; `uiaAct` falls back | Missing. Same gap |
| OCR | `Windows.Media.Ocr` | POSIX helper has no `ocr` op | POSIX helper has no `ocr` op |
| Open URL in a named browser | Helper `openurl` | Throws `opening URLs needs Windows` | Same refusal |
| Read a focused field | Helper `readfield` | Returns null | Returns null |
| Window under a point | Helper `windowat` | Returns null | Returns null |
| Scroll panes, read pane cells, elements at a point | Helper `panes` / `scrollpane` / `readpane` / `elementsat` | Empty results | Empty results |
| Long-document `read_document` | Uses pane reading, overlap, continuation, and coverage | Cannot read panes, so coverage stays incomplete | Same gap |
| Multi-monitor drag destination check | `elementsAt` on both displays when the helper provides it | Coordinate drag only; destination identity is weaker | Same gap |
| Host observation marks and password masking | Windows capture path | Host session skips Windows-only capture and mark collection | Same gap |
| Independent validation | Fixture tests and desktop journeys on this PC | Not run | Not run |

## What still works off Windows

The POSIX helper can move, click, drag, scroll, type, press keys, list windows, report the front title, focus, and launch. Linux needs `xdotool` for input and `wmctrl` for window focus. macOS uses CoreGraphics plus System Events.

Those paths have not been exercised as a release configuration. A macOS or Linux install should treat This PC as unavailable for verified reading, OCR, screenshots, pane coverage, and URL open until that platform is validated on its own.

## VM browser control

Account VM Computer actions run in the Linux Chromium VM, not on the user's desktop. Unique-target refusal, overlapping document scans, held dialogs, download/upload file checks, and effect stages apply to that VM path. They do not close the host-platform gaps above.

## Scorecard limits

Windows mini-suite mock and replay reports describe the local fixture harness. They set `measuresDesktopReliability: false`. Live mode stays behind `AGENTOS_LIVE_WINDOWS_EVAL=1` and fails closed. Live invoice and LinkedIn trials on this PC were not run in this pass.
