# Desktop stack

Kitty uses **Electron + TypeScript/React** for the desktop app.

Rust/Tauri migration work was removed. Browser automation stays Node + Playwright inside the existing TypeScript tools path. Launch:

```sh
pnpm --filter @agentos/desktop dev
pnpm --filter @agentos/desktop electron
```
