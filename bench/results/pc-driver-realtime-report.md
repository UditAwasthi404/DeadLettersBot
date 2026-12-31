# On-PC realtime report

Generated 2026-12-31. Overall: **pending**.

This report does not claim release-gate passage or OpenAI Skydive parity. Live Windows task times, accuracy, reaction trials, and Stop suppression were not measured. This machine is a physical HP laptop. Isolation refused every live desktop input path before any application was launched or observed. Azure was not deployed.

## Build identity

| Item | Value |
|---|---|
| Git HEAD | `0c2e4f5b5553ef9e6a1090532e94dcaa2823cb09` |
| Working tree | dirty; uncommitted source preserved |
| Baseline snapshot | `bench/results/pc-driver-realtime-baseline-20261231.json` |
| Host | `DESKTOP-QD2AHDC`, HP Victus, Windows 11 |
| Gateway | rebuilt `deadlettersbot-box-host-1`, health `{"ok":true}` |
| Live flag | host, user env, `.env` and container all `1`; Gemini key present |
| Guest adapter | `windows-guest-adapter/4` |
| Optimization flags | unset |

Windows Sandbox, VirtualBox, VMware and QEMU remain absent. No disposable Windows guest was attached.

## Measured results

| Check | Result |
|---|---|
| Seven focused Live suites | 24 pass after the combined-source unit test was added |
| Local synthetic Guide smoke | pass, audio + MANGO, 12557 ms |
| Gateway synthetic Guide smoke | pass, unauth 401, audio + MANGO, 10331 ms |
| Combined LEMON + camera cue, continuous question | pass, 15357 ms, synthetic sources only |
| Placement API | HTTP 200; Cloud VM unavailable on this local deployment |
| Detached cloud job | completed after detach, `clientAttached: false`, 3837 ms, local process only |
| 500-row handoff both directions | pass in process, about 3.4 s |
| Power loss, duplicate delivery, stale worker, failed restore, cancel | pass in process |
| Live Windows isolation, missing attestation | `Isolation attestation refused: missing` |
| Live Windows isolation, matching attestation | `Isolation refused: this host is not a recognized virtual machine` |
| Desktop UI | 178 pass |
| Typecheck shared, box-host, inference, desktop, tools | exit 0 |
| Azure Bicep | template written; `az` CLI missing, so the template was not compiled |
| Cloud Compose override | `docker compose ... config --quiet` succeeded |

These Live times are single synthetic sessions. They are not desktop latency measurements.

## Before and after

| Build | What changed | Measured |
|---|---|---|
| Original image after Docker restart | Container lacked `/v1/live/guide` | Authenticated Live could not run on the gateway |
| Rebuilt current source | Live, placement, handoff and cloud-job routes loaded | Gateway Guide smoke passed |
| Routing | Strict grok-4.7 pin remains exclusive in `role-router` tests | Live On-PC turns not run |
| Optimized On-PC flags | Still off | No before/after desktop task times |

The original Windows matrix was not run, so there is no before-and-after task time, first-action time, or accuracy score.

## Remaining gates

| Gate | Status |
|---|---|
| 27/30 first attempts and 24/30 across three resets | pending, no guest |
| 98/100 exact reads | pending, guest reading collector still refuses this host |
| Stop suppression p95 ≤ 100 ms | pending |
| 2× paired task completion | pending |
| Live Control on a real desktop | pending; Start Control stays disabled |
| Physical camera, screen and mic together | pending |
| Actual Azure deploy, restore and cost | not run; templates and runbook only |
| Skydive parity | unverified |

## Rollback

Leave optimization, Live Control and cloud flags unset. Recreate `deadlettersbot-box-host-1` from the previous image to drop this source. Do not recreate the `agentos` network. Local-only Compose remains the default without `docker-compose.cloud.yml`.

## Next measurement

Inside an attested disposable Windows guest:

```powershell
$env:AGENTOS_LIVE_WINDOWS_EVAL = '1'
bun bench/pc-driver-report.ts --live --attestation "$env:VM_ATTESTATION" --adapter "$env:VM_ADAPTER" --build "$env:BUILD_ID" --out "eval-runs/$env:BUILD_ID/acceptance"
```
