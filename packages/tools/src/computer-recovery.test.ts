import { describe, expect, test } from "bun:test";
import {
  alternateTarget,
  autoRecoveryFromNextAction,
  chooseRecovery,
  credentialWall,
  expectRecoverySteps,
  findDismissControl,
  markRef,
  needsUser,
  shouldPaste,
  zoomClip,
} from "./computer-recovery.ts";
import { nextActionFromStuck, type TargetElement } from "./computer-use.ts";
import { badgeRef, markBoxesFromElements } from "./harness-session.ts";

function button(ref: string, name = ""): TargetElement {
  return {
    ref,
    role: "button",
    name,
    selector: "button",
    x: 0,
    y: 0,
    width: 20,
    height: 20,
    iconOnly: !name,
    disabled: false,
  };
}

describe("computer recovery", () => {
  test("pastes long text and types short text", () => {
    expect(shouldPaste("hi")).toBe(false);
    expect(shouldPaste("x".repeat(120))).toBe(true);
  });

  test("asks the user on a captcha or login wall", () => {
    expect(needsUser("https://accounts.example/login", [])).toMatch(/SecureHandoff/);
    expect(needsUser("https://chatgpt.com/", ["Verify you are human"])).toMatch(
      /captcha|verification/i,
    );
    expect(needsUser("https://chatgpt.com/", ["Send prompt"])).toBeNull();
  });

  test("walks rescreenshot, another mark, scroll, keyboard, then ask", () => {
    expect(chooseRecovery(0, null).kind).toBe("rescreenshot");
    expect(chooseRecovery(2, null).kind).toBe("alternate");
    expect(chooseRecovery(3, null).kind).toBe("scroll");
    expect(chooseRecovery(4, null).kind).toBe("keyboard");
    expect(chooseRecovery(5, null).kind).toBe("ask");
    expect(chooseRecovery(1, "Call SecureHandoff").kind).toBe("ask");
  });

  test("auto-runs scroll and Tab only when nextAction says so", () => {
    const scroll = nextActionFromStuck({
      repeats: 3,
      alternate: null,
      recoveryKind: chooseRecovery(3, null).kind,
    });
    const tab = nextActionFromStuck({
      repeats: 4,
      alternate: null,
      recoveryKind: chooseRecovery(4, null).kind,
    });
    expect(autoRecoveryFromNextAction(scroll)).toEqual({ kind: "scroll", delta: 480 });
    expect(autoRecoveryFromNextAction(tab)).toEqual({ kind: "tab" });
    expect(autoRecoveryFromNextAction({ action: "scroll", direction: "up", delta: 200 })).toEqual({
      kind: "scroll",
      delta: -200,
    });
    expect(autoRecoveryFromNextAction({ action: "marks" })).toBeNull();
    expect(autoRecoveryFromNextAction({ action: "key", key: "Enter" })).toBeNull();
    expect(autoRecoveryFromNextAction(undefined)).toBeNull();
  });

  test("suggests a different button than the one that failed", () => {
    const next = alternateTarget([button("e1", "Attach"), button("e2", "Send")], "e1");
    expect(next?.ref).toBe("e2");
    expect(alternateTarget([button("e1", "Attach"), button("e2", "Send")], "@e1")?.ref).toBe("e2");
    expect(alternateTarget([button("e1")], "e1")).toBeNull();
    expect(
      alternateTarget(
        [button("e1", "Attach"), { ...button("e2", "Nope"), disabled: true }, button("e3", "Send")],
        "e1",
      )?.ref,
    ).toBe("e3");
  });

  test("picks another enabled button or link from an accessibility snapshot", () => {
    const refs = [
      { ref: "@e1", role: "link", name: "Home", states: [] as string[] },
      { ref: "@e2", role: "button", name: "Save", states: ["disabled"] },
      { ref: "@e3", role: "button", name: "Send", states: [] as string[] },
      { ref: "@e4", role: "textbox", name: "Query", states: [] as string[] },
    ];
    const picked = alternateTarget(refs, "@e1");
    expect(picked?.ref).toBe("@e3");
    expect(alternateTarget(refs, "@sabc:e3")?.ref).toBe("@e1");
    expect(
      alternateTarget([{ ref: "@e2", role: "button", name: "Save", states: ["disabled"] }], "@e1"),
    ).toBeNull();
    const next = nextActionFromStuck({
      repeats: 3,
      alternate: picked ? { ref: picked.ref, name: picked.name, mark: 3 } : null,
      recoveryKind: "scroll",
    });
    expect(next).toEqual({ action: "click", ref: "@e3", mark: 3 });
    expect(autoRecoveryFromNextAction(next)).toBeNull();
  });

  test("ranks a same-named twin, then a shared word, then the nearest control", () => {
    const refs = [
      { ref: "@e1", role: "link", name: "Skip to content" },
      { ref: "@e2", role: "link", name: "Home" },
      { ref: "@e8", role: "button", name: "Add to cart" },
      { ref: "@e9", role: "button", name: "Wishlist" },
      { ref: "@e30", role: "button", name: "Add to cart" },
      { ref: "@e31", role: "button", name: "Cart" },
    ];
    expect(alternateTarget(refs, "@e8", "Add to cart")?.ref).toBe("@e30");
    expect(alternateTarget(refs.filter((ref) => ref.ref !== "@e30"), "@e8", "Add to cart")?.ref).toBe(
      "@e31",
    );
    expect(alternateTarget(refs, "@e9")?.ref).toBe("@e8");
  });

  test("never offers a destructive control as the alternate unless that was the target", () => {
    const refs = [
      { ref: "@e4", role: "button", name: "Delete account" },
      { ref: "@e5", role: "button", name: "Save" },
      { ref: "@e6", role: "button", name: "Buy now" },
      { ref: "@e12", role: "link", name: "Help" },
    ];
    expect(alternateTarget(refs, "@e5", "Save")?.ref).toBe("@e12");
    expect(alternateTarget([refs[0]!, refs[1]!], "@e5", "Save")).toBeNull();
    expect(
      alternateTarget(
        [...refs, { ref: "@e20", role: "button", name: "Delete account" }],
        "@e4",
        "Delete account",
      )?.ref,
    ).toBe("@e20");
  });

  test("expect recovery waits, repeats only harmless actions, then scrolls", () => {
    expect(expectRecoverySteps({ action: "type", changed: true })).toEqual([
      "wait",
      "retry",
      "scroll",
    ]);
    expect(expectRecoverySteps({ action: "select", changed: false })).toEqual([
      "wait",
      "retry",
      "scroll",
    ]);
    expect(expectRecoverySteps({ action: "click", changed: false, targetName: "Load more" })).toEqual(
      ["wait", "retry", "scroll"],
    );
    // A click that already changed the page may be in flight; do not click it twice.
    expect(expectRecoverySteps({ action: "click", changed: true, targetName: "Load more" })).toEqual([
      "wait",
      "scroll",
    ]);
    for (const name of ["Submit", "Place order", "Delete", "Send message", "Pay now", "Save"]) {
      expect(expectRecoverySteps({ action: "click", changed: false, targetName: name })).toEqual([
        "wait",
        "scroll",
      ]);
    }
    expect(expectRecoverySteps({ action: "scroll", changed: false })).toEqual(["wait", "scroll"]);
    // type + submit already pressed Enter; typing again would submit twice.
    expect(expectRecoverySteps({ action: "type", changed: false, submits: true })).toEqual([
      "wait",
      "scroll",
    ]);
  });

  test("crops a zoom around a point and stays inside the viewport", () => {
    expect(zoomClip(10, 10, 200, { width: 1280, height: 800 })).toEqual({
      x: 0,
      y: 0,
      width: 200,
      height: 200,
    });
    expect(zoomClip(640, 400, 240, { width: 1280, height: 800 }).x).toBe(520);
  });

  test("finds a cookie button only while a layer covers the page", () => {
    const accept = button("e1", "Accept cookies");
    expect(findDismissControl([{ ...accept, overlay: true }])?.name).toBe("Accept cookies");
    expect(findDismissControl([accept])).toBeNull();
  });

  test("stops password entry on a sign-in URL and ignores a normal page", () => {
    expect(credentialWall("https://accounts.example/login", [], "Password")).toMatch(
      /SecureHandoff/,
    );
    expect(credentialWall("https://shop.example/contact", [], "Message")).toBeNull();
  });

  test("maps a set-of-marks index onto an element ref", () => {
    expect(markRef(3)).toBe("@e3");
    expect(markRef(3, "visual")).toBe("@v3");
    expect(markRef(0)).toBeUndefined();
    expect(markRef(1.5)).toBeUndefined();
  });

  test("builds ChatGPT-style mark boxes from element geometry", () => {
    expect(badgeRef("e2")).toBe("@e2");
    expect(badgeRef("@e2")).toBe("@e2");
    const boxes = markBoxesFromElements([
      button("e1", "Go"),
      { ...button("e2", "Skip"), offscreen: true },
      { ...button("e3", "Dead"), disabled: true },
      button("e4", "Send"),
    ]);
    expect(boxes.map((box) => box.ref)).toEqual(["@e1", "@e4"]);
  });
});
