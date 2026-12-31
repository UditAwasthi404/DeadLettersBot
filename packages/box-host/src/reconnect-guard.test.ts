import { describe, expect, test } from "bun:test";
import { isHostWriteAction } from "./decision-shadow.ts";
import {
  ReconnectGuard,
  controlDisconnected,
  controlWriteUncertain,
  isControlWrite,
  isExplicitResume,
} from "./reconnect-guard.ts";

const hostShot = (id: string, text: string, frontWindow = "Draft - Notepad") => ({
  ok: true,
  observationId: id,
  frontWindow,
  screenText: text,
  marks: [
    { id: 1, name: "Save" },
    { id: 2, name: "Editor" },
  ],
});

const vmShot = (id: string, body: string, url = "https://shop.example.com/cart") => ({
  ok: true,
  action: "snapshot",
  snapshotId: id,
  url,
  outline: `[text] snapshot ${id} page 1/1\n${body}`,
});

describe("ReconnectGuard", () => {
  test("a disconnected helper pauses until an explicit resume and a fresh observation", () => {
    const link = new ReconnectGuard("host");
    link.observe("HostComputer", { action: "screenshot" }, hostShot("o1", "Draft"));
    link.observe(
      "HostComputer",
      { action: "click", element: "Save" },
      { ok: false, disconnected: true, error: "gone" },
    );
    expect(link.paused).toBe(true);
    expect(link.check("HostComputer", { action: "screenshot" })).toContain("paused");
    expect(link.check("HostComputer", { action: "key", key: "Enter" })).toContain("paused");

    expect(link.resume()).toBe(true);
    expect(link.check("HostComputer", { action: "key", key: "Enter" })).toContain(
      "fresh screenshot",
    );
    expect(link.check("HostComputer", { action: "screenshot" })).toBeNull();

    link.observe("HostComputer", { action: "screenshot" }, hostShot("o1", "Draft"));
    expect(link.needsInspection).toBe(true);
    const settled = link.observe("HostComputer", { action: "screenshot" }, hostShot("o2", "Draft"));
    expect(settled?.outcome).toBe("missed");
    expect(link.check("HostComputer", { action: "click", element: "Save" })).toBeNull();
  });

  test("a write that landed before the disconnect is not repeated", () => {
    const link = new ReconnectGuard("host");
    link.observe("HostComputer", { action: "screenshot" }, hostShot("o1", "Draft"));
    const write = { action: "type", element: "Editor", text: "hello world" };
    link.observe("HostComputer", write, { ok: false, disconnected: true, error: "gone" });
    link.resume();
    const settled = link.observe(
      "HostComputer",
      { action: "screenshot" },
      hostShot("o2", "Draft hello world"),
    );
    expect(settled?.outcome).toBe("landed");
    expect(link.check("HostComputer", write)).toContain("Do not repeat");
    expect(link.check("HostComputer", { action: "click", element: "Save" })).toBeNull();
  });

  test("an unresolved write is held and recognised by the control name", () => {
    const link = new ReconnectGuard("vm");
    link.observe("Computer", { action: "snapshot" }, vmShot("s1", '@e1 button "Buy"'));
    link.observe(
      "Computer",
      { action: "click", ref: "@e1" },
      { error: "browser has been closed", terminal: true, recovered: false },
    );
    expect(link.paused).toBe(true);
    link.resume();
    expect(
      link.check("Computer", { action: "navigate", url: "https://shop.example.com" }),
    ).toContain("fresh snapshot");
    const settled = link.observe(
      "Computer",
      { action: "snapshot" },
      vmShot("s2", '@e4 button "Buy"\n@e5 link "Orders"'),
    );
    expect(settled?.outcome).toBe("unresolved");
    expect(link.check("Computer", { action: "click", ref: "@e4" })).toContain("Do not repeat");
    expect(link.check("Computer", { action: "click", ref: "@e5" })).toBeNull();
  });

  test("reconciliation waits for the same destination and gives up after two looks", () => {
    const link = new ReconnectGuard("vm");
    link.observe("Computer", { action: "snapshot" }, vmShot("s1", '@e1 button "Buy"'));
    link.observe(
      "Computer",
      { action: "click", query: "Buy" },
      { error: "Timed out after 45s. Try a different action." },
    );
    expect(link.paused).toBe(false);
    expect(link.needsInspection).toBe(true);
    link.observe(
      "Computer",
      { action: "snapshot" },
      vmShot("s2", '@e1 link "Home"', "https://other.test/"),
    );
    expect(link.needsInspection).toBe(true);
    link.missedInspection();
    expect(link.exhausted).toBe(true);
  });

  test("a read lost to a disconnect needs only a fresh observation", () => {
    const link = new ReconnectGuard("vm");
    link.observe("Computer", { action: "snapshot" }, { error: "Target closed" });
    expect(link.paused).toBe(true);
    link.resume();
    expect(
      link.observe("Computer", { action: "snapshot" }, vmShot("s1", '@e1 button "Go"')),
    ).toBeNull();
    expect(link.active).toBe(false);
  });

  test("classifies disconnects and uncertain writes", () => {
    expect(
      controlDisconnected("Computer", { error: "I couldn't connect to the browser: no VM" }),
    ).toBe(false);
    expect(controlDisconnected("Computer", { error: "socket hang up" })).toBe(true);
    expect(
      controlDisconnected("HostComputer", { ok: false, error: "The host helper disconnected." }),
    ).toBe(true);
    expect(
      controlWriteUncertain(
        "HostComputer",
        { action: "click" },
        { ok: true, inputIssued: true, verified: false },
      ),
    ).toBe(false);
    expect(
      controlWriteUncertain("HostComputer", { action: "click" }, { ok: false, timedOut: true }),
    ).toBe(true);
    expect(
      controlWriteUncertain(
        "HostComputer",
        { action: "type", element: "Address and search bar", text: "https://aistudio.google.com" },
        { ok: false, resumed: true, retry: true },
      ),
    ).toBe(true);
    expect(
      controlWriteUncertain(
        "HostComputer",
        { action: "type", element: "Address and search bar", text: "https://aistudio.google.com" },
        { ok: false, resumed: true, retry: true, inputIssued: false },
      ),
    ).toBe(false);
    expect(
      controlWriteUncertain(
        "Computer",
        { action: "click" },
        { ok: false, timedOut: true, inputIssued: false },
      ),
    ).toBe(false);
    expect(isExplicitResume("resume")).toBe(true);
    expect(isExplicitResume("resume the download later")).toBe(false);
  });

  test("scroll is a control write that must reconcile after a lost acknowledgement", () => {
    expect(isHostWriteAction({ action: "scroll", direction: "down" })).toBe(true);
    expect(isControlWrite("HostComputer", { action: "scroll", direction: "down" })).toBe(true);
    expect(
      controlWriteUncertain(
        "HostComputer",
        { action: "scroll", direction: "down" },
        { ok: false, timedOut: true, inputIssued: true },
      ),
    ).toBe(true);
  });
});
