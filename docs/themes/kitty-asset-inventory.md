# Kitty asset inventory

Template for DeadLetter and Ultron packs. Every row below needs a counterpart.

## Animated pet rig (`src/pet/NimbusKitty.tsx`)

ViewBox `0 0 180 180` (size S `-10 -10 200 200`, size L `10 10 160 160`).

| Part class | Role |
| --- | --- |
| `kitty-ground-shadow` | Ground shadow ellipse |
| `kitty-tail` | Tail stroke |
| `kitty-body` | Torso + belly + feet |
| `kitty-ears` / `kitty-ear-left` / `kitty-ear-right` / `kitty-ear-inner` | Ears |
| `kitty-head` | Head ellipse + highlight |
| `kitty-cloud` | Aura cloud |
| `kitty-eyes` / `kitty-eye-left` / `kitty-eye-right` / `kitty-pupil` | Open eyes; closed paths for success and sleep |
| `kitty-face` | Blush, muzzle, nose, mouth |
| `kitty-sweat` | Error only |
| `kitty-paw-left` / `kitty-paw-right` | Paws |
| `kitty-laptop` / `kitty-progress-track` / `kitty-progress` / `kitty-typing-paw` | Working |
| `kitty-thinking-dots` | Thinking |
| `kitty-zzz` | Sleeping |
| `kitty-sparkles` | Success |
| `kitty-attention-badge` | Attention |
| `kitty-queue-badge` | Queue count |

Gradients/filters: `nimbus-fur`, `nimbus-ear`, `nimbus-eye`, `nimbus-shadow`, `nimbus-glow`.

Moods (`KittyMood`): idle, hover, listening, thinking, working, success, attention, error, sleeping.

## Keyframes (`src/pet/pet.css`)

`kitty-breathe`, `kitty-sleep-breathe`, `kitty-tail`, `kitty-ear-twitch`, `kitty-paw-tap`, `kitty-cloud-swirl`, `kitty-dot`, `kitty-progress`, `kitty-type`, `kitty-celebrate`, `kitty-sparkle`, `kitty-wave`, `kitty-badge-pulse`, `kitty-sweat`, `kitty-zzz`, `pet-bubble-in`, `pet-drop-settle`.

Drag squash/stretch uses `.pet-root.is-carried` / `.is-settling` (not a keyframe name).

## Icons and marks

- Pet icon SVG: `src/pet/assets/nimbus-kitty.svg`
- Tray/app icon helper: `src/pet/icon.ts` (`NIMBUS_KITTY_TRAY_SVG`, `createNimbusKittyIcon`)
- Packaged icon: `build/icon.ico`, `build/nimbus-kitty.png`
- Companion marks 32×32 in `src/components/CompanionMark.tsx`: kitty-classic, kitty-wink, kitty-blush, kitty-smile, fox, owl, bunny, bear, panda, bird, cloud, spark-seal. Classes: `kitty-mark-fur`, `kitty-mark-face`, `kitty-mark-eye`, `kitty-mark-blush`.
- `src/components/KittyMark.tsx` face variants.

## Raster art

| File | Use |
| --- | --- |
| `src/assets/welcome-hero.webp` | Welcome |
| `src/assets/auth-backdrop.webp` | Auth |
| `src/assets/agent-desk.jpg` | Agent desk |

## Chat backgrounds (`design/personalization.ts`)

none, soft-dots, fine-grid, diagonal-hatch, paper-grain, constellation, soft-waves, circuit, rain-streaks, leaf-silhouette, horizon-bands, noise-bloom.

## Screenshot script

`scripts/kitty-layout-shots.mjs` → `packages/desktop/.tmp-kitty-shots/`.
