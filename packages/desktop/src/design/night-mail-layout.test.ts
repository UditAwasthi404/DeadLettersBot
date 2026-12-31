import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(join(here, file), "utf8");

type Rule = { scope: string; selectors: string[]; declarations: Map<string, string> };

function splitSelectors(head: string): string[] {
  const selectors: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of head) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      selectors.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  selectors.push(current);
  return selectors.map((selector) => selector.trim().replace(/\s+/g, " "));
}

function parseCss(source: string, scope = ""): Rule[] {
  const rules: Rule[] = [];
  let index = 0;
  while (index < source.length) {
    const open = source.indexOf("{", index);
    if (open === -1) {
      if (source.slice(index).trim()) throw new Error(`unexpected CSS: ${source.slice(index)}`);
      break;
    }
    let depth = 1;
    let close = open + 1;
    while (close < source.length && depth > 0) {
      if (source[close] === "{") depth += 1;
      if (source[close] === "}") depth -= 1;
      close += 1;
    }
    if (depth !== 0) throw new Error("unbalanced CSS");
    const head = source.slice(index, open).trim();
    const body = source.slice(open + 1, close - 1);
    if (head.startsWith("@")) {
      rules.push(...parseCss(body, head.replace(/\s+/g, " ")));
    } else {
      const declarations = new Map<string, string>();
      for (const declaration of body.split(";")) {
        const text = declaration.trim();
        if (!text) continue;
        const colon = text.indexOf(":");
        declarations.set(
          text.slice(0, colon).trim(),
          text
            .slice(colon + 1)
            .trim()
            .replace(/\s+/g, " "),
        );
      }
      rules.push({ scope, selectors: splitSelectors(head), declarations });
    }
    index = close;
  }
  return rules;
}

const PREVIEW = ':root[data-theme-preview="night-mail"]';
const INSPECTOR_OVERLAY = "@media (width < 1200px)";
const NAV_COLLAPSE = "@media (width < 960px)";
const REDUCED_MOTION = "@media (prefers-reduced-motion: reduce)";

const raw = read("night-mail-layout.css").replace(/\/\*[\s\S]*?\*\//g, "");
const imports = [...raw.matchAll(/@import\s+([^;]+);/g)].map((match) => match[1]?.trim());
const rules = parseCss(raw.replace(/@import\s+[^;]+;/g, ""));

function declarationsFor(selector: string, scope = ""): Map<string, string> {
  const matches = rules.filter((rule) => rule.scope === scope && rule.selectors.includes(selector));
  if (!matches.length) throw new Error(`missing ${selector} in ${scope || "base"}`);
  const merged = new Map<string, string>();
  for (const rule of matches) {
    for (const [name, value] of rule.declarations) merged.set(name, value);
  }
  return merged;
}

function scoped(selector: string): string {
  return `${PREVIEW} ${selector}`;
}

const base = declarationsFor(PREVIEW);

describe("night mail preview layout scope", () => {
  test("keeps every rule inside the night-mail preview", () => {
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      for (const selector of rule.selectors) {
        expect(selector.startsWith(PREVIEW)).toBe(true);
      }
    }
  });

  test("only pulls in the scoped night-mail tokens", () => {
    expect(imports).toEqual(['"./night-mail-tokens.css"']);
  });

  test("leaves the default geometry and live shell untouched", () => {
    const dlb = parseCss(read("dlb-tokens.css").replace(/\/\*[\s\S]*?\*\//g, ""));
    const shared = dlb.find((rule) => rule.selectors.includes(":root"))?.declarations;
    expect(shared?.get("--dlb-sidebar")).toBe("280px");
    expect(shared?.get("--dlb-composer-max")).toBe("768px");
    expect(shared?.get("--dlb-inspector")).toBe("320px");

    for (const file of ["dlb-layout.css", "dlb-theme.css", "tokens.css"]) {
      expect(read(file)).not.toContain("night-mail");
    }
  });

  test("uses the scoped paper light and night mail dark palettes", () => {
    expect(raw).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    for (const rule of rules) {
      for (const selector of rule.selectors) expect(selector).not.toContain("data-theme=");
      expect(rule.declarations.has("--night-mail-bg")).toBe(false);
    }
    const tokens = read("night-mail-tokens.css");
    expect(tokens).toContain(`${PREVIEW}:not([data-theme="light"])`);
    expect(tokens).toContain(`${PREVIEW}[data-theme="light"]`);
    expect(declarationsFor(scoped(".app-shell :focus-visible")).get("outline-color")).toBe(
      "var(--night-mail-focus)",
    );
  });
});

describe("night mail preview geometry", () => {
  test("defines the rail, measure and inspector widths", () => {
    expect(base.get("--night-mail-rail")).toBe("240px");
    expect(base.get("--night-mail-measure")).toBe("720px");
    expect(base.get("--night-mail-inspector")).toBe("360px");

    const body = declarationsFor(scoped(".app-shell .sp-body"));
    expect(body.get("--left-w")).toBe("var(--night-mail-rail)");
    expect(body.get("--right-w")).toBe("var(--night-mail-inspector)");
    expect(body.get("grid-template-columns")).toBe("var(--left-w) minmax(0, 1fr) var(--right-w)");

    const shell = declarationsFor(scoped(".app-shell"));
    expect(shell.get("--composer-max")).toBe("var(--night-mail-measure)");
    const message = declarationsFor(scoped(".messages.sp-scroll > .message"));
    expect(message.get("max-width")).toBe("var(--night-mail-measure)");
  });

  test("keeps a closed inspector closed", () => {
    const body = declarationsFor(scoped(".app-shell.is-right-collapsed .sp-body"));
    expect(body.get("grid-template-columns")).toBe("var(--left-w) minmax(0, 1fr)");
  });

  test("rounds controls to 8px and the composer to 16px", () => {
    expect(base.get("--night-mail-radius-control")).toBe("8px");
    expect(base.get("--night-mail-radius-composer")).toBe("16px");

    const controls = rules.find(
      (rule) =>
        rule.scope === "" && rule.selectors.some((selector) => /:is\(\s*button/.test(selector)),
    );
    expect(controls?.declarations.get("border-radius")).toBe(
      "var(--night-mail-radius-control) !important",
    );
    for (const selector of [".composer", ".composer.is-multiline"]) {
      const composer = declarationsFor(scoped(selector));
      expect(composer.get("border-radius")).toBe("var(--night-mail-radius-composer) !important");
      expect(composer.get("max-width")).toBe("var(--night-mail-measure)");
    }
  });
});

describe("night mail preview breakpoints", () => {
  test("overlays the inspector below 1200px", () => {
    const body = declarationsFor(scoped(".app-shell.is-right-open .sp-body"), INSPECTOR_OVERLAY);
    expect(body.get("grid-template-columns")).toBe("var(--left-w) minmax(0, 1fr)");

    const inspector = declarationsFor(scoped(".app-shell .sp-right"), INSPECTOR_OVERLAY);
    expect(inspector.get("position")).toBe("absolute");
    expect(inspector.get("right")).toBe("0");
    expect(inspector.get("width")).toBe("min(var(--night-mail-inspector), 100%)");
    expect(inspector.has("display")).toBe(false);
  });

  test("keeps the header and composer clear of the overlaid inspector", () => {
    const inspector = declarationsFor(scoped(".app-shell .sp-right"), INSPECTOR_OVERLAY);
    expect(inspector.get("top")).toBe("var(--night-mail-overlay-top, 56px)");
    const body = declarationsFor(
      scoped(".app-shell.is-right-open .sp-body:has(.composer-dock)"),
      INSPECTOR_OVERLAY,
    );
    expect(Number.parseInt(body.get("--night-mail-overlay-bottom") ?? "", 10)).toBeGreaterThan(0);
  });

  test("collapses navigation to a rail below 960px", () => {
    const body = declarationsFor(scoped(".app-shell .sp-body"), NAV_COLLAPSE);
    expect(body.get("--left-w")).toBe("var(--night-mail-rail-compact)");
    const compact = Number.parseInt(base.get("--night-mail-rail-compact") ?? "", 10);
    expect(compact).toBeGreaterThan(0);
    expect(compact).toBeLessThan(240);
  });

  test("can open the collapsed navigation as a drawer", () => {
    const drawer = rules.find(
      (rule) =>
        rule.scope === NAV_COLLAPSE &&
        rule.selectors.some((selector) => selector.includes('[data-night-mail-nav="open"]')) &&
        rule.declarations.get("position") === "absolute",
    );
    expect(drawer?.declarations.get("width")).toBe("min(var(--night-mail-rail), 100%)");
  });
});

describe("night mail preview motion", () => {
  test("uses one 140-180ms transition for the inspector and focus", () => {
    const duration = base.get("--night-mail-motion") ?? "";
    expect(duration).toMatch(/^\d+ms$/);
    const ms = Number.parseInt(duration, 10);
    expect(ms).toBeGreaterThanOrEqual(140);
    expect(ms).toBeLessThanOrEqual(180);

    const inspector = declarationsFor(scoped(".app-shell .sp-right")).get("transition");
    expect(inspector).toContain("var(--night-mail-motion)");
    const composer = declarationsFor(scoped(".composer")).get("transition");
    expect(composer).toContain("var(--night-mail-motion)");
    const focus = rules.find((rule) =>
      rule.declarations.get("transition")?.includes("outline-color"),
    );
    expect(focus?.declarations.get("transition")).toContain("var(--night-mail-motion)");
  });

  test("disables that transition for reduced motion", () => {
    expect(declarationsFor(PREVIEW, REDUCED_MOTION).get("--night-mail-motion")).toBe("0ms");
    for (const selector of [".app-shell .sp-body", ".app-shell .sp-right", ".composer"]) {
      expect(declarationsFor(scoped(selector), REDUCED_MOTION).get("transition")).toBe(
        "none !important",
      );
    }
    const controls = rules.find(
      (rule) =>
        rule.scope === REDUCED_MOTION &&
        rule.selectors.some((selector) => selector.includes("button")),
    );
    expect(controls?.declarations.get("transition")).toBe("none !important");
  });
});
