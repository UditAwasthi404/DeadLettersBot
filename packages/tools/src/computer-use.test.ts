import { describe, expect, test } from "bun:test";
import {
  type ComputerStep,
  COMPUTER_DESCRIPTION,
  COMPUTER_PARAMETERS,
  type TargetElement,
  assembleComputerBatch,
  compactOlderComputerResults,
  computerBatchStopReason,
  cssToImage,
  cssToScreen,
  findElement,
  imageToCss,
  interpretClickSelector,
  jpegSize,
  nextActionFromStuck,
  treeStuckFingerprint,
  nextJpegQuality,
  normalizeComputerRequest,
  normalizeKey,
  normalizeNavigateUrl,
  noteStuck,
  parseComputerRequest,
  presentToolResult,
  rebaseStuck,
  refActionSignature,
  batchSignature,
  repairRef,
  resolveElement,
} from "./computer-use.ts";

function normalizedArgs(args: Record<string, unknown>) {
  const parsed = parseComputerRequest(args);
  if (!parsed.ok) throw new Error(parsed.error);
  return normalizeComputerRequest(parsed.request);
}

const geo = {
  imageWidth: 640,
  imageHeight: 400,
  viewportWidth: 1280,
  viewportHeight: 800,
  deviceScaleFactor: 2,
};

function element(
  patch: Partial<TargetElement> & Pick<TargetElement, "ref" | "role">,
): TargetElement {
  return {
    name: "",
    selector: patch.role,
    x: 0,
    y: 0,
    width: 40,
    height: 40,
    iconOnly: false,
    disabled: false,
    ...patch,
  };
}

describe("computer-use coordinates", () => {
  test("scales screenshot pixels onto the viewport and back", () => {
    expect(imageToCss(320, 200, geo)).toEqual({ x: 640, y: 400 });
    expect(cssToImage(640, 400, geo)).toEqual({ x: 320, y: 200 });
  });

  test("clamps points that fall outside the viewport", () => {
    expect(imageToCss(-20, 900, geo).x).toBe(0);
    expect(imageToCss(-20, 900, geo).y).toBe(799);
  });

  test("uses device pixels when the JPEG size is unknown", () => {
    const hidpi = { ...geo, imageWidth: 0, imageHeight: 0, deviceScaleFactor: 2 };
    expect(imageToCss(880, 640, hidpi)).toEqual({ x: 440, y: 320 });
    expect(cssToImage(440, 320, hidpi)).toEqual({ x: 880, y: 640 });
  });
});

describe("computer-use element targeting", () => {
  const composer = element({
    ref: "e1",
    role: "textbox",
    name: "Message ChatGPT",
    x: 200,
    y: 680,
    width: 700,
    height: 48,
  });
  const attach = element({
    ref: "e2",
    role: "button",
    name: "",
    selector: "button",
    x: 220,
    y: 684,
    width: 32,
    height: 32,
    iconOnly: true,
  });
  const sendIcon = element({
    ref: "e3",
    role: "button",
    name: "",
    selector: "button[data-testid='send-button']",
    x: 980,
    y: 684,
    width: 32,
    height: 32,
    iconOnly: true,
  });

  test("finds ChatGPT's icon-only send button beside the composer", () => {
    const found = findElement([composer, attach, sendIcon], "Send");
    expect(found.element?.ref).toBe("e3");
    expect(found.fallback).toBeNull();
  });

  test("chooses the rightmost unlabeled icon when the send control has no name", () => {
    const plain = element({
      ref: "e5",
      role: "button",
      name: "",
      selector: "button",
      x: 1000,
      y: 684,
      width: 32,
      height: 32,
      iconOnly: true,
    });
    const found = findElement([composer, attach, plain], "Send");
    expect(found.element?.ref).toBe("e5");
    expect(found.reason).toContain("icon");
  });

  test("prefers an accessible send name over a nearby icon", () => {
    const named = element({
      ref: "e4",
      role: "button",
      name: "Send prompt",
      selector: "button[aria-label='Send prompt']",
      x: 900,
      y: 684,
      width: 36,
      height: 36,
    });
    const found = findElement([composer, attach, sendIcon, named], "send button");
    expect(found.element?.ref).toBe("e4");
  });

  test("presses Enter when a send control is not on screen", () => {
    const found = findElement([composer], "Send");
    expect(found.element).toBeNull();
    expect(found.fallback).toBe("enter");
  });

  test("does not click an unrelated control for a weak query", () => {
    const settings = element({
      ref: "e9",
      role: "button",
      name: "Settings",
      x: 20,
      y: 20,
    });
    const found = findElement([settings], "send");
    expect(found.element).toBeNull();
  });

  test("treats a plain label as a query and a CSS selector as a selector", () => {
    expect(interpretClickSelector("Send")).toEqual({ query: "Send" });
    expect(interpretClickSelector("button[data-testid='send-button']").selector).toContain(
      "send-button",
    );
    expect(interpretClickSelector("textarea").selector).toBe("textarea");
  });
});

describe("computer-use guards", () => {
  test("reads JPEG size from the start-of-frame marker", () => {
    const bytes = new Uint8Array([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x01, 0x90, 0x02, 0x80, 0x01, 0x00, 0x00, 0xff,
      0xd9,
    ]);
    expect(jpegSize(bytes)).toEqual({ width: 640, height: 400 });
  });

  test("recaptures only when the JPEG exceeds the budget", () => {
    expect(nextJpegQuality(40_000, 40)).toBeNull();
    expect(nextJpegQuality(120_000, 40)).toBe(24);
    expect(nextJpegQuality(120_000, 24)).toBeNull();
  });

  test("accepts typing keys and rejects shell-like chords", () => {
    expect(normalizeKey("Enter")).toBe("Enter");
    expect(normalizeKey("Control+Enter")).toBe("Control+Enter");
    expect(normalizeKey("ctrl+t")).toBe("Control+t");
    expect(normalizeKey("rm -rf")).toBeNull();
    expect(normalizeKey("")).toBeNull();
  });

  test("normalizes site typos into https URLs", () => {
    expect(normalizeNavigateUrl("chatgpt,com")).toBe("https://chatgpt.com/");
    expect(normalizeNavigateUrl("https://chatgpt.com/")).toBe("https://chatgpt.com/");
    expect(normalizeNavigateUrl("")).toBeNull();
  });

  test("flags the third identical unchanged action as stuck", () => {
    let state = { signature: "", fingerprint: "", repeats: 0 };
    state = noteStuck(state, "click|send", "https://chatgpt.com\n").state;
    state = noteStuck(state, "click|send", "https://chatgpt.com\n").state;
    const third = noteStuck(state, "click|send", "https://chatgpt.com\n");
    expect(third.stuck).toBe(true);
  });

  test("flags the second identical unchanged action and resets when the page changed", () => {
    const first = noteStuck({ signature: "", fingerprint: "", repeats: 0 }, "click|@e1", "F");
    expect(first.stuck).toBe(false);
    const second = noteStuck(first.state, "click|@e1", "F");
    expect(second.stuck).toBe(true);
    expect(second.state.repeats).toBe(1);
    // ArrowDown in a list repeats but moves the highlight: not a loop.
    const moved = noteStuck(second.state, "click|@e1", "F", true);
    expect(moved.stuck).toBe(false);
    expect(moved.state.repeats).toBe(0);
    const other = noteStuck(second.state, "click|@e2", "F");
    expect(other.stuck).toBe(false);
  });

  test("recovery rebases the fingerprint without dropping the repeat count", () => {
    const stuck = noteStuck(
      noteStuck({ signature: "", fingerprint: "", repeats: 0 }, "click|@e1", "F").state,
      "click|@e1",
      "F",
    ).state;
    const rebased = rebaseStuck(stuck, "F-after-tab");
    expect(rebased.repeats).toBe(1);
    const next = noteStuck(rebased, "click|@e1", "F-after-tab");
    expect(next.stuck).toBe(true);
    expect(next.state.repeats).toBe(2);
  });

  test("a query bound to a ref, a mark, and the ref itself share one signature", () => {
    const viaQuery = refActionSignature({ action: "click", query: "Stay", ref: "@e1" }, "@e1");
    const viaRef = refActionSignature({ action: "click", ref: "@e1" }, "@e1");
    const viaMark = refActionSignature({ action: "click", mark: 1, ref: "@e1" }, "@e1");
    const qualified = refActionSignature({ action: "click", ref: "@sabc:e1" }, "@sabc:e1");
    expect(viaQuery).toBe(viaRef);
    expect(viaMark).toBe(viaRef);
    expect(qualified).toBe(viaRef);
    expect(refActionSignature({ action: "click", ref: "@e2" }, "@e2")).not.toBe(viaRef);
    expect(refActionSignature({ action: "type", ref: "@e1", text: "hi" }, "@e1")).not.toBe(viaRef);
  });

  test("batch signature is order sensitive", () => {
    const ab = batchSignature([
      { action: "click", ref: "@e1" },
      { action: "key", key: "Enter" },
    ]);
    const ba = batchSignature([
      { action: "key", key: "Enter" },
      { action: "click", ref: "@e1" },
    ]);
    expect(ab).toContain("batch[");
    expect(ab).not.toBe(ba);
    expect(
      batchSignature([
        { action: "click", ref: "@e1" },
        { action: "key", key: "Enter" },
      ]),
    ).toBe(ab);
  });

  test("repairRef cleans wrapped and numeric refs and keeps bare DOM refs", () => {
    expect(repairRef(5)).toBe("@e5");
    expect(repairRef("5")).toBe("@e5");
    expect(repairRef("[@e3]")).toBe("@e3");
    expect(repairRef("ref=@e7")).toBe("@e7");
    expect(repairRef("@ e2")).toBe("@e2");
    expect(repairRef("@e4,")).toBe("@e4");
    expect(repairRef("e9")).toBe("e9");
    expect(repairRef("@sabc:e1")).toBe("@sabc:e1");
  });

  test("normalize repairs soft argument mistakes instead of rejecting the call", () => {
    const stringMark = normalizedArgs({ action: "click", mark: "5" });
    expect(stringMark.ok && stringMark.request.ref).toBe("@e5");
    const badgeMark = normalizedArgs({ action: "click", mark: "@e6" });
    expect(badgeMark.ok && badgeMark.request.ref).toBe("@e6");
    const numericRef = normalizedArgs({ action: "click", ref: 3 });
    expect(numericRef.ok && numericRef.request.ref).toBe("@e3");
    const dashed = normalizedArgs({ action: "Double-Click", ref: "@e2" });
    expect(dashed.ok && dashed.request.action).toBe("double_click");
    const goto = normalizedArgs({ action: "goto", url: "example.com" });
    expect(goto.ok && goto.request.action).toBe("navigate");
    expect(goto.ok && goto.request.url).toBe("https://example.com/");
    const queryUrl = normalizedArgs({ action: "navigate", query: "news.ycombinator.com" });
    expect(queryUrl.ok && queryUrl.request.url).toBe("https://news.ycombinator.com/");
    const keyText = normalizedArgs({ action: "key", text: "Enter" });
    expect(keyText.ok && keyText.request.key).toBe("Enter");
    const up = normalizedArgs({ action: "scroll", delta: "-300" });
    expect(up.ok && up.request.delta).toBe(300);
    expect(up.ok && up.request.direction).toBe("up");
    const typedValue = normalizedArgs({ action: "type", ref: "@e1", value: "hi" });
    expect(typedValue.ok && typedValue.request.text).toBe("hi");
    const xy = normalizedArgs({ action: "click", x: "120", y: "48" });
    expect(xy.ok && xy.request.x).toBe(120);

    const batch = normalizedArgs({
      actions: [
        { action: "Click", mark: "2" },
        { action: "press", text: "Enter" },
      ],
    });
    expect(batch.ok).toBe(true);
    if (!batch.ok) return;
    expect(batch.request.actions?.[0]?.ref).toBe("@e2");
    expect(batch.request.actions?.[1]?.action).toBe("key");
    expect(batch.request.actions?.[1]?.key).toBe("Enter");
  });

  test("normalize rejects a navigate target that is not a web address", () => {
    const script = normalizedArgs({ action: "navigate", url: "javascript:alert(1)" });
    expect(script.ok).toBe(false);
    if (script.ok) return;
    expect(script.error).toMatch(/http/);
    expect(script.nextAction).toEqual({ action: "snapshot" });
    const spaced = normalizedArgs({ action: "navigate", url: "not a url" });
    expect(spaced.ok).toBe(false);
    const plainQuery = normalizedArgs({ action: "navigate", query: "weather today" });
    expect(plainQuery.ok).toBe(false);
    if (plainQuery.ok) return;
    expect(plainQuery.error).toMatch(/requires url/);
    const emptyPlan = normalizedArgs({ action: "plan", plan: "   " });
    expect(emptyPlan.ok).toBe(false);
  });

  test("normalizeComputerRequest rejects empty plan and missing navigate url", () => {
    const emptyPlan = parseComputerRequest({ action: "plan" });
    expect(emptyPlan.ok).toBe(true);
    if (!emptyPlan.ok) return;
    const badPlan = normalizeComputerRequest(emptyPlan.request);
    expect(badPlan.ok).toBe(false);
    if (badPlan.ok) return;
    expect(badPlan.error).toMatch(/plan text/i);
    expect(badPlan.nextAction).toEqual({ action: "snapshot" });

    const withText = parseComputerRequest({ action: "plan", text: "1. Open site\n2. Click go" });
    expect(withText.ok).toBe(true);
    if (!withText.ok) return;
    const fixed = normalizeComputerRequest(withText.request);
    expect(fixed.ok).toBe(true);
    if (!fixed.ok) return;
    expect(fixed.request.plan).toContain("Open site");

    const noUrl = parseComputerRequest({ action: "navigate" });
    expect(noUrl.ok).toBe(true);
    if (!noUrl.ok) return;
    const badNav = normalizeComputerRequest(noUrl.request);
    expect(badNav.ok).toBe(false);

    const markOnly = parseComputerRequest({ action: "click", mark: 4 });
    expect(markOnly.ok).toBe(true);
    if (!markOnly.ok) return;
    const withRef = normalizeComputerRequest(markOnly.request);
    expect(withRef.ok).toBe(true);
    if (!withRef.ok) return;
    expect(withRef.request.ref).toBe("@e4");
  });

  test("nextActionFromStuck prefers alternate click then marks", () => {
    expect(
      nextActionFromStuck({
        repeats: 2,
        alternate: { ref: "e7", mark: 7 },
      }),
    ).toEqual({ action: "click", ref: "@e7", mark: 7 });
    expect(nextActionFromStuck({ repeats: 2, alternate: null })).toEqual({ action: "marks" });
    expect(
      nextActionFromStuck({ repeats: 3, alternate: null, recoveryKind: "scroll" }),
    ).toEqual({ action: "scroll", direction: "down", delta: 480 });
    expect(
      nextActionFromStuck({ repeats: 4, alternate: null, recoveryKind: "keyboard" }),
    ).toEqual({ action: "key", key: "Tab" });
  });

  test("tree stuck fingerprint ignores the snapshot id header", () => {
    const stay = `[text] snapshot sabc page 1/1\n  @e1 button "Stay"\n`;
    const same = `[text] snapshot sxyz page 1/1\n  @e1 button "Stay"\n`;
    const other = `[text] snapshot sabc page 1/1\n  @e1 button "Go"\n`;
    expect(treeStuckFingerprint("http://x", stay)).toBe(treeStuckFingerprint("http://x", same));
    expect(treeStuckFingerprint("http://x", stay)).not.toBe(treeStuckFingerprint("http://x", other));
  });

  test("keeps a mark on the same control after the DOM order changes", () => {
    const before = [
      element({ ref: "e1", role: "button", name: "Delete", selector: "button.delete" }),
      element({ ref: "e2", role: "button", name: "Confirm", selector: "button.confirm" }),
    ];
    const after = [
      element({ ref: "e1", role: "button", name: "Confirm", selector: "button.confirm", x: 10 }),
      element({ ref: "e2", role: "button", name: "Delete", selector: "button.delete", x: 80 }),
    ];
    expect(resolveElement(after, before, "e2")?.name).toBe("Confirm");
  });

  test("maps CSS points through the window chrome and device pixel ratio", () => {
    expect(cssToScreen(100, 80, { deviceScaleFactor: 2 }, { x: 0, y: 36 })).toEqual({
      x: 200,
      y: 196,
    });
  });

  test("shrinks older computer listings and keeps the latest one", () => {
    const messages = [
      {
        role: "tool",
        name: "Computer",
        content: JSON.stringify({ action: "click", elements: [{ ref: "e1" }, { ref: "e2" }] }),
      },
      {
        role: "tool",
        name: "Computer",
        content: JSON.stringify({ action: "screenshot", elements: [{ ref: "e3" }] }),
      },
    ];
    compactOlderComputerResults(messages);
    expect(messages[0]?.content).toContain("elementsOmitted");
    expect(messages[0]?.content).not.toContain("e1");
    expect(messages[1]?.content).toContain("e3");
  });

  test("keeps the last host marks when a later host result has none", () => {
    const host = (body: object) => ({
      role: "tool",
      name: "HostComputer",
      content: JSON.stringify(body),
    });
    const messages = [
      host({ marks: [{ id: 1, name: "Old" }] }),
      host({ marks: [{ id: 2, name: "Search" }] }),
      host({ ok: false, error: "refused" }),
      host({ ok: false, error: "refused again" }),
    ];
    compactOlderComputerResults(messages);
    expect(messages[0]?.content).toContain("marksOmitted");
    expect(messages[1]?.content).toContain('"Search"');
    messages.push(host({ marks: [{ id: 3, name: "Next" }] }));
    compactOlderComputerResults(messages);
    expect(messages[1]?.content).toContain("marksOmitted");
  });

  describe("wrapped computer results", () => {
    const wrap = (body: object | string, extra: object = {}) =>
      JSON.stringify({
        trust: "untrusted_external_data",
        source: "host_screen",
        content: `[UNTRUSTED_EXTERNAL_DATA]\n${typeof body === "string" ? body : JSON.stringify(body)}\n[/UNTRUSTED_EXTERNAL_DATA]`,
        ...extra,
      });
    const inner = (content = "") =>
      (JSON.parse(content).content as string)
        .replace("[UNTRUSTED_EXTERNAL_DATA]\n", "")
        .replace("\n[/UNTRUSTED_EXTERNAL_DATA]", "");
    const host = (body: object | string) => ({
      role: "tool",
      name: "HostComputer",
      content: wrap(body),
    });
    const reading = (id: string, label: string) => ({
      ok: true,
      summary: `Saw ${label}`,
      verified: true,
      observationId: id,
      marks: [{ id: 1, name: label }],
      screenText: `${label} text`,
      telemetry: { totalMs: 400 },
      observation: {
        observationId: id,
        window: { title: "Notepad" },
        redactedBlocks: [{ id: "b0", text: `${label} block` }],
      },
    });

    test("shrinks the body and keeps the untrusted envelope", () => {
      const latest = host(reading("o2", "Second"));
      const before = latest.content;
      const messages = [host(reading("o1", "First")), latest];
      compactOlderComputerResults(messages);
      const outer = JSON.parse(messages[0]?.content ?? "");
      expect(outer.trust).toBe("untrusted_external_data");
      expect(outer.source).toBe("host_screen");
      expect(outer.note).toBeUndefined();
      expect(outer.content.startsWith("[UNTRUSTED_EXTERNAL_DATA]\n")).toBe(true);
      expect(outer.content.endsWith("\n[/UNTRUSTED_EXTERNAL_DATA]")).toBe(true);
      const body = JSON.parse(inner(messages[0]?.content));
      expect(body).toMatchObject({
        summary: "Saw First",
        verified: true,
        frontWindow: "Notepad",
        marksOmitted: 1,
        observationOmitted: true,
      });
      for (const key of ["marks", "screenText", "observation", "telemetry"]) {
        expect(body[key]).toBeUndefined();
      }
      expect(messages[1]?.content).toBe(before);

      const once = messages[0]?.content ?? "";
      compactOlderComputerResults(messages);
      expect(messages[0]?.content).toBe(once);
    });

    test("repairs numbers broken by card redaction in saved history", () => {
      const broken = (id: string) =>
        `{"ok":true,"summary":"paid with [card]","observationId":"${id}","marks":[{"id":1}],` +
        `"at":[card],"observation":{"redactedBlocks":[{"bounds":{"x":350.[card],"y":-[card]}}]}}`;
      const old = {
        role: "tool",
        name: "HostComputer",
        content: wrap(broken("o1"), {
          askUser: true,
          note: "Earlier screen listing omitted. Screenshot again for current marks.",
        }),
      };
      const current = host(broken("o2"));
      const kept = current.content;
      const messages: Array<{ role: string; name: string; content: string }> = [
        old,
        current,
        { role: "tool", name: "HostComputer", content: JSON.stringify({ error: "refused" }) },
      ];
      compactOlderComputerResults(messages);
      const outer = JSON.parse(old.content);
      expect(outer.askUser).toBe(true);
      expect(outer.note).toBeUndefined();
      expect(JSON.parse(inner(old.content))).toMatchObject({
        summary: "paid with [card]",
        at: "[card]",
        marksOmitted: 1,
      });
      expect(current.content).toBe(kept);
    });

    test("keeps earlier text pages of the same screen", () => {
      const page = (text: string) =>
        host({ ok: true, observationId: "o1", screenText: text, observation: reading("o1", "A").observation });
      const messages = [host(reading("o1", "A")), page("page two"), page("page three")];
      compactOlderComputerResults(messages);
      expect(inner(messages[0]?.content)).toContain("A text");
      expect(JSON.parse(inner(messages[1]?.content))).toMatchObject({
        screenText: "page two",
        observationOmitted: true,
      });
      messages.push(host(reading("o2", "B")));
      compactOlderComputerResults(messages);
      expect(inner(messages[1]?.content)).not.toContain("page two");
    });

    test("keeps a text-only reading behind a refusal and bounds unreadable bodies", () => {
      const text = host({ ok: true, screenText: "Invoice 42" });
      const kept = text.content;
      const messages = [
        host("x".repeat(900)),
        text,
        { role: "tool", name: "HostComputer", content: JSON.stringify({ error: "refused" }) },
      ];
      compactOlderComputerResults(messages);
      expect(inner(messages[0]?.content)).toHaveLength(501);
      expect(text.content).toBe(kept);
    });
  });

  test("strips screenshot bytes before a result is shown", () => {
    const shown = presentToolResult({
      ok: true,
      image: { mediaType: "image/jpeg", data: "abc" },
      dataUrl: "data:image/jpeg;base64,abc",
      elements: [{ ref: "e1" }],
    }) as { ok: boolean; image?: unknown; dataUrl?: unknown; elements: unknown[] };
    expect(shown.ok).toBe(true);
    expect(shown.image).toBeUndefined();
    expect(shown.dataUrl).toBeUndefined();
    expect(shown.elements).toHaveLength(1);
  });
});

describe("computer batch", () => {
  test("schema accepts a batch of micro-steps and still requires a single action", () => {
    const json = COMPUTER_PARAMETERS.toJSONSchema() as {
      properties?: {
        action?: { enum?: string[] };
        actions?: {
          maxItems?: number;
          items?: { properties?: { action?: { enum?: string[] } } };
        };
      };
      required?: string[];
    };
    expect(COMPUTER_DESCRIPTION).toContain("Batch up to 5");
    expect(COMPUTER_DESCRIPTION).toContain("@vN");
    expect(COMPUTER_DESCRIPTION).toContain("askUser");
    expect(COMPUTER_DESCRIPTION).toContain("SecureHandoff");
    expect(json.properties?.action?.enum).toContain("click");
    expect(json.properties?.action?.enum).toContain("batch");
    expect(json.required).toContain("action");
    expect(json.required ?? []).not.toContain("actions");
    expect(json.properties?.actions?.maxItems).toBe(5);
    expect(json.properties?.actions?.items?.properties?.action?.enum).toContain("type");
    expect(json.properties?.actions?.items?.properties?.action?.enum).not.toContain("batch");
  });

  test("actions without a top-level action run as a batch", () => {
    const parsed = parseComputerRequest({
      actions: [
        { action: "click", mark: 4 },
        { action: "type", text: "hello" },
        { action: "key", key: "Enter" },
      ],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.request.action).toBe("batch");
    const normalized = normalizeComputerRequest(parsed.request);
    expect(normalized.ok).toBe(true);
    if (!normalized.ok) return;
    expect(normalized.request.actions?.[0]?.ref).toBe("@e4");
    expect(normalized.request.actions?.[1]?.text).toBe("hello");
    expect(normalized.request.actions).toHaveLength(3);
  });

  test("a non-empty actions array overrides a single action", () => {
    const parsed = parseComputerRequest({
      action: "click",
      ref: "@e1",
      actions: [{ action: "navigate", text: "example.com" }],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const normalized = normalizeComputerRequest(parsed.request);
    expect(normalized.ok).toBe(true);
    if (!normalized.ok) return;
    expect(normalized.request.action).toBe("batch");
    expect(normalized.request.actions?.[0]?.url).toBe("https://example.com/");
  });

  test("an empty actions array leaves the single action alone", () => {
    const parsed = parseComputerRequest({ action: "click", ref: "@e1", actions: [] });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const normalized = normalizeComputerRequest(parsed.request);
    expect(normalized.ok).toBe(true);
    if (!normalized.ok) return;
    expect(normalized.request.action).toBe("click");
    expect(normalized.request.ref).toBe("@e1");
  });

  test("normalize rejects an empty batch, a missing step action, and more than 5 steps", () => {
    const empty = parseComputerRequest({ action: "batch" });
    expect(empty.ok).toBe(true);
    if (!empty.ok) return;
    const rejected = normalizeComputerRequest(empty.request);
    expect(rejected.ok).toBe(false);
    if (rejected.ok) return;
    expect(rejected.error).toMatch(/actions/i);

    const missing = normalizeComputerRequest({
      action: "batch",
      actions: [{ text: "hi" } as ComputerStep],
    });
    expect(missing.ok).toBe(false);
    if (missing.ok) return;
    expect(missing.error).toMatch(/actions\[0\]/);

    const tooMany = normalizeComputerRequest({
      action: "batch",
      actions: Array.from({ length: 6 }, () => ({ action: "wait" as const })),
    });
    expect(tooMany.ok).toBe(false);
    if (tooMany.ok) return;
    expect(tooMany.error).toMatch(/5/);

    const parsed = parseComputerRequest({
      action: "batch",
      actions: Array.from({ length: 6 }, () => ({ action: "wait" })),
    });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error).toMatch(/5/);
  });

  test("batch stops on failure, askUser, a dialog, or a missed expect", () => {
    expect(computerBatchStopReason({ action: "click" }, { ok: true, verified: false })).toBeNull();
    expect(
      computerBatchStopReason({ action: "click", expect: "Hello" }, { ok: true, verified: false }),
    ).toBe("expectation missed");
    expect(computerBatchStopReason({ action: "type" }, { ok: false, message: "text is required" })).toBe(
      "text is required",
    );
    expect(computerBatchStopReason({ action: "click" }, { ok: false, askUser: true })).toBe("askUser");
    expect(
      computerBatchStopReason({ action: "click" }, { ok: true, pendingDialog: { type: "confirm" } }),
    ).toBe("pendingDialog");
    expect(computerBatchStopReason({ action: "click" }, { error: "target closed" })).toMatch(/target closed/);
  });

  test("batch stops on a flagged loop, a budget stop, or a missed expect without verified", () => {
    expect(
      computerBatchStopReason(
        { action: "click" },
        { ok: false, blockedSignature: "click|@e1||||||", nextAction: { action: "snapshot" } },
      ),
    ).toMatch(/repeated no-op/);
    expect(
      computerBatchStopReason({ action: "click" }, { stopped: true, budget: "step budget used" }),
    ).toBe("step budget used");
    expect(
      computerBatchStopReason(
        { action: "navigate", expect: "Welcome" },
        { ok: true, expectation: 'Did not see "Welcome".' },
      ),
    ).toBe("expectation missed");
    expect(
      computerBatchStopReason(
        { action: "navigate", expect: "Welcome" },
        { ok: true, verified: true, expectation: 'Saw "Welcome".' },
      ),
    ).toBeNull();
  });

  test("batch root keeps a popup that an earlier step opened", () => {
    const assembled = assembleComputerBatch({
      planned: 2,
      stoppedEarly: false,
      results: [
        { ok: true, action: "click", popupTabId: "tab-2", download: { name: "a.pdf" } },
        { ok: true, action: "type" },
      ],
    });
    expect(assembled.popupTabId).toBe("tab-2");
    expect(assembled.download).toEqual({ name: "a.pdf" });
    const own = assembleComputerBatch({
      planned: 2,
      stoppedEarly: false,
      results: [
        { ok: true, action: "click", popupTabId: "tab-2" },
        { ok: true, action: "click", popupTabId: "tab-3" },
      ],
    });
    expect(own.popupTabId).toBe("tab-3");
  });

  test("batch result keeps only the last screenshot", () => {
    const assembled = assembleComputerBatch({
      planned: 2,
      stoppedEarly: false,
      results: [
        {
          ok: true,
          action: "click",
          outline: "before",
          image: { mediaType: "image/jpeg", data: "FIRST" },
        },
        {
          ok: true,
          action: "type",
          outline: "after",
          image: { mediaType: "image/jpeg", data: "LAST" },
          dataUrl: "data:image/jpeg;base64,LAST",
        },
      ],
    }) as {
      ok: boolean;
      action: string;
      outline?: string;
      image?: { data: string };
      steps: Array<{ action?: string; outline?: string; image?: unknown; dataUrl?: unknown }>;
    };
    expect(assembled.ok).toBe(true);
    expect(assembled.action).toBe("batch");
    expect(assembled.outline).toBe("after");
    expect(assembled.image?.data).toBe("LAST");
    expect(assembled.steps).toHaveLength(2);
    expect(assembled.steps[0]?.image).toBeUndefined();
    expect(assembled.steps[1]?.image).toBeUndefined();
    expect(assembled.steps[1]?.dataUrl).toBeUndefined();
    expect(assembled.steps[0]?.outline).toBe("before");
    expect(assembled.steps[1]?.action).toBe("type");
  });
});
