# Tauri parity

Electron has been removed. The supported desktop host is Tauri v2 under `apps/agentos-tauri`.

| Gate | Status |
|------|--------|
| Full `window.agentOS` bridge | `packages/desktop/src/tauri-agentos.ts` + Rust commands |
| Playwright sidecar | `apps/agentos-tauri/sidecar/playwright.mjs` (Node + Playwright) |
| Gateway WS/auth | `apps/agentos-tauri/src-tauri/src/gateway.rs` |
| Tray / notify / shortcut / autostart | `shell_host.rs` (tray + notify + Run-key autostart) |
| Pet transparency / drag / IPC | `pet_host.rs` + transparent `pet` window |
| Windows COM UIA | `agentos-tools` feature `native_uia` |
| axum box-host + inference stream + memory | `crates/agentos-box-host` (`agentos-box-host` binary on `:8788`) |
| Signed installer | `apps/agentos-tauri/scripts/sign-and-bundle.mjs` + `AGENTOS_CODESIGN_CERT_FILE` |
| Remove Electron | Done |

## Launch

```bash
pnpm --filter @agentos/desktop tauri:dev
# or
cargo tauri dev --manifest-path apps/agentos-tauri/src-tauri/Cargo.toml
```

Optional Rust gateway (alongside Bun production host):

```bash
DATABASE_URL=postgres://... cargo run -p agentos-box-host
```

Unsigned auto-update stays off until a signing key and updater endpoints are configured (`updater_enabled() == false`).
