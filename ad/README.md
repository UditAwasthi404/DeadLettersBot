# Nimbus Kitty — a little help, right there

A 60-second, 60 fps product film made in Remotion. The film uses the real Nimbus Kitty pet SVG, a captured Nimbus Kitty desktop screen, and interaction labels checked against the current code. The typed draft and checklist are clearly illustrative; the safety gate shows the current Approve / Deny / Take over actions. No live website or real submission is used.

## Render

Requirements: Node.js 20+, pnpm 12.9.1 (pinned in `package.json`), Python 3 with NumPy, and enough disk space for the 4K H.264 and ProRes 4444 files. Chromium is installed by Remotion during the first render if needed.

```powershell
cd ad
pnpm install
python -m pip install numpy
pnpm storyboard       # render and inspect this before a full export
pnpm audio            # create the original procedural 48 kHz soundtrack
pnpm render:4k
pnpm render:1080
pnpm render:vertical
pnpm render:social
pnpm render:master
```

`pnpm render:all` runs the storyboard, audio generator, then all five exports. Rendered video files are placed in `out/` and are intentionally ignored by Git because the 4K ProRes master is large. The storyboard contact sheet is kept at `out/storyboard.png`.

## Edit the film

- Edit shot copy in `src/scenes/` (one file per scene) and the 15-second cut in `src/scenes/SocialCut.tsx`.
- Adjust palette, chapter lengths and frame rate in `src/theme.ts`.
- Add or change registered sizes in `src/Root.tsx`.
- Edit the original synth score / cues in `scripts/generate-audio.py`.
- Replace the captured UI only with a fresh screenshot from the project itself at `public/ui/desktop-chat-1440.png`.

The timeline uses Remotion spring transitions and `@remotion/three` for the orbiting screens in the finale. The 3D components use frame-driven transforms so render frames stay deterministic.

## Versions and licensing

Remotion packages are pinned at 4.0.548; React is 19.0.3; Three.js is 0.187.0. Review current [Remotion license terms](https://www.remotion.dev/docs/license/pricing) before using the renderer in a commercial setting. See [CREDITS.md](CREDITS.md) for credits and source asset notes.
