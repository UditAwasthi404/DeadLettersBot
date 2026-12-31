import { describe, expect, test } from "bun:test";
import {
  assertDisposableGuest,
  collectReadingEvidence,
  configurationId,
  createCollector,
  createDrivers,
  createEnvironment,
  notepadDocument,
} from "./windows-guest-adapter.ts";

describe("windows guest adapter", () => {
  test("pins a configuration id and exports the live harness factories", () => {
    expect(configurationId).toBe("windows-guest-adapter/4");
    expect(typeof createEnvironment).toBe("function");
    expect(typeof createCollector).toBe("function");
    expect(typeof createDrivers).toBe("function");
  });

  test("refuses a physical host before any app is launched", async () => {
    await expect(
      assertDisposableGuest(async () => ({ manufacturer: "HP", model: "Victus by HP Laptop 16-d0xxx" }), {
        AGENTOS_DISPOSABLE_GUEST: "1",
      }),
    ).rejects.toThrow(/not a recognized virtual machine/);
  });

  test("refuses a virtual machine that is not marked disposable", async () => {
    await expect(
      assertDisposableGuest(async () => ({ manufacturer: "Microsoft Corporation", model: "Virtual Machine" }), {}),
    ).rejects.toThrow(/AGENTOS_DISPOSABLE_GUEST/);
  });

  test("does not substitute simulated reading evidence", async () => {
    await expect(collectReadingEvidence()).rejects.toThrow(/virtual machine|AGENTOS_DISPOSABLE_GUEST|Simulated/);
  });

  test("refuses measurement drivers on this desktop", async () => {
    await expect(createDrivers()).rejects.toThrow(/virtual machine|AGENTOS_DISPOSABLE_GUEST/);
  });

  test("refuses live experiment and work evidence on this desktop", async () => {
    const { createExperiment, collectWorkEvidence } = await import("./windows-guest-adapter.ts");
    await expect(createExperiment()).rejects.toThrow(/virtual machine|AGENTOS_DISPOSABLE_GUEST/);
    await expect(collectWorkEvidence()).rejects.toThrow(/virtual machine|AGENTOS_DISPOSABLE_GUEST/);
  }, 15_000);

  test("reads a saved Notepad document name from the window title", () => {
    expect(notepadDocument("notes.txt - Notepad")).toBe("notes.txt");
    expect(notepadDocument("Untitled - Notepad")).toBe(null);
  });
});
