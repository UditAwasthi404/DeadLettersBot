import { readFileSync } from "node:fs";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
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

function renderedPose(mood: PetMood, skin: "deadletter" | "ultron", dragging = false): string {
  if (dragging) return "drag";
  if (mood === "sleeping") return "sleep";
  if (mood === "success") return "done";
  if (mood === "attention") return skin === "deadletter" ? "drag" : "idle";
  if (mood === "thinking" || mood === "working" || mood === "error") return mood;
  return "idle";
}

function poseHref(container: HTMLElement): string {
  const pose = container.querySelector(".pet-r-image");
  return pose?.getAttribute("href") || pose?.getAttribute("xlink:href") || "";
}

describe("pet skins", () => {
  it("renders animation classes for each skin and mood and never uses img", () => {
    const rendered = readFileSync("src/pet/skins/RenderedSkin.tsx", "utf8");
    expect(rendered).not.toMatch(/<img(?![a-zA-Z])/);
    expect(rendered).toContain("<image");
    for (const skin of ["kitty", "deadletter", "ultron", "glass"] as const) {
      const sourceFile = skin === "glass" ? "deadletter" : skin;
      const source = readFileSync(`src/pet/skins/${sourceFile}.tsx`, "utf8");
      expect(source).not.toMatch(/<img(?![a-zA-Z])/);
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
        expect(svg?.className.baseVal ?? svg?.getAttribute("class")).toContain(
          `nimbus-kitty--${mood}`,
        );
        const expected = CLASS_FOR[mood];
        if (expected) expect(view.container.querySelector(`.${expected}`)).toBeTruthy();
        expect(view.container.querySelector("img")).toBeNull();
        if (skin === "kitty") {
          expect(view.container.querySelector("image")).toBeNull();
        } else {
          const pose = renderedPose(mood, skin === "glass" ? "deadletter" : skin);
          expect(poseHref(view.container)).toBeTruthy();
          expect(view.container.querySelector(`.pet-r-pose--${pose}`)).toBeTruthy();
        }
        view.unmount();
      }
    }
  });

  it("swaps rendered poses per state and uses the drag pose while carried", () => {
    const idle = render(
      <PetRig
        mood="idle"
        size="M"
        queuedCount={0}
        skin="deadletter"
        onActivate={() => undefined}
        onPointerDown={() => undefined}
        onPointerMove={() => undefined}
        onPointerUp={() => undefined}
        onPointerLeave={() => undefined}
        onMouseMove={() => undefined}
        onDropFiles={() => undefined}
      />,
    );
    const idleHref = poseHref(idle.container);
    idle.unmount();
    const working = render(
      <PetRig
        mood="working"
        size="M"
        queuedCount={0}
        skin="deadletter"
        onActivate={() => undefined}
        onPointerDown={() => undefined}
        onPointerMove={() => undefined}
        onPointerUp={() => undefined}
        onPointerLeave={() => undefined}
        onMouseMove={() => undefined}
        onDropFiles={() => undefined}
      />,
    );
    expect(poseHref(working.container)).not.toBe(idleHref);
    expect(working.container.querySelector(".pet-r-pose--working")).toBeTruthy();
    working.unmount();
    const carried = render(
      <PetRig
        mood="idle"
        size="M"
        queuedCount={0}
        skin="ultron"
        dragging
        onActivate={() => undefined}
        onPointerDown={() => undefined}
        onPointerMove={() => undefined}
        onPointerUp={() => undefined}
        onPointerLeave={() => undefined}
        onMouseMove={() => undefined}
        onDropFiles={() => undefined}
      />,
    );
    expect(carried.container.querySelector(".pet-r-pose--drag")).toBeTruthy();
    expect(carried.container.querySelector("img")).toBeNull();
    carried.unmount();
  });
});
