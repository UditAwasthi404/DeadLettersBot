# Nimbus Kitty

Nimbus Kitty is an original, lavender cloud-kitten companion for the DeadLettersBot desktop app. It lives in a small transparent Electron window, accepts quick prompts, and mirrors task progress and approval requests from the same gateway event stream used by the main chat.

![Nimbus Kitty states, input, and approval bubble](assets/nimbus-kitty-states.png)

The gallery shows the idle, hover, listening, thinking, working, success, needs-attention, error, and sleeping states, along with the quick-input and approval bubbles. The layered SVG artwork is authored for this project; its parts animate independently, and reduced-motion preferences simplify the transitions.

## Using the pet

- Click Nimbus Kitty or use the configured global shortcut to open quick input. Enter submits a prompt through the desktop chat path, Shift+Enter adds a line, and Escape closes the bubble.
- Attach a dropped file with the paperclip control. Recent prompts appear as quick chips.
- Task steps update the pet live. Completion, failure, confirmation, and takeover notices appear as bubbles with the available task actions.
- Drag the pet to move it; it snaps to screen edges and remembers its position per display. The tray menu can show or hide the pet, toggle Do Not Disturb, open settings, or quit.
- Configure visibility, size, shortcut, sound, DND schedule, event filters, and launch-on-login in **Settings → Nimbus Kitty**.

The desktop implementation is under `packages/desktop/src/pet/`. `PetWindow` owns the overlay, placement, shortcut, tray, and OS notifications; typed `pet:*` IPC and the shared gateway event stream keep the pet and main window synchronized.
