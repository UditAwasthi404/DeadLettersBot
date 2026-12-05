import { describe, expect, test } from "bun:test";
import { desktopAccessibilityPlan, probeAtspi } from "./a11y-desktop.ts";
import {
  AX_TOKEN_BUDGET,
  type AxInput,
  buildSnapshot,
  chooseModality,
  diffOutlines,
  freshInteractive,
  estimateTokens,
  findConsentRef,
  findRefByName,
  fullOutlineText,
  looksLikeConsentWall,
  parseRef,
  readableFromSnapshot,
  searchSnapshot,
} from "./a11y-snapshot.ts";

function node(partial: Partial<AxInput> & Pick<AxInput, "id" | "role">): AxInput {
  return {
    name: "",
    value: "",
    states: [],
    childIds: [],
    ...partial,
  };
}

describe("accessibility snapshots", () => {
  test("assigns @e refs in tree order and compacts an unnamed wrapper", () => {
    const snap = buildSnapshot(
      [
        node({ id: "root", role: "RootWebArea", name: "Page", childIds: ["wrap"] }),
        node({ id: "wrap", role: "generic", childIds: ["btn", "link"] }),
        node({ id: "btn", role: "button", name: "Save", backendNodeId: 4 }),
        node({ id: "link", role: "link", name: "Story", backendNodeId: 5 }),
      ],
      { snapshotId: "sdemo1" },
    );
    expect(snap.outline).toContain('@e1 button "Save"');
    expect(snap.outline).toContain('@e2 link "Story"');
    expect(snap.outline).not.toContain("generic");
    expect(snap.refs.map((ref) => ref.ref)).toEqual(["@e1", "@e2"]);
    expect(findRefByName(snap.refs, "Save")?.backendNodeId).toBe(4);
  });

  test("paginates a large tree inside the token budget", () => {
    const children = Array.from({ length: 80 }, (_, index) => `b${index}`);
    const nodes = [
      node({ id: "root", role: "RootWebArea", name: "List", childIds: children }),
      ...children.map((id, index) =>
        node({ id, role: "button", name: `Item ${index + 1}`, backendNodeId: index + 1 }),
      ),
    ];
    const first = buildSnapshot(nodes, { snapshotId: "sbig", page: 1, tokenBudget: 200 });
    const second = buildSnapshot(nodes, { snapshotId: "sbig", page: 2, tokenBudget: 200 });
    expect(first.truncated).toBe(true);
    expect(first.pages).toBeGreaterThan(1);
    expect(first.tokens).toBeLessThanOrEqual(200 + estimateTokens("[text] snapshot"));
    expect(second.outline).not.toContain('"Item 1"');
    expect(second.outline).toContain("Item");
    expect(first.refs.length).toBe(80);
  });

  test("expands one subtree without renumbering refs", () => {
    const snap = buildSnapshot(
      [
        node({ id: "root", role: "RootWebArea", childIds: ["a", "b"] }),
        node({ id: "a", role: "button", name: "First", backendNodeId: 1 }),
        node({ id: "b", role: "button", name: "Second", backendNodeId: 2 }),
      ],
      { snapshotId: "sexp", expandRef: "@e2" },
    );
    expect(snap.outline).toContain('@e2 button "Second"');
    expect(snap.outline).not.toContain("First");
  });

  test("diffs two outlines and drops the header", () => {
    const before = '[text] snapshot s1 page 1/1\n@e1 button "Send"';
    const after = '[text] snapshot s2 page 1/1\n@e1 button "Send"\nstatictext "Thanks"';
    expect(diffOutlines(before, after)).toBe('+ statictext "Thanks"');
    expect(freshInteractive(diffOutlines(before, after))).toEqual([]);
    expect(freshInteractive('+ @e9 button "Later"\n+ statictext "Thanks"')).toEqual([
      '@e9 button "Later"',
    ]);
    expect(diffOutlines(before, before.replace("s1", "s9"))).toBe("no change");
  });

  test("falls back to a screenshot for a canvas, a visual question, or two misses", () => {
    const canvas = buildSnapshot(
      [
        node({ id: "root", role: "RootWebArea", childIds: ["c"] }),
        node({ id: "c", role: "canvas" }),
      ],
      { signals: { canvas: true } },
    );
    expect(canvas.poor).toBe(true);
    expect(
      chooseModality({ poor: true, poorReason: canvas.poorReason, verifyMisses: 0 }).modality,
    ).toBe("screenshot");
    expect(chooseModality({ poor: false, verifyMisses: 2 }).reason).toBe(
      "verification failed twice",
    );
    expect(chooseModality({ action: "look", poor: false, verifyMisses: 0 }).reason).toBe(
      "model asked to look",
    );
    expect(chooseModality({ poor: false, verifyMisses: 0 })).toEqual({
      modality: "text",
      reason: "accessibility tree",
    });
  });

  test("parses a bare ref and a snapshot-qualified ref", () => {
    expect(parseRef("@e12")).toEqual({ key: "@e12" });
    expect(parseRef("@sdemo1:e3")).toEqual({ snapshotId: "sdemo1", key: "@e3" });
    expect(parseRef("e12")).toBeNull();
    expect(AX_TOKEN_BUDGET).toBeGreaterThan(100);
  });

  test("puts main content before collapsed header/nav chrome", () => {
    const snap = buildSnapshot(
      [
        node({ id: "root", role: "RootWebArea", name: "News", childIds: ["nav", "main"] }),
        node({
          id: "nav",
          role: "navigation",
          name: "Sections",
          childIds: ["n1", "n2", "n3"],
        }),
        node({ id: "n1", role: "link", name: "Home", backendNodeId: 1 }),
        node({ id: "n2", role: "link", name: "Sport", backendNodeId: 2 }),
        node({ id: "n3", role: "link", name: "Weather", backendNodeId: 3 }),
        node({ id: "main", role: "main", name: "Technology", childIds: ["h1", "a1"] }),
        node({ id: "h1", role: "heading", name: "AI chip race heats up" }),
        node({ id: "a1", role: "link", name: "OpenAI launches new model", backendNodeId: 4 }),
      ],
      { snapshotId: "smain", tokenBudget: 200 },
    );
    const body = snap.outline.split("\n").slice(1).join("\n");
    const aiAt = body.indexOf("AI chip race heats up");
    const navAt = body.indexOf("header/nav/footer");
    expect(aiAt).toBeGreaterThanOrEqual(0);
    expect(navAt).toBeGreaterThan(aiAt);
    expect(body.indexOf("Home")).toBe(-1);
  });

  test("finds Nature-style Accept all cookies on a consent wall", () => {
    const snap = buildSnapshot(
      [
        node({ id: "root", role: "RootWebArea", childIds: ["dlg"] }),
        node({ id: "dlg", role: "dialog", name: "Your privacy, your choice", childIds: ["a", "r"] }),
        node({ id: "a", role: "button", name: "Accept all cookies", backendNodeId: 1 }),
        node({ id: "r", role: "button", name: "Reject optional cookies", backendNodeId: 2 }),
      ],
      { snapshotId: "sconsent" },
    );
    expect(looksLikeConsentWall(snap)).toBe(true);
    expect(findConsentRef(snap.refs)?.name).toBe("Accept all cookies");
  });

  test("find and read search the full tree including later pages", () => {
    const children = Array.from({ length: 40 }, (_, index) => `b${index}`);
    const nodes = [
      node({ id: "root", role: "RootWebArea", name: "List", childIds: ["main", ...children] }),
      node({ id: "main", role: "main", childIds: ["story"] }),
      node({ id: "story", role: "heading", name: "Hidden AI briefing" }),
      ...children.map((id, index) =>
        node({ id, role: "link", name: `Nav ${index + 1}`, backendNodeId: index + 1 }),
      ),
    ];
    const snap = buildSnapshot(nodes, { snapshotId: "sfind", page: 1, tokenBudget: 120 });
    expect(snap.truncated).toBe(true);
    const matches = searchSnapshot(snap, { text: "Hidden AI briefing" });
    expect(matches.some((match) => match.name.includes("Hidden AI briefing"))).toBe(true);
    expect(fullOutlineText(snap)).toContain("Hidden AI briefing");
    expect(readableFromSnapshot(snap, "main")).toContain("Hidden AI briefing");
  });
});

describe("desktop accessibility probe", () => {
  test("names UI Automation and AX without calling them on Linux", () => {
    expect(desktopAccessibilityPlan("win32")).toMatchObject({
      api: "UI Automation",
      available: false,
    });
    expect(desktopAccessibilityPlan("darwin")).toMatchObject({ api: "AX", available: false });
  });

  test("reports the live desktop accessibility probe honestly", async () => {
    const probe = await probeAtspi();
    expect(["AT-SPI", "UI Automation", "AX"]).toContain(probe.api);
    expect(probe.reason.length).toBeGreaterThan(0);
  });
});
