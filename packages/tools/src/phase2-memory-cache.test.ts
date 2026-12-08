import { describe, expect, test } from "bun:test";
import {
  ActionCache,
  pickDeterminismLevel,
  digestScopedOutline,
  normalizeUrlKey,
} from "./action-cache.ts";
import {
  induceRecipe,
  provenanceFor,
  WorkflowMemory,
  embedText,
  cosine,
  formatRecipesForPrompt,
} from "./workflow-memory.ts";
import { preferDiffOutline, stablePrefixHash, screenshotCrop } from "./token-hygiene.ts";

describe("E1/C2 action cache", () => {
  test("hit skips by key; heal updates step", () => {
    const cache = new ActionCache();
    const digest = digestScopedOutline("button Go @e1");
    const entry = cache.put({
      instruction: "Click Go",
      urlHost: "ex.com",
      urlPath: "/",
      a11yDigest: digest,
      steps: [{ action: "click", query: "Go" }],
      healed: 0,
    });
    const hit = cache.get("Click Go", "https://ex.com/", digest);
    expect(hit?.key).toBe(entry.key);
    expect(pickDeterminismLevel({ cacheHit: true, cacheSteps: 1 })).toBe("cached_act");
    const healed = cache.healStep(entry.key, 0, { action: "click", ref: "@e2" });
    expect(healed?.healed).toBe(1);
    expect(healed?.steps[0]).toEqual({ action: "click", ref: "@e2" });
    expect(normalizeUrlKey("https://EX.com/a/")).toBe("ex.com/a");
  });
});

describe("D1/D2/D4 workflow memory", () => {
  test("induces recipe, retrieves, and blocks page auth", () => {
    const mem = new WorkflowMemory();
    const recipe = induceRecipe({
      domain: "ex.com",
      goal: "Fill Name and Email on contact form",
      steps: [
        { action: "set_field", label: "Name", value: "Ada" },
        { action: "set_field", label: "Email", value: "a@b.c" },
        { action: "click", label: "Submit" },
      ],
      labels: ["Name", "Email"],
    });
    expect(recipe.sentence).toContain("{1}");
    mem.rememberInduced(recipe);
    mem.putSiteCard({
      domain: "ex.com",
      quirks: ["Submit lives in a sticky footer"],
      provenance: provenanceFor("validated_run", "https://ex.com/contact"),
    });
    expect(mem.siteCard("ex.com")?.quirks[0]).toMatch(/sticky/);
    const found = mem.retrieve("ex.com", "fill contact name email", 2);
    expect(found.length).toBeGreaterThan(0);
    expect(formatRecipesForPrompt(found)).toContain("Known recipes");
    const pageProv = provenanceFor("page", "https://ex.com");
    expect(mem.mayAuthorize(pageProv, "purchase")).toBe(false);
    expect(mem.mayAuthorize(provenanceFor("user"), "click")).toBe(true);
    expect(cosine(embedText("a b"), embedText("a b"))).toBeGreaterThan(0.99);
  });
});

describe("E3/E4/E5 token hygiene", () => {
  test("diff-only, prefix hash, crop", () => {
    expect(
      preferDiffOutline({
        explicit: false,
        previousOutline: "a",
        currentOutline: "b",
        diff: "-a\n+b",
      }),
    ).toBe("-a\n+b");
    expect(
      preferDiffOutline({
        explicit: true,
        previousOutline: "a",
        currentOutline: "full",
        diff: "x",
      }),
    ).toBe("full");
    expect(stablePrefixHash("pinned")).toHaveLength(16);
    const crop = screenshotCrop({
      viewport: { width: 1000, height: 800 },
      marks: [{ x: 100, y: 100, width: 40, height: 20 }],
    });
    expect(crop).not.toBeNull();
    expect(crop!.x).toBeLessThan(100);
    expect(screenshotCrop({ viewport: { width: 100, height: 100 }, groundingFailed: true })).toBeNull();
  });
});
