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
  perceptionHint,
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
    expect(first.outline).toMatch(/PAGE 1\/\d+, more content below: call snapshot with page=2 or scroll/);
    expect(first.tokens).toBeLessThanOrEqual(200 + estimateTokens("[text] snapshot") + 40);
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
    const homeAt = body.indexOf('link "Home"');
    expect(aiAt).toBeGreaterThanOrEqual(0);
    // Interactive nav links stay visible (not collapsed away).
    expect(homeAt).toBeGreaterThan(aiAt);
    expect(body).toContain('link "Sport"');
    expect(navAt).toBeGreaterThan(homeAt);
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

  test("never treats an invitation's Accept as a consent choice", () => {
    const snap = buildSnapshot(
      [
        node({ id: "root", role: "RootWebArea", childIds: ["dlg"] }),
        node({ id: "dlg", role: "dialog", name: "Invitation", childIds: ["t", "a", "d"] }),
        node({ id: "t", role: "StaticText", name: "Priya invited you to join the Design team" }),
        node({ id: "a", role: "button", name: "Accept", backendNodeId: 1 }),
        node({ id: "d", role: "button", name: "Decline", backendNodeId: 2 }),
      ],
      { snapshotId: "sinvite" },
    );
    expect(findConsentRef(snap.refs)).toBeNull();
    expect(looksLikeConsentWall(snap)).toBe(false);
    expect(perceptionHint(snap)).toBeNull();
  });

  test("picks a generic Accept inside an unnamed cookie banner, not the page's own Accept", () => {
    const paras = Array.from({ length: 40 }, (_, index) => `p${index}`);
    const snap = buildSnapshot(
      [
        node({ id: "root", role: "RootWebArea", childIds: ["main", "banner"] }),
        node({ id: "main", role: "main", childIds: ["join", ...paras] }),
        node({ id: "join", role: "button", name: "Accept", backendNodeId: 1 }),
        ...paras.map((id, index) =>
          node({ id, role: "StaticText", name: `Paragraph ${index} `.padEnd(120, "x") }),
        ),
        node({ id: "banner", role: "generic", childIds: ["msg", "ok"] }),
        node({ id: "msg", role: "StaticText", name: "We use cookies to improve your experience." }),
        node({ id: "ok", role: "button", name: "Accept", backendNodeId: 2 }),
      ],
      { snapshotId: "sbanner" },
    );
    const consent = findConsentRef(snap.refs);
    expect(consent?.backendNodeId).toBe(2);
    expect(looksLikeConsentWall(snap)).toBe(true);
    expect(perceptionHint(snap)).toContain(`Click ${consent?.ref} "Accept"`);
  });

  test("a footer privacy or cookie-policy link is not a consent wall", () => {
    const snap = buildSnapshot(
      [
        node({ id: "root", role: "RootWebArea", childIds: ["main", "foot", "policy"] }),
        node({ id: "main", role: "main", childIds: ["t", "a"] }),
        node({ id: "t", role: "StaticText", name: "Priya invited you to join the Design team" }),
        node({ id: "a", role: "button", name: "Accept", backendNodeId: 1 }),
        node({ id: "foot", role: "contentinfo", childIds: ["choices"] }),
        node({ id: "choices", role: "link", name: "Your Privacy Choices", backendNodeId: 2 }),
        node({ id: "policy", role: "link", name: "Cookie policy", backendNodeId: 3 }),
      ],
      { snapshotId: "sfooter" },
    );
    expect(findConsentRef(snap.refs)).toBeNull();
    expect(looksLikeConsentWall(snap)).toBe(false);
  });

  test("finds Accept all on a short consent page without any wrapper", () => {
    const snap = buildSnapshot(
      [
        node({ id: "root", role: "RootWebArea", childIds: ["h", "t", "r", "a"] }),
        node({ id: "h", role: "heading", name: "Before you continue to Google" }),
        node({
          id: "t",
          role: "StaticText",
          name: "We use cookies and data to deliver and maintain Google services",
        }),
        node({ id: "r", role: "button", name: "Reject all", backendNodeId: 1 }),
        node({ id: "a", role: "button", name: "Accept all", backendNodeId: 2 }),
      ],
      { snapshotId: "sgoogle" },
    );
    expect(findConsentRef(snap.refs)?.name).toBe("Accept all");
  });

  test("an empty tree hints at the screenshot instead of stopping", () => {
    const snap = buildSnapshot([], { snapshotId: "sempty" });
    expect(snap.poor).toBe(true);
    const hint = perceptionHint(snap) ?? "";
    expect(hint).toContain("screenshot");
    expect(hint).toContain("Do not stop");
  });

  test("keeps header search and sign-in on page 1 under a long article", () => {
    const stories = Array.from({ length: 60 }, (_, index) => `s${index}`);
    const snap = buildSnapshot(
      [
        node({ id: "root", role: "RootWebArea", childIds: ["banner", "main", "footer"] }),
        node({ id: "banner", role: "banner", childIds: ["home", "search", "signin"] }),
        node({ id: "home", role: "link", name: "Daily home", backendNodeId: 1 }),
        node({ id: "search", role: "searchbox", name: "Search", backendNodeId: 2 }),
        node({ id: "signin", role: "button", name: "Sign in", backendNodeId: 3 }),
        node({ id: "main", role: "main", childIds: ["h1", ...stories] }),
        node({ id: "h1", role: "heading", name: "Election results live" }),
        ...stories.map((id, index) =>
          node({
            id,
            role: "link",
            name: `Related story number ${index + 1}`,
            backendNodeId: 100 + index,
          }),
        ),
        node({ id: "footer", role: "contentinfo", childIds: ["terms"] }),
        node({ id: "terms", role: "link", name: "Terms of use", backendNodeId: 4 }),
      ],
      { snapshotId: "stopchrome", tokenBudget: 200 },
    );
    expect(snap.pages).toBeGreaterThan(1);
    const page1 = snap.outline;
    const headAt = page1.indexOf("Election results live");
    expect(headAt).toBeGreaterThanOrEqual(0);
    expect(page1).toContain('searchbox "Search"');
    expect(page1.indexOf('button "Sign in"')).toBeGreaterThan(headAt);
    expect(page1).not.toContain("Terms of use");
    const line = page1.split("\n").find((text) => text.includes('button "Sign in"')) ?? "";
    const ref = line.trim().split(" ")[0];
    expect(snap.refs.find((item) => item.ref === ref)?.backendNodeId).toBe(3);
  });

  test("lifts only a slice of a mega-menu onto page 1, search box first", () => {
    const menu = Array.from({ length: 50 }, (_, index) => `m${index}`);
    const stories = Array.from({ length: 40 }, (_, index) => `s${index}`);
    const snap = buildSnapshot(
      [
        node({ id: "root", role: "RootWebArea", childIds: ["nav", "main"] }),
        node({ id: "nav", role: "navigation", childIds: [...menu, "find"] }),
        ...menu.map((id, index) =>
          node({ id, role: "link", name: `Department ${index + 1}`, backendNodeId: index + 1 }),
        ),
        node({ id: "find", role: "searchbox", name: "Search products", backendNodeId: 99 }),
        node({ id: "main", role: "main", childIds: ["h1", ...stories] }),
        node({ id: "h1", role: "heading", name: "Today's deals" }),
        ...stories.map((id, index) =>
          node({ id, role: "link", name: `Deal ${index + 1}`, backendNodeId: 100 + index }),
        ),
      ],
      { snapshotId: "smega", tokenBudget: 200 },
    );
    const page1 = snap.outline;
    expect(page1).toContain("Today's deals");
    expect(page1).toContain('searchbox "Search products"');
    expect(page1).not.toContain('"Department 50"');
    expect(fullOutlineText(snap)).toContain('"Department 50"');
  });

  test("keeps main content first when an iframe adds a second document root", () => {
    const snap = buildSnapshot(
      [
        node({ id: "root", role: "RootWebArea", name: "Shop", childIds: ["nav", "main"] }),
        node({ id: "nav", role: "navigation", name: "Departments", childIds: ["n1"] }),
        node({ id: "n1", role: "link", name: "Garden", backendNodeId: 1 }),
        node({ id: "main", role: "main", childIds: ["h1", "buy"] }),
        node({ id: "h1", role: "heading", name: "Cordless mower" }),
        node({ id: "buy", role: "button", name: "Add to basket", backendNodeId: 2 }),
        node({
          id: "f1:root",
          role: "RootWebArea",
          name: "Reviews",
          childIds: ["f1:more"],
          frameIndex: 1,
        }),
        node({
          id: "f1:more",
          role: "button",
          name: "More reviews",
          backendNodeId: 1,
          frameIndex: 1,
        }),
      ],
      { snapshotId: "sframes" },
    );
    const body = snap.outline.split("\n").slice(1).join("\n");
    expect(body.indexOf("Cordless mower")).toBeGreaterThanOrEqual(0);
    expect(body.indexOf("Cordless mower")).toBeLessThan(body.indexOf('link "Garden"'));
    expect(snap.refs.find((ref) => ref.name === "More reviews")?.frameIndex).toBe(1);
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
