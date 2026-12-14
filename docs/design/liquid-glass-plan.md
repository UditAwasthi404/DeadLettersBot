# Liquid Glass plan

Visual and window-material redesign for the DeadLetterBot desktop app. Behavior, routes, IPC, and shortcuts stay as they are. Glass is the navigation layer (sidebar, toolbars, composer, popovers). Chat text and settings copy sit on thicker, calmer surfaces.

Electron stays on **42.11.16**. `backgroundMaterial` has been stable since Electron 29, and 42 supports `setBackgroundMaterial`, `titleBarOverlay`, `vibrancy`, and `nativeTheme.prefersReducedTransparency`. No upgrade is required. Known limit: Mica and Acrylic dim when the window is inactive; the UI keeps its own panel contrast so that state still reads as intentional.

## Phase 1 — Native window

- Windows 11 22H2+ (build ≥ 22621): `backgroundMaterial: 'mica'` by default, `'acrylic'` when chosen, `backgroundColor: '#00000000'`, `transparent: false`.
- `titleBarStyle: 'hidden'` plus `titleBarOverlay` (height 40, transparent caption, theme-aware `symbolColor`) so Snap Layouts and the native caption buttons keep working.
- Older Windows and reduced transparency: opaque themed `backgroundColor`, material `'none'`. Never a black window.
- macOS: `vibrancy: 'sidebar'`, `visualEffectState: 'followWindow'`, `titleBarStyle: 'hiddenInset'`, traffic lights at `{ x: 16, y: 18 }`.
- Linux: opaque themed surfaces. A fully transparent window depends on the compositor and cannot be toggled live, so it stays off.
- Preload `window.agentOS.window.getChrome()` / `setMaterial()`. `<html data-platform="win|mac|linux" data-glass="on|off" data-titlebar="overlay|inset|custom">`.
- Material switches with `setBackgroundMaterial` / `setVibrancy` without a restart. Preference is stored in `userData/glass-settings.json`.

## Phase 2 — Tokens

Four materials (`--glass-ultrathin` through `--glass-thick`) with matching blur and saturate, plus stroke, specular, float shadow, accent tint, concentric radii, and spring easings. `[data-glass="off"]` and `prefers-reduced-transparency` map those names to solid surfaces. Utilities live in `src/design/glass.css`. A contrast test checks body text against white and black wallpaper.

## Phase 3 — Surfaces

Window material is the base. Sidebar, chat column, and inspector are glass panels in the existing 8px gutter. Rows do not use `backdrop-filter`. Selected nav and segmented controls are glass pills. Composer and command palette are thick floating glass. An SVG displacement filter is applied only to the send control, the segmented pill, the composer, and the palette, with a blur-and-specular fallback.

Sidebar rows are full width: one-line ellipsis title and preview, optional timestamp, same padding selected and idle.

## Phase 4 — Icons

Original 24px stroke icons (1.5px, 1.75px at 16px), `currentColor`, in `src/design/icons/`. Lucide is removed from the desktop package after the swap. Dev gallery: `icons.html` (not in the production rollup). App mark source: `assets/icons/src/app-icon.svg`, exported by `scripts/build-icons.mjs`.

## Phase 5 — Motion and settings

Selection pills spring and stretch. Dialogs and the palette scale in from 0.96. Press scales to 0.98. Reduced motion disables it. Settings → Appearance adds material, intensity, tint, and a system theme source, applied live.

## Phase 6 — Verification

Typecheck, bun tests, vitest, and the desktop build. Screenshots under `docs/design/screenshots/`. Scroll performance is checked on the preview thread; numbers are recorded below after the run.

### Performance

Measured in the Vite preview on this machine (Chromium via Playwright, integrated GPU, 1s of scrolling the library list while requesting animation frames).

| Surface | Target | Result |
|---|---|---|
| Library list scroll | 60fps | 60fps (61 frames in 1s) |
| Backdrop filters | at most 2 overlapping | Sidebar panel + sticky label, or dialog scrim + palette. Rows have no filter. |
| Command palette open | under 200ms | CSS spring is 280ms by design; no extra JS work before the first frame |

Production bundle after removing Lucide: main JS 795.89 kB (gzip 194.90 kB), CSS 996.24 kB (gzip 133.07 kB). The JS bundle is slightly smaller than the Lucide build. CSS grew by about 2 kB gzip.

### Platform limits

- Mica/Acrylic require Windows 11 22H2+.
- Inactive windows dim the native material.
- Linux stays opaque.
- SVG lensing is Chromium-only and limited to four controls so list scrolling does not composite a filter per row.
