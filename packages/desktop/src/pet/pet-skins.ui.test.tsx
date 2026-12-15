import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PetRig } from "./rig/PetRig.tsx";
import type { PetMood } from "./types.ts";

const MOODS: PetMood[] = [
  "idle",
  "hover",
  "listening",
  "thinking",
  "working",
  "success",
  "attention",
  "error",
  "sleeping",
];

const CLASS_FOR: Partial<Record<PetMood, string>> = {
  thinking: "kitty-thinking-dots",
  working: "kitty-progress",
  success: "kitty-sparkles",
  error: "kitty-sweat",
  sleeping: "kitty-zzz",
  attention: "kitty-attention-badge",
};

describe("pet skins", () => {
  it("renders animation classes for each skin and mood and never uses img", () => {
    for (const skin of ["kitty", "deadletter", "ultron", "glass"] as const) {
      const sourceFile = skin === "glass" ? "deadletter" : skin;
      const source = readFileSync(`src/pet/skins/${sourceFile}.tsx`, "utf8");
      expect(source).not.toMatch(/<img/);
      for (const mood of MOODS) {
        const view = render(
          <PetRig
            mood={mood}
            size="M"
            queuedCount={mood === "attention" ? 2 : 0}
            skin={skin}
            onActivate={() => undefined}
            onPointerDown={() => undefined}
            onPointerMove={() => undefined}
            onPointerUp={() => undefined}
            onPointerLeave={() => undefined}
            onMouseMove={() => undefined}
            onDropFiles={() => undefined}
          />,
        );
        const svg = view.container.querySelector("svg");
        expect(svg?.className.baseVal ?? svg?.getAttribute("class")).toContain(`nimbus-kitty--${mood}`);
        const expected = CLASS_FOR[mood];
        if (expected) expect(view.container.querySelector(`.${expected}`)).toBeTruthy();
        expect(view.container.querySelector("img")).toBeNull();
        view.unmount();
      }
    }
  });
});
