import { describe, expect, test } from "bun:test";
import { HOST_ACTIONS } from "./host-computer.ts";
import { compareHostLineEncoding, encodeHostLine, parseHostLines } from "./host-line.ts";

const bounds = { width: 1280, height: 720 };

const samples: Record<string, Record<string, unknown>> = {
  screenshot: { action: "screenshot" },
  move: { action: "move", x: 10, y: 20 },
  click: { action: "click", mark: 3, element: "Save" },
  double_click: { action: "double_click", element: "Report" },
  right_click: { action: "right_click", x: 4, y: 5, button: "right" },
  drag: { action: "drag", x: 1, y: 2, toX: 30, toY: 40 },
  scroll: { action: "scroll", direction: "down", delta: 480 },
  type: { action: "type", text: "hello\nworld", mark: 2 },
  key: { action: "key", key: "ctrl+s" },
  windows: { action: "windows" },
  focus: { action: "focus", windowId: "42" },
  launch: { action: "launch", target: "Notepad" },
  wait: { action: "wait", ms: 500 },
  elements: { action: "elements", query: "Search" },
  read_document: { action: "read_document", maxPages: 2 },
};

describe("host short lines", () => {
  test("round-trips every dispatchable action, including escaped multiline text", () => {
    for (const action of HOST_ACTIONS) {
      if (action === "run") {
        expect(encodeHostLine({ action: "run", command: "Get-Process" })).toBeNull();
        continue;
      }
      const step = samples[action];
      expect(step).toBeTruthy();
      const line = encodeHostLine(step!);
      expect(line).toBeTruthy();
      const parsed = parseHostLines(line!, bounds);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok || parsed.kind !== "steps") throw new Error(action);
      expect(parsed.steps).toHaveLength(1);
      expect(parsed.steps[0]?.action).toBe(action);
      if (action === "type") expect(parsed.steps[0]?.text).toBe("hello\nworld");
    }
    const opened = parseHostLines('open target="Notepad"', bounds);
    expect(opened).toEqual({ ok: true, kind: "steps", steps: [{ action: "launch", target: "Notepad" }] });
    expect(parseHostLines('ask text="Continue?"', bounds)).toEqual({ ok: true, kind: "ask", text: "Continue?" });
    expect(parseHostLines("done", bounds)).toEqual({ ok: true, kind: "done" });
  });

  test("rejects prose, shell text, unknown fields, extra actions, bad counts, keys, and points", () => {
    expect(parseHostLines("please click Save", bounds).ok).toBe(false);
    expect(parseHostLines('run command="Get-Process"', bounds)).toEqual({
      ok: false,
      error: "short lines do not run shell commands",
    });
    expect(parseHostLines("click mark=3 mystery=1", bounds).ok).toBe(false);
    expect(parseHostLines("click mark=3\nclick mark=4\nclick mark=5\nclick mark=6\nclick mark=7\nclick mark=8", bounds).ok).toBe(false);
    expect(parseHostLines("click mark=3 count=2", bounds)).toEqual({ ok: false, error: "invalid count" });
    expect(parseHostLines('key key="ctrl+;"', bounds)).toEqual({ ok: false, error: "malformed key chord" });
    expect(parseHostLines("click x=1280 y=10", bounds)).toEqual({ ok: false, error: "out-of-bounds point" });
    expect(parseHostLines("click mark=3 button=middle", bounds)).toEqual({ ok: false, error: "unsupported button" });
    expect(parseHostLines('click mark=3\nask text="Continue?"', bounds).ok).toBe(false);
    expect(parseHostLines('{"action":"click","mark":3}', bounds).ok).toBe(false);
  });

  test("compares short lines with JSON without changing the step", () => {
    const compared = compareHostLineEncoding({ action: "click", mark: 3, element: "Save" }, bounds);
    expect(compared.same).toBe(true);
    expect(compared.lineChars).toBeGreaterThan(0);
    expect(compared.jsonChars).toBeGreaterThan(compared.lineChars);
  });
});
