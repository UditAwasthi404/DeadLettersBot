import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BRAND_THEMES, DEFAULT_BRAND_THEME } from "./brand-themes.ts";

const here = dirname(fileURLToPath(import.meta.url));

type Rule = { selectors: string[]; tokens: Map<string, string> };

function parseRules(file: string): Rule[] {
  const css = readFileSync(join(here, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: Rule[] = [];
  const leftover = css.replace(/([^{}]+)\{([^{}]*)\}/g, (_, head: string, body: string) => {
    const tokens = new Map<string, string>();
    for (const declaration of body.split(";")) {
      const text = declaration.trim();
      if (!text) continue;
      const colon = text.indexOf(":");
      tokens.set(text.slice(0, colon).trim(), text.slice(colon + 1).trim());
    }
    rules.push({ selectors: head.split(",").map((selector) => selector.trim()), tokens });
    return "";
  });
  if (leftover.trim()) throw new Error(`unexpected CSS in ${file}: ${leftover.trim()}`);
  return rules;
}

function ruleFor(rules: Rule[], selector: string): Rule {
  const rule = rules.find((candidate) => candidate.selectors.includes(selector));
  if (!rule) throw new Error(`missing ${selector}`);
  return rule;
}

function tokensFor(rules: Rule[], selector: string): Map<string, string> {
  const merged = new Map<string, string>();
  for (const rule of rules) {
    if (!rule.selectors.includes(selector)) continue;
    for (const [name, value] of rule.tokens) merged.set(name, value);
  }
  return merged;
}

const dlb = parseRules("dlb-tokens.css");
const nightMail = parseRules("night-mail-tokens.css");

const shared = ruleFor(dlb, ":root").tokens;
const dark = ruleFor(dlb, ':root[data-theme="dark"]').tokens;
const light = ruleFor(dlb, ':root[data-theme="light"]').tokens;

const PREVIEW = ':root[data-theme-preview="night-mail"]';
const preview = tokensFor(nightMail, PREVIEW);
const previewDark = tokensFor(nightMail, `${PREVIEW}:not([data-theme="light"])`);
const previewLight = tokensFor(nightMail, `${PREVIEW}[data-theme="light"]`);

const GEOMETRY: Record<string, string> = {
  "--dlb-radius-sm": "10px",
  "--dlb-radius-md": "14px",
  "--dlb-radius-lg": "16px",
  "--dlb-radius-xl": "18px",
  "--dlb-radius-pill": "999px",
  "--dlb-space-1": "4px",
  "--dlb-space-2": "8px",
  "--dlb-space-3": "12px",
  "--dlb-space-4": "16px",
  "--dlb-space-5": "24px",
  "--dlb-space-6": "32px",
  "--dlb-space-7": "48px",
  "--dlb-sidebar": "280px",
  "--dlb-inspector": "320px",
  "--dlb-composer-max": "768px",
};

describe("shared dlb geometry", () => {
  test("lives on :root for both light and dark", () => {
    for (const [name, value] of Object.entries(GEOMETRY)) {
      expect(shared.get(name)).toBe(value);
      expect(dark.has(name)).toBe(false);
      expect(light.has(name)).toBe(false);
    }
  });

  test("leaves no spacing or radius tokens in the dark-only block", () => {
    const stranded = [...dark.keys()].filter((name) => /^--dlb-(space|radius)-/.test(name));
    expect(stranded).toEqual([]);
  });

  test("keeps the current default colors", () => {
    expect(dark.get("--dlb-bg")).toBe("#111111");
    expect(dark.get("--dlb-text")).toBe("#f2f2f2");
    expect(dark.get("--dlb-accent")).toBe("#e8e8e8");
    expect(light.get("--dlb-bg")).toBe("#f4f4f2");
    expect(light.get("--dlb-text")).toBe("#161616");
    expect(light.get("--dlb-accent")).toBe("#161616");
    expect(shared.has("--dlb-font")).toBe(true);
  });
});

describe("night mail preview tokens", () => {
  test("are all scoped to the night-mail preview", () => {
    expect(nightMail.length).toBeGreaterThan(0);
    for (const rule of nightMail) {
      for (const selector of rule.selectors) {
        expect(selector.startsWith(PREVIEW)).toBe(true);
      }
      for (const name of rule.tokens.keys()) {
        expect(name.startsWith("--")).toBe(true);
      }
    }
  });

  test("do not leak into the default tokens or brand list", () => {
    for (const rule of dlb) {
      expect(rule.selectors.some((selector) => selector.includes("night-mail"))).toBe(false);
      expect([...rule.tokens.keys()].some((name) => name.startsWith("--night-mail-"))).toBe(false);
    }
    expect(DEFAULT_BRAND_THEME).toBe("deadletter");
    expect(BRAND_THEMES.map((theme) => theme.id as string)).not.toContain("night-mail");
  });

  test("define the dark palette", () => {
    expect(Object.fromEntries(previewDark)).toMatchObject({
      "--night-mail-bg": "#0d1016",
      "--night-mail-surface": "#141922",
      "--night-mail-raised": "#1d2430",
      "--night-mail-text": "#f5f2eb",
      "--night-mail-text-secondary": "#b1bacc",
      "--night-mail-signal": "#91b9ff",
      "--night-mail-signal-ink": "#0d1016",
      "--night-mail-verified": "#79dbb1",
      "--night-mail-awaiting": "#ffd080",
      "--night-mail-stop": "#ff8d86",
      "--dlb-bg": "var(--night-mail-bg)",
    });
  });

  test("define the paper light palette", () => {
    expect(Object.fromEntries(previewLight)).toMatchObject({
      "--night-mail-bg": "#eeede8",
      "--night-mail-surface": "#fffefa",
      "--night-mail-raised": "#ffffff",
      "--night-mail-text": "#181d27",
      "--night-mail-text-secondary": "#525e70",
      "--night-mail-signal": "#2256b6",
      "--night-mail-signal-ink": "#ffffff",
      "--night-mail-verified": "#116748",
      "--night-mail-awaiting": "#895000",
      "--night-mail-stop": "#b2292e",
      "--dlb-bg": "var(--night-mail-bg)",
    });
  });

  test("carry both palettes onto the legacy shell tokens", () => {
    for (const palette of [previewDark, previewLight]) {
      expect(Object.fromEntries(palette)).toMatchObject({
        "--bg-base": "var(--night-mail-bg)",
        "--bg-panel": "var(--night-mail-surface)",
        "--composer-bg": "var(--night-mail-raised)",
        "--text-base": "var(--night-mail-text)",
        "--text-subdued": "var(--night-mail-text-secondary)",
        "--accent": "var(--night-mail-signal)",
        "--focus-ring-color": "var(--night-mail-focus)",
      });
    }
    expect(preview.has("--bg-base")).toBe(false);
  });

  test("define the proposed geometry", () => {
    expect(Object.fromEntries(preview)).toMatchObject({
      "--night-mail-rail": "240px",
      "--night-mail-measure": "720px",
      "--night-mail-inspector": "360px",
      "--night-mail-radius-control": "8px",
      "--night-mail-radius-composer": "16px",
      "--dlb-sidebar": "var(--night-mail-rail)",
      "--dlb-composer-max": "var(--night-mail-measure)",
      "--dlb-inspector": "var(--night-mail-inspector)",
    });

    expect(preview.get("--night-mail-rail-compact")).toBe("64px");
    expect(preview.get("--night-mail-motion")).toBe("160ms");
    expect(preview.get("--r-control")).toBe("var(--night-mail-radius-control)");

    const spacing = [...preview].filter(([name]) => name.startsWith("--night-mail-space-"));
    expect(spacing.length).toBeGreaterThan(1);
    for (const [, value] of spacing) {
      expect(value).toMatch(/^\d+px$/);
      expect(Number.parseInt(value, 10) % 4).toBe(0);
    }
  });

  test("use the bundled Figtree and JetBrains Mono", () => {
    expect(preview.get("--night-mail-font")).toContain("Figtree Variable");
    expect(preview.get("--night-mail-font-mono")).toContain("JetBrains Mono Variable");
    expect(preview.get("--night-mail-type-chat")).toBe("calc(16px * var(--font-scale, 1))");
    expect(preview.get("--night-mail-type-control")).toBe("calc(14px * var(--font-scale, 1))");
    expect(preview.get("--night-mail-type-title")).toBe("calc(22px * var(--font-scale, 1))");
  });

  test("keep live-preview and swatch palettes identical to the applied palettes", () => {
    const swatches = parseRules("night-mail-swatch-tokens.css");
    const roles = [
      "--night-mail-bg",
      "--night-mail-surface",
      "--night-mail-raised",
      "--night-mail-text",
      "--night-mail-text-secondary",
      "--night-mail-signal",
      "--night-mail-signal-ink",
      "--night-mail-verified",
      "--night-mail-awaiting",
      "--night-mail-stop",
      "--night-mail-stop-ink",
    ];
    for (const [mode, palette] of [
      ["dark", previewDark],
      ["light", previewLight],
    ] as const) {
      const live = tokensFor(nightMail, `${PREVIEW}[data-night-mail-mode="${mode}"]`);
      const swatch = tokensFor(swatches, `[data-night-mail-swatch="${mode}"]`);
      for (const role of roles) {
        expect(live.get(role)).toBe(palette.get(role) ?? "missing");
        expect(swatch.get(role)).toBe(palette.get(role) ?? "missing");
      }
    }
    for (const rule of swatches) {
      for (const selector of rule.selectors) {
        expect(selector.startsWith("[data-night-mail-swatch")).toBe(true);
      }
    }
  });

  test("meet WCAG AA contrast for text and actions", () => {
    const luminance = (hex: string) => {
      const channels = [1, 3, 5].map((offset) => {
        const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
        return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
    };
    const contrast = (a: string, b: string) => {
      const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
    };
    for (const palette of [previewDark, previewLight]) {
      const color = (role: string) => palette.get(`--night-mail-${role}`) ?? "#000000";
      for (const surface of ["bg", "surface", "raised"]) {
        for (const ink of ["text", "text-secondary", "signal", "verified", "awaiting", "stop"]) {
          expect(contrast(color(ink), color(surface))).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(contrast(color("signal-ink"), color("signal"))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(color("stop-ink"), color("stop"))).toBeGreaterThanOrEqual(4.5);
    }
  });
});

