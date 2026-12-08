/** Visual grounding: pure @vN selection, plus an optional Chromium check of the gate. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Browser, chromium } from "playwright";
import { BrowserSession } from "./browser-tools.ts";
import {
  VISUAL_GROUNDING_HINT,
  type VisualHit,
  acceptVisualHit,
  matchVisualTarget,
  parseVisualRef,
  selectVisualTargets,
  treeNeedsVisualFallback,
  visualElementsForModel,
  visualGroundingEnabled,
  visualMarkRef,
  visualTargetsToMarks,
} from "./visual-grounding.ts";

function hit(partial: Partial<VisualHit> & Pick<VisualHit, "x" | "y" | "width" | "height">): VisualHit {
  return {
    tag: "button",
    role: "button",
    name: "",
    inputType: "",
    href: false,
    onclick: false,
    contentEditable: false,
    disabled: false,
    ...partial,
  };
}

describe("visual grounding helpers", () => {
  test("stays off unless the flag or AGENTOS_VISUAL_GROUNDING=1 is set", () => {
    expect(visualGroundingEnabled(undefined, undefined)).toBe(false);
    expect(visualGroundingEnabled(false, undefined)).toBe(false);
    expect(visualGroundingEnabled(undefined, "0")).toBe(false);
    expect(visualGroundingEnabled(undefined, "true")).toBe(false);
    expect(visualGroundingEnabled(true, undefined)).toBe(true);
    expect(visualGroundingEnabled(undefined, "1")).toBe(true);
    expect(visualGroundingEnabled(false, "1")).toBe(true);
  });

  test("runs only when the tree is poor or has no refs", () => {
    expect(treeNeedsVisualFallback({ poor: true, refCount: 4 })).toBe(true);
    expect(treeNeedsVisualFallback({ poor: false, refCount: 0 })).toBe(true);
    expect(treeNeedsVisualFallback({ poor: false, refCount: 2 })).toBe(false);
  });

  test("parses @vN and leaves accessibility refs alone", () => {
    expect(parseVisualRef("@v2")).toEqual({ key: "@v2", index: 2 });
    expect(parseVisualRef("  @V12 ")).toEqual({ key: "@v12", index: 12 });
    expect(parseVisualRef("@e2")).toBeNull();
    expect(parseVisualRef("@v0")).toBeNull();
    expect(parseVisualRef("@v101")).toBeNull();
    expect(visualMarkRef(4)).toBe("@v4");
    expect(visualMarkRef(0)).toBeUndefined();
    expect(visualMarkRef(1.5)).toBeUndefined();
  });

  test("keeps interactive hits and drops landmarks, hidden inputs, and tiny boxes", () => {
    expect(acceptVisualHit(hit({ x: 0, y: 0, width: 20, height: 20, tag: "button" }))).toBe(true);
    expect(
      acceptVisualHit(
        hit({
          x: 0,
          y: 0,
          width: 20,
          height: 20,
          tag: "div",
          role: "presentation",
          onclick: true,
        }),
      ),
    ).toBe(true);
    expect(
      acceptVisualHit(
        hit({
          x: 0,
          y: 0,
          width: 80,
          height: 24,
          tag: "div",
          role: "textbox",
          contentEditable: true,
        }),
      ),
    ).toBe(true);
    expect(
      acceptVisualHit(hit({ x: 0, y: 0, width: 40, height: 16, tag: "a", role: "link", href: true })),
    ).toBe(true);
    expect(
      acceptVisualHit(
        hit({ x: 0, y: 0, width: 200, height: 40, tag: "nav", role: "navigation", name: "Site" }),
      ),
    ).toBe(false);
    expect(
      acceptVisualHit(
        hit({ x: 0, y: 0, width: 20, height: 20, tag: "input", role: "textbox", inputType: "hidden" }),
      ),
    ).toBe(false);
    expect(acceptVisualHit(hit({ x: 0, y: 0, width: 2, height: 2 }))).toBe(false);
  });

  test("assigns @vN in reading order, drops nested wrappers, and skips a11y boxes", () => {
    const targets = selectVisualTargets([
      hit({ x: 0, y: 0, width: 200, height: 80, tag: "div", role: "button", name: "Wrap" }),
      hit({ x: 10, y: 10, width: 40, height: 20, name: "Go" }),
      hit({ x: 80, y: 12, width: 36, height: 18, name: "Next" }),
    ]);
    expect(targets.map((target) => target.ref)).toEqual(["@v1", "@v2"]);
    expect(targets.map((target) => target.name)).toEqual(["Go", "Next"]);
    expect(visualTargetsToMarks(targets).map((box) => box.ref)).toEqual(["@v1", "@v2"]);
    const elements = visualElementsForModel(targets);
    expect(elements[0]).toMatchObject({ ref: "@v1", mark: 1, name: "Go", x: 30, y: 20 });

    const missed = selectVisualTargets(
      [
        hit({ x: 10, y: 10, width: 40, height: 20, name: "Go" }),
        hit({ x: 80, y: 12, width: 36, height: 18, name: "Next" }),
      ],
      [{ x: 0, y: 0, width: 60, height: 40 }],
    );
    expect(missed.map((target) => target.name)).toEqual(["Next"]);
    expect(missed[0]?.ref).toBe("@v1");
  });

  test("caps marks at 40", () => {
    const hits = Array.from({ length: 45 }, (_, index) =>
      hit({ x: index * 10, y: 0, width: 8, height: 8, name: `n${index}` }),
    );
    const targets = selectVisualTargets(hits);
    expect(targets).toHaveLength(40);
    expect(targets[39]?.ref).toBe("@v40");
  });

  test("finds a painted target again after the page scrolls, or reports it gone", () => {
    const play = { tag: "div", role: "presentation", onclick: true, name: "Play" } as const;
    const [target] = selectVisualTargets([hit({ x: 10, y: 300, width: 100, height: 40, ...play })]);
    if (!target) throw new Error("no target");
    const moved = matchVisualTarget(target, [
      hit({ x: 10, y: 500, width: 100, height: 40, ...play, name: "Pause" }),
      hit({ x: 10, y: 150, width: 100, height: 40, ...play }),
    ]);
    expect(moved).toEqual({ x: 10, y: 150, width: 100, height: 40 });
    expect(
      matchVisualTarget(target, [hit({ x: 10, y: 300, width: 100, height: 40, ...play, name: "Pause" })]),
    ).toBeNull();
  });
});

async function launchable(): Promise<boolean> {
  try {
    const browser = await chromium.launch({ headless: true });
    await browser.close();
    return true;
  } catch {
    return false;
  }
}

const ready = await launchable();

const POOR_PAGE = `<!doctype html><html><head><title>Game</title></head><body>
<canvas id="board" width="240" height="80"></canvas>
<div id="play" role="presentation" aria-hidden="true" onclick="this.dataset.hit='1'"
  style="display:inline-block;width:140px;height:80px;margin:16px">Play</div>
</body></html>`;

const HEALTHY_PAGE = `<!doctype html><html><head><title>Form</title></head><body>
<button id="save">Save</button>
</body></html>`;

const SCROLL_POOR_PAGE = `<!doctype html><html><head><title>Game</title></head><body style="margin:0">
<canvas id="board" width="240" height="80"></canvas>
<div style="height:200px"></div>
<div id="play" role="presentation" aria-hidden="true" onclick="this.dataset.hit='1'"
  style="display:inline-block;width:140px;height:60px">Play</div>
<div style="height:2000px"></div>
</body></html>`;

describe.skipIf(!ready)("visual grounding fallback", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  async function open(html: string, visualGrounding?: boolean) {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.setContent(html);
    const session = new BrowserSession({
      maxSteps: 30,
      ...(visualGrounding ? { visualGrounding: true } : {}),
    });
    await session.attachPageForTests(page);
    return { page, session };
  }

  test(
    "gate off leaves a poor canvas snapshot without visual marks",
    async () => {
      const previous = process.env.AGENTOS_VISUAL_GROUNDING;
      delete process.env.AGENTOS_VISUAL_GROUNDING;
      const { page, session } = await open(POOR_PAGE);
      try {
        const result = (await session.computer({ action: "snapshot" })) as {
          poor?: boolean;
          hint?: string;
          elements?: unknown;
        };
        expect(result.poor).toBe(true);
        expect(result.hint ?? "").not.toContain(VISUAL_GROUNDING_HINT);
        expect(result.elements).toBeUndefined();
      } finally {
        if (previous === undefined) delete process.env.AGENTOS_VISUAL_GROUNDING;
        else process.env.AGENTOS_VISUAL_GROUNDING = previous;
        await page.close();
      }
    },
    60_000,
  );

  test(
    "gate on ignores a healthy tree",
    async () => {
      const { page, session } = await open(HEALTHY_PAGE, true);
      try {
        const result = (await session.computer({ action: "snapshot" })) as {
          poor?: boolean;
          modality?: string;
          hint?: string;
          elements?: unknown;
        };
        expect(result.poor).not.toBe(true);
        expect(result.modality).toBe("text");
        expect(result.hint ?? "").not.toContain(VISUAL_GROUNDING_HINT);
        expect(result.elements).toBeUndefined();
        const stale = (await session.computer({ action: "click", ref: "@v1" })) as { error?: string };
        expect(stale.error ?? "").toMatch(/STALE_REF/);
      } finally {
        await page.close();
      }
    },
    60_000,
  );

  test(
    "gate on paints @v marks and click/mark/coordinates hit the control a11y missed",
    async () => {
      const { page, session } = await open(POOR_PAGE, true);
      try {
        const result = (await session.computer({ action: "snapshot" })) as {
          poor?: boolean;
          modality?: string;
          hint?: string;
          marks?: number;
          elements?: Array<{ ref: string; mark: number; name: string; x: number; y: number }>;
          image?: { data?: string };
          outline?: string;
        };
        if (result.poor !== true) {
          throw new Error(`expected a poor tree, got ${result.outline ?? ""}`);
        }
        expect(result.modality).toBe("screenshot");
        expect(result.hint ?? "").toContain(VISUAL_GROUNDING_HINT);
        expect(result.marks ?? 0).toBeGreaterThan(0);
        expect(result.image?.data?.length ?? 0).toBeGreaterThan(20);
        const play = result.elements?.find((element) => element.name === "Play");
        expect(play?.ref).toMatch(/^@v\d+$/);
        if (!play) return;

        const byRef = (await session.computer({ action: "click", ref: play.ref })) as { error?: string };
        expect(byRef.error).toBeUndefined();
        expect(await page.evaluate(() => document.getElementById("play")?.dataset.hit)).toBe("1");

        await page.evaluate(() => {
          const node = document.getElementById("play");
          if (node) delete node.dataset.hit;
        });
        const byMark = (await session.computer({ action: "click", mark: play.mark })) as { error?: string };
        expect(byMark.error).toBeUndefined();
        expect(await page.evaluate(() => document.getElementById("play")?.dataset.hit)).toBe("1");

        await page.evaluate(() => {
          const node = document.getElementById("play");
          if (node) delete node.dataset.hit;
        });
        const byPoint = (await session.computer({ action: "click", x: play.x, y: play.y })) as {
          error?: string;
        };
        expect(byPoint.error).toBeUndefined();
        expect(await page.evaluate(() => document.getElementById("play")?.dataset.hit)).toBe("1");

        const missing = (await session.computer({ action: "click", ref: "@v99" })) as { error?: string };
        expect(missing.error ?? "").toMatch(/STALE_REF/);
      } finally {
        await page.close();
      }
    },
    60_000,
  );

  test(
    "@v click follows the control after the page scrolls, and look keeps the marks",
    async () => {
      const { page, session } = await open(SCROLL_POOR_PAGE, true);
      try {
        const result = (await session.computer({ action: "snapshot" })) as {
          poor?: boolean;
          elements?: Array<{ ref: string; name: string }>;
        };
        expect(result.poor).toBe(true);
        const play = result.elements?.find((element) => element.name === "Play");
        if (!play) throw new Error("no Play mark");

        const look = (await session.computer({ action: "look" })) as { marks?: number };
        expect(look.marks ?? 0).toBeGreaterThan(0);

        await page.evaluate(() => window.scrollBy(0, 150));
        const clicked = (await session.computer({ action: "click", ref: play.ref })) as {
          error?: string;
        };
        expect(clicked.error).toBeUndefined();
        expect(await page.evaluate(() => document.getElementById("play")?.dataset.hit)).toBe("1");

        await page.evaluate(() => window.scrollBy(0, 1200));
        const gone = (await session.computer({ action: "click", ref: play.ref })) as {
          error?: string;
        };
        expect(gone.error ?? "").toMatch(/STALE_REF/);
      } finally {
        await page.close();
      }
    },
    60_000,
  );
});
