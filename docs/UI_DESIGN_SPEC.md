# UI and Widget Design Specification

**Product:** DeadLettersBot desktop shell  
**Status:** Target visual system. The layout structure stays. The skins do not.  
**Grounded in:** `packages/desktop/src` on `main` at `2ed1f5bb`  
**Companions:** [PRD.md](./PRD.md), [ONBOARDING_SPEC.md](./ONBOARDING_SPEC.md)

---

## 1. Intent

The workspace keeps its current regions:

- Left: library and bot roster (`sp-left`, `DuoSidebar`)
- Center: thread and composer
- Right: agent panel with Activity and Library tabs (`sp-right`, `InspectorRunCard`)
- Overlay: floating companion (`packages/desktop/src/pet`)

What changes is the surface language. One theme replaces the competing skins. Widgets become quiet cards. Simple mode hides instrumentation.

The look is a soft dark translucent charcoal, in the spirit of Raycast’s window chrome, with Claude/Amie-like cards: no harsh boxes, faint dividers, circular icon buttons, calm spacing.

---

## 2. What the tree renders today

These facts bound the migration. They are not the target.

| Fact | Evidence |
| --- | --- |
| Default tokens are Material-style dark surfaces with an indigo accent | `packages/desktop/src/design/tokens.css`: `--bg-base: #101114`, `--accent: #9aa8ff`, radii `--r-md: 8px`, `--r-lg: 12px`, `--r-xl: 16px` |
| Fonts already bundled | Figtree Variable and JetBrains Mono Variable, imported by `tokens.css` |
| Type is scaled by `--font-scale: 1.3` | `tokens.css` |
| 14 palettes | `PALETTES` in `design/personalization.ts`, default `monochrome` |
| 12 palettes marked legacy | `LEGACY_PALETTE_IDS` in `design/personalization.test.ts` |
| 17 chat backgrounds | `CHAT_BACKGROUNDS` |
| 25 companion marks | `COMPANION_MARKS` |
| 4 brand themes | `BRAND_THEMES` in `design/brand-themes.ts`: `deadletter`, `kitty`, `ultron`, `glass` |
| 3 pet skin modules | `pet/skins/deadletter.tsx`, `kitty.tsx`, `ultron.tsx` |
| Competing stylesheets | `grok.css` (1,572 lines), `design/google.css` (2,289), `design/spotify.css` (1,492), `design/product.css` (1,729), `style.css` (4,564), `duo.css`, `design/ultron.css`, `design/liquid-glass.css`, `design/glass.css`, `design/themes.css`, `design/monochrome-tokens.css`, `design/legacy-tokens.css`, `pet/pet-skins.css` |
| Composer width token | `--composer-max: 768px` |
| Circular agent-panel controls already exist | `.sp-agent-circle` in `renderer.tsx` (search, pin, hide) |
| Approval card | `components/ApprovalCard.tsx` — Enter allows, Esc denies |
| Run card | `components/InspectorRunCard.tsx` — stop, pause, save routine |
| Host card | `components/HostControlCard.tsx` |
| Status chip | `components/LivePill.tsx` |
| Timing drawer | `components/RunPerfPanel.tsx`, hidden unless the perf flag is on |
| Onboarding chrome | `components/Onboarding.tsx` + `design/onboarding.css` |

The new tokens below are the contract. Implementation maps them onto `:root` and deletes the skins in §8.

---

## 3. Color, surface, blur, radius, elevation

All values are CSS custom properties. Component CSS SHALL use these names and SHALL NOT introduce new raw hex colors.

```css
:root[data-theme="dark"],
:root:not([data-theme="light"]) {
  /* Canvas — translucent charcoal, not pure black */
  --dlb-bg: #111111;
  --dlb-bg-raised: #141414;
  --dlb-surface: rgba(22, 22, 22, 0.78);
  --dlb-surface-solid: #161616;
  --dlb-surface-hover: rgba(255, 255, 255, 0.06);
  --dlb-surface-selected: rgba(255, 255, 255, 0.09);
  --dlb-surface-press: rgba(255, 255, 255, 0.12);

  /* Ink */
  --dlb-text: #f2f2f2;
  --dlb-text-secondary: #a3a3a3;
  --dlb-text-muted: #7a7a7a;
  --dlb-text-faint: #5c5c5c;

  /* Hairline and focus */
  --dlb-hairline: rgba(255, 255, 255, 0.08);
  --dlb-hairline-strong: rgba(255, 255, 255, 0.14);
  --dlb-focus: rgba(255, 255, 255, 0.42);

  /* One accent. Used for the send control and the live dot only. */
  --dlb-accent: #e8e8e8;
  --dlb-accent-ink: #111111;
  --dlb-live: #7dcea0;
  --dlb-warn: #e0b15a;
  --dlb-danger: #e07a72;

  /* Blur — window material shows through panels */
  --dlb-blur: 28px;
  --dlb-blur-strong: 40px;
  --dlb-saturate: 1.15;

  /* Radius — large, consistent */
  --dlb-radius-sm: 10px;
  --dlb-radius-md: 14px;
  --dlb-radius-lg: 16px;
  --dlb-radius-xl: 18px;
  --dlb-radius-pill: 999px;

  /* Elevation — deep and soft. Borders stay hairlines. */
  --dlb-shadow-card: 0 8px 28px rgba(0, 0, 0, 0.28);
  --dlb-shadow-float: 0 18px 48px rgba(0, 0, 0, 0.42);
  --dlb-shadow-composer: 0 12px 40px rgba(0, 0, 0, 0.36);

  /* Spacing — 4 px base, generous gaps */
  --dlb-space-1: 4px;
  --dlb-space-2: 8px;
  --dlb-space-3: 12px;
  --dlb-space-4: 16px;
  --dlb-space-5: 24px;
  --dlb-space-6: 32px;
  --dlb-space-7: 48px;

  /* Layout, unchanged in role */
  --dlb-composer-max: 768px;
  --dlb-sidebar: 280px;
  --dlb-inspector: 320px;
}

:root[data-theme="light"] {
  --dlb-bg: #f4f4f2;
  --dlb-bg-raised: #fafaf8;
  --dlb-surface: rgba(255, 255, 255, 0.78);
  --dlb-surface-solid: #ffffff;
  --dlb-surface-hover: rgba(17, 17, 17, 0.05);
  --dlb-surface-selected: rgba(17, 17, 17, 0.08);
  --dlb-surface-press: rgba(17, 17, 17, 0.12);
  --dlb-text: #161616;
  --dlb-text-secondary: #5c5c5c;
  --dlb-text-muted: #7a7a7a;
  --dlb-text-faint: #9a9a9a;
  --dlb-hairline: rgba(17, 17, 17, 0.08);
  --dlb-hairline-strong: rgba(17, 17, 17, 0.14);
  --dlb-focus: rgba(17, 17, 17, 0.36);
  --dlb-accent: #161616;
  --dlb-accent-ink: #f4f4f2;
  --dlb-shadow-card: 0 8px 28px rgba(17, 17, 17, 0.08);
  --dlb-shadow-float: 0 18px 48px rgba(17, 17, 17, 0.12);
  --dlb-shadow-composer: 0 12px 40px rgba(17, 17, 17, 0.10);
}
```

Rules:

- Panels use `--dlb-surface` plus `backdrop-filter: blur(var(--dlb-blur)) saturate(var(--dlb-saturate))`. If the OS cannot blur, use `--dlb-surface-solid`.
- A card is separated by `--dlb-hairline` and `--dlb-shadow-card`. It does not use a 1 px solid gray border in a second color.
- Hover is `--dlb-surface-hover`. Selected is `--dlb-surface-selected`. Neither uses the old indigo wash.
- The live state is a 6 px dot in `--dlb-live`, not a glowing badge.
- Light mode exists for users who choose it. The primary theme is dark. Ultron’s forced dark-only brand theme goes away with the brand-theme picker.

Legacy aliases in `tokens.css` (`--bg-app`, `--hairline`, `--accent`, and the rest) SHALL be pointed at the `--dlb-*` tokens during migration so untouched selectors keep rendering, then the aliases can be deleted with the skins.

---

## 4. Typography

Keep the bundled families. Do not add a new webfont for this redesign.

```css
:root {
  --dlb-font: "Figtree Variable", Figtree, "Segoe UI", sans-serif;
  --dlb-font-mono: "JetBrains Mono Variable", "JetBrains Mono", ui-monospace, monospace;

  --dlb-type-caption: 12px;
  --dlb-type-label: 13px;
  --dlb-type-body: 15px;
  --dlb-type-title: 17px;
  --dlb-type-display: 22px;

  --dlb-leading-body: 1.5;
  --dlb-leading-tight: 1.3;
  --dlb-weight-regular: 450;
  --dlb-weight-medium: 560;
  --dlb-weight-semibold: 640;
}
```

- Body copy is `--dlb-type-body` / `--dlb-leading-body` / `--dlb-text`.
- Labels, timestamps, and setting hints are `--dlb-type-label` / `--dlb-text-muted`.
- The thread title is `--dlb-type-title` / `--dlb-weight-semibold`.
- Code and trace ids use `--dlb-font-mono` at 12.5 px.
- Do not apply the current `--font-scale: 1.3` on top of this scale. User size preference, if kept, multiplies `--dlb-type-*` once, through the existing `SizeSettings` control, and the default multiplier is `1`.
- Sentence case. No all-caps section headers except the small muted kicker already used as `.sp-agent-label`, which becomes `--dlb-type-caption` and `--dlb-text-faint`.

---

## 5. Widget specifications

Shared widget rules:

- No outer box stroke stronger than `--dlb-hairline`.
- Internal separation is a faint divider (`1px` `--dlb-hairline`), not a nested card.
- Icon buttons are circles, 32 px, transparent, hover `--dlb-surface-hover`.
- Primary actions are pills, height 32 px, fill `--dlb-accent`, text `--dlb-accent-ink`.
- Destructive actions use `--dlb-danger` text, not a red filled button, except the emergency stop on the companion pill.
- Focus is a 2 px ring in `--dlb-focus`, offset by 2 px. Keyboard order follows visual order.
- Motion is 120–160 ms ease-out on opacity and transform. No bounce.

### 5.1 Composer

The composer floats above the thread, centered, max width `--dlb-composer-max`.

- Surface `--dlb-surface`, radius `--dlb-radius-xl`, shadow `--dlb-shadow-composer`, hairline `--dlb-hairline`.
- No heavy toolbar. Attach, voice, and send are circular controls on the trailing edge. Send is the only filled circle.
- Placeholder `--dlb-text-faint`: “Ask DeadLettersBot”.
- Multiline growth up to 8 lines, then internal scroll. Existing draft persistence in `renderer.tsx` stays.
- While a run is active, the composer stays usable for a follow-up, and a quiet status line above it shows the current narration sentence plus Pause.
- `Esc` while a run is active stops the run. `Esc` while the composer is idle clears nothing destructive; it only blurs.

### 5.2 Activity timeline

The right panel Activity tab is a vertical timeline, not a stack of bordered tool cards.

- Each step is one row: 6 px status dot, one plain-English sentence, muted duration.
- A divider between rows is optional; spacing `--dlb-space-3` is enough.
- Tool names (`HostComputer`, `BrowserClick`) appear only when Pro is on. Simple mode shows “Opened Edge”, “Clicked Sign in”, “Waiting for the page”.
- Failed steps use `--dlb-danger` on the dot and keep the sentence. They do not expand a red panel.
- `InspectorRunCard` becomes the timeline header: title, elapsed time, Pause, Stop. “Save as routine” stays, and “Save as Skill” joins it after a successful run (Pillar 5).

### 5.3 Live stage

When the agent is driving the PC or the VM screen, the stage is the screen preview already used by the agent panel / VNC bridge.

- The preview sits in a radius `--dlb-radius-lg` clip with a hairline. No browser chrome is drawn around it.
- A caption under the preview is the same narration sentence as the timeline’s current row.
- Take Over is a text button on the caption row, not a modal.
- The ghost cursor the host session already draws stays. It uses `--dlb-accent` at 80% opacity.

### 5.4 Floating companion pill

The pet window becomes a pill, not a mascot stage. One mark is allowed: a small letterform or a single dot. Kitty, Ultron, and the 25-mark catalog are not shown.

Layout, left to right:

1. Live dot
2. One line of narration, truncated
3. Pause / Resume
4. Take Over
5. Stop

- Height 44 px, radius `--dlb-radius-pill`, surface `--dlb-surface`, shadow `--dlb-shadow-float`, blur on.
- Push-to-talk is a hold on the pill or the existing mic control. While held, the narration line shows the interim transcript (`voiceInterim` already exists in the renderer).
- The pill is always on top while a host run is active, including when the main window is minimized.
- `Esc` works while the pill is focused.

Point-and-chat (`pet/PointAndChatOverlay.ts`) may remain as a Pro affordance. It is not part of Simple mode.

### 5.5 Inline approval card

`ApprovalCard` stays inline in the thread. Restyle only.

- Radius `--dlb-radius-lg`, hairline, no shield-red header bar.
- Title: “Approval required”. Body: one sentence in user language, then the exact action in mono if Pro is on.
- Deny and Allow are quiet buttons. Allow is the filled pill.
- Enter allows and Esc denies, which the component already implements. Keep that contract.
- L3 secret pauses use the same card with the title “Your turn” and a single action, “I’ve finished”, which resumes after the tree is re-read.

### 5.6 Settings drawer — Simple and Pro

Settings open as a right-side drawer, radius `--dlb-radius-xl` on the inner edge, width 360 px.

**Simple (default)** shows exactly four groups:

| Group | Controls |
| --- | --- |
| Model | Provider, model, API key or “Using local Ollama” |
| PC control | Sandbox vs Protected PC, safety tier, link to the `Esc` hint |
| Appearance | Dark or light, companion on or off |
| Updates | Current version, check, restart banner (`UpdateBanner.tsx`) |

**Pro** is one switch at the bottom of the drawer, label “Pro”. When on, the drawer adds:

- Decision Router: last selected provider, skipped providers, and the reason codes from `InferenceRouteDecision`
- Latency waterfall: `capture_ms`, `uia_ms`, `ttft_ms`, `exec_ms` for the last host step, plus the existing turn clock from `RunPerfPanel`
- Grounding inspector: which tier resolved the last step, the mark list, and whether CDP attached
- Auto Review: default permission level and the rule list already edited in the security workspace

Pro also unhides tool names in the timeline. Turning Pro off hides those sections immediately. The switch is stored in `localStorage` under `dlb:pro`.

Palette pickers, wallpaper pickers, brand-theme cards, and companion-mark grids are removed from this drawer.

### 5.7 Onboarding surfaces

The tour uses the same tokens. Each step is one centered card, max width 480 px, radius `--dlb-radius-xl`. Details are in [ONBOARDING_SPEC.md](./ONBOARDING_SPEC.md). The current `Step N of 3` kicker can stay; the three steps themselves change.

---

## 6. Layout measurements

| Region | Rule |
| --- | --- |
| Left sidebar | Default 280 px, collapsible to the existing icon rail. Background `--dlb-surface`. |
| Thread | Centered column, max 768 px, matching the composer. User messages are a soft pill (`--dlb-surface-selected`, radius `--dlb-radius-lg`). Assistant text is unboxed. |
| Right panel | Default 320 px, hideable. Activity / Library tabs are text tabs with a 2 px selected underline in `--dlb-text`, not a filled segment. |
| Title bar | Transparent over the canvas. Window controls stay native. |
| Gaps | 12 px between panes. 24 px thread padding. |

Narrow windows keep the existing behavior: the sidebar becomes a labeled icon rail, and the right panel overlays rather than crushing the thread.

---

## 7. Accessibility

- Contrast: body text on `--dlb-surface-solid` SHALL meet WCAG AA. Muted labels are for secondary text only, never for the only copy of an error.
- Every circular control has an `aria-label`. The companion pill is a `role="status"` region plus buttons.
- Approval cards remain keyboard operable (Enter / Esc), as `ApprovalCard` already is.
- Reduced motion: disable pill and drawer transitions when `prefers-reduced-motion: reduce`.
- The `Esc` stop SHALL work when focus is in the composer, the thread, or the pill.

---

## 8. CSS deprecation and migration

### 8.1 Retire as selectable skins

These stylesheets encode a competing look. After the token swap they SHALL be deleted or reduced to layout-only rules with no palette of their own:

| File | Why it is a skin |
| --- | --- |
| `packages/desktop/src/grok.css` | Grok-style near-black rail and shell |
| `packages/desktop/src/design/google.css` | Material 3 / Gemini polish layer |
| `packages/desktop/src/design/spotify.css` | Spotify-dark panels |
| `packages/desktop/src/design/ultron.css` | Ultron special-edition chrome |
| `packages/desktop/src/design/liquid-glass.css` | Liquid Glass chrome |
| `packages/desktop/src/design/glass.css` | Glass window material overrides |
| `packages/desktop/src/design/themes.css` | Theme-specific overrides |
| `packages/desktop/src/design/monochrome-tokens.css` | Alternate token set added in the speed-upgrade commit |
| `packages/desktop/src/design/legacy-tokens.css` | Legacy token aliases |
| `packages/desktop/src/duo.css` | Duo shell skin |
| `packages/desktop/src/pet/pet-skins.css` | Per-mascot pet chrome |

`style.css`, `shell.css`, `sidebar.css`, `design/product.css`, and `components.css` stay as layout and component structure. Their color, radius, and shadow declarations move to the `--dlb-*` tokens. Feature stylesheets (`message-thread.css`, `live-steps.css`, `onboarding.css`, `run-perf.css`, `composer-*.css`, `artifact-panel.css`, `inspector-run.css`, `size-settings.css`, `personalization.css`, `window-chrome.css`) follow the same rule.

### 8.2 Retire pickers

- `PALETTES` collapses to the single dark/light theme. Stored `agentos:palette` values, including the 12 `LEGACY_PALETTE_IDS` and `ultron`, migrate to the new theme on first launch.
- `CHAT_BACKGROUNDS` collapses to none. Wallpapers are not part of the new system.
- `BRAND_THEMES` (`deadletter`, `kitty`, `ultron`, `glass`) and `brandThemeLook` are removed from settings. `data-brand-theme` can remain for one release as a no-op, then be deleted.
- `COMPANION_MARKS` collapses to one mark. Pet skins `deadletter`, `kitty`, and `ultron` are replaced by the pill.
- `PersonalizationPickers.tsx` is removed from Simple and Pro settings.

### 8.3 Migration order

1. Add the `--dlb-*` tokens and point legacy aliases at them. The app still looks close to today, but one token file owns color.
2. Restyle composer, timeline, approval card, settings drawer, and companion pill.
3. Remove palette, wallpaper, brand, and mark pickers. Migrate stored preferences.
4. Delete the skin stylesheets in §8.1. Run `pnpm --filter @agentos/desktop test` and the stylelint script in that package.
5. Update fixture screenshots under `docs/design/screenshots/fixtures/` only after the new theme is the default, so the README tour matches the product.

### 8.4 Done when

- A fresh profile renders the dark translucent theme with no palette grid.
- Computed styles on the composer, a timeline row, and the settings drawer use `--dlb-radius-lg` or larger and `--dlb-hairline`.
- `grok.css`, `google.css`, and `spotify.css` are not imported.
- Simple settings show four groups. Pro reveals the four instrument sections in §5.6.
- The three-pane layout and the companion window still open.
