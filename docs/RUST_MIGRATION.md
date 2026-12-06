# Rust migration (Tauri v2)

AgentOS desktop runs on **Tauri v2**. Electron has been removed. The React/Vite UI loads in the Tauri webview; native host duties (gateway WS, pet, tray, sidecar) live in Rust under `apps/agentos-tauri`.

Detailed history: [`docs/rust-migration-plan.md`](./rust-migration-plan.md). Parity matrix: [`docs/tauri-parity.md`](./tauri-parity.md).

## Workspace layout

| Crate | Role |
|-------|------|
| `crates/agentos-shared` | Policy, events, sidecar RPC |
| `crates/agentos-agent-core` | Permission catalog |
| `crates/agentos-tools` | Geometry, budgets, forms, host UIA (`native_uia`) |
| `crates/agentos-config` | Window state, pet clamp, updater gate |
| `crates/agentos-rfb` | RFB helpers |
| `crates/agentos-inference` | Provider kinds + stream events |
| `crates/agentos-box-host` | axum gateway (`:8788`), SQLite/Postgres memory |
| `crates/agentos-sidecar` | Node Playwright supervisor |
| `apps/agentos-tauri` | Desktop shell (replaces Electron) |

## Launch

```sh
pnpm --filter @agentos/desktop tauri:dev
cargo test --workspace
cargo run -p agentos-box-host   # optional Rust gateway on :8788
```

Signed installer: `pnpm --filter @agentos/desktop dist` with `AGENTOS_CODESIGN_CERT_FILE` set.
