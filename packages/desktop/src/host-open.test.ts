import { describe, expect, test } from "bun:test";
import { applyTypedOpen, resolveOpenTarget, typedOpenEnabled } from "./host-open.ts";

const catalog = [
  { kind: "app" as const, name: "Notepad", launchTarget: "notepad.exe" },
  { kind: "app" as const, name: "Notepad++", launchTarget: "notepad++.exe" },
  { kind: "folder" as const, name: "Documents", launchTarget: "C:\\Users\\Public\\Documents" },
];

describe("typed open resolver", () => {
  test("stays off unless the flag is exactly 1", () => {
    expect(typedOpenEnabled({})).toBe(false);
    expect(typedOpenEnabled({ AGENTOS_HOST_TYPED_OPEN: "1" })).toBe(true);
  });

  test("accepts http and rejects a shell command", () => {
    expect(resolveOpenTarget("https://example.test/a", catalog)).toMatchObject({ ok: true });
    expect(resolveOpenTarget("notepad.exe & calc", catalog)).toEqual({
      ok: false,
      reason: "invalid",
      candidates: [],
    });
  });

  test("returns candidates instead of launching an ambiguous name", () => {
    const resolved = resolveOpenTarget("note", catalog);
    expect(resolved.ok).toBe(false);
    if (!resolved.ok) expect(resolved.candidates.map((item) => item.name)).toEqual(["Notepad", "Notepad++"]);
  });

  test("leaves a launch unchanged while the flag is off", () => {
    const request = { action: "launch", target: "Notepad" };
    expect(applyTypedOpen(request, catalog, {})).toEqual({ ok: true, request });
    expect(applyTypedOpen(request, catalog, { AGENTOS_HOST_TYPED_OPEN: "1" })).toEqual({
      ok: true,
      request: { action: "launch", target: "notepad.exe" },
    });
  });

  test("refuses an ambiguous launch and leaves an unknown name for the existing path", () => {
    expect(applyTypedOpen({ action: "launch", target: "note" }, catalog, { AGENTOS_HOST_TYPED_OPEN: "1" }).ok).toBe(false);
    expect(applyTypedOpen({ action: "launch", target: "OBS Studio" }, catalog, { AGENTOS_HOST_TYPED_OPEN: "1" })).toEqual({
      ok: true,
      request: { action: "launch", target: "OBS Studio" },
    });
  });
});
