import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";

const here = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(join(here, file), "utf8");
const PREVIEW = ':root[data-theme-preview="night-mail"]';

const surfaces = postcss.parse(read("night-mail-surfaces.css"));
const components = postcss.parse(read("night-mail-components.css"));
const companion = postcss.parse(read("night-mail-companion.css"));

function selectors(root: postcss.Root): string[] {
  const found: string[] = [];
  root.walkRules((rule) => {
    found.push(...rule.selectors.map((selector) => selector.replace(/\s+/g, " ")));
  });
  return found;
}

function reducedMotion(root: postcss.Root): boolean {
  let found = false;
  root.walkAtRules("media", (rule) => {
    if (rule.params.includes("prefers-reduced-motion: reduce")) found = true;
  });
  return found;
}

describe("night mail surfaces", () => {
  test("stay scoped to night mail", () => {
    for (const selector of selectors(surfaces)) expect(selector.startsWith(PREVIEW)).toBe(true);
    for (const selector of selectors(companion)) {
      expect(selector.startsWith(".dlb-companion-pill[data-night-mail-swatch]")).toBe(true);
    }
  });

  test("cover files, settings, onboarding and companion", () => {
    const all = selectors(surfaces).join("\n");
    for (const target of [
      ".dlb-file-library",
      ".dlb-settings-drawer",
      ".dlb-onboarding",
      ".memory-entry",
    ]) {
      expect(all).toContain(target);
    }
    expect(selectors(companion).join("\n")).toContain(".dlb-companion-stop");
  });

  test("paint stop and destructive actions with the wax-seal red", () => {
    const css = read("night-mail-surfaces.css");
    expect(css).toMatch(/button\.primary\.is-stop[\s\S]*?var\(--night-mail-stop\)/);
    expect(css).toMatch(/\[data-destructive="true"\][\s\S]*?color: var\(--night-mail-stop\)/);
    expect(read("night-mail-companion.css")).toMatch(
      /\.dlb-companion-stop \{[^}]*--night-mail-stop/,
    );
  });

  test("keep literal colors in token files", () => {
    for (const file of [
      "night-mail-surfaces.css",
      "night-mail-components.css",
      "night-mail-companion.css",
    ]) {
      expect(read(file)).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    }
  });

  test("respect reduced motion", () => {
    for (const root of [surfaces, components, companion]) expect(reducedMotion(root)).toBe(true);
  });

  test("bundle every night mail stylesheet", () => {
    const imports: string[] = [];
    postcss.parse(read("night-mail.css")).walkAtRules("import", (rule) => {
      imports.push(rule.params);
    });
    expect(imports).toEqual([
      '"./night-mail-layout.css"',
      '"./night-mail-surfaces.css"',
      '"./night-mail-components.css"',
    ]);
  });
});
