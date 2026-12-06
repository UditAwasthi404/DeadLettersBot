# Tauri parity (Phases 1–6)

Electron remains the supported desktop until a signed Tauri release exists. Unsigned auto-update stays off (`updater_enabled() == false`).

| Gate | Status |
|------|--------|
| Sidecar hello/health, no replay of mutating actions | Rust tests in `agentos-sidecar` |
| Window hide/minimize/maximize + OAuth URL allowlist | Tauri commands + `agentos-config` tests |
| Settings migration refuses secrets | `migrate_settings` |
| Nimbus Kitty second window + position clamp + seq gate | `tauri.conf.json` window `pet`, `agentos-config::pet` |
| Host UIA | Synthetic snapshot only; `native_uia` feature off. VM browser path unchanged |
| Server step/token/time caps | `agentos-box-host` budget clamps |
| Remove Electron | Not done. Requires a signed installer and a rollback build |

## Still on TypeScript

Gateway HTTP/WebSocket, Playwright computer-use, inference streaming, Postgres memory, and the Electron preload stay in the Node/TS packages. The Rust workspace is the new host and the pure policy layer.
