import { expect, test } from "bun:test";
import { liveAction } from "./live-action";
import { parseHostRequest } from "./host-computer";

test("Live maps normalized mouse coordinates once and emits only host input", () => {
  expect(liveAction({ action: "click", x: 0, y: 1000 }, 1280, 720)).toEqual({
    action: "click",
    x: 0,
    y: 719,
  });
  for (const raw of [
    { action: "move", x: 1000, y: 0 },
    { action: "click", x: 500, y: 550 },
    { action: "double_click", x: 10, y: 10 },
    { action: "right_click", x: 1, y: 2 },
    { action: "scroll", direction: "down" },
    { action: "type", text: "hello" },
    { action: "key", key: "ctrl+a" },
    { action: "key", key: "home" },
  ]) {
    expect(parseHostRequest(liveAction(raw, 640, 360)).ok).toBe(true);
  }
});
test("no model-supplied policy, unsafe keys, shells, batches, malformed points or text submission", () => {
  for (const args of [
    null,
    { action: "run", command: "dir" },
    { action: "batch", actions: [] },
    { action: "type", text: "hi", submit: true },
    { action: "key", key: "win+r" },
    { action: "key", key: "enter" },
    { action: "type", text: "hi\r\n" },
    { action: "click", autoAllow: true, x: 1, y: 1 },
    { action: "click", x: -1, y: 1000 },
    { action: "click", x: 0, y: 1001 },
    { action: "click", x: 1.5, y: 500 },
    { action: "type", text: "a".repeat(501) },
  ])
    expect(liveAction(args, 640, 360)).toBeNull();
});
