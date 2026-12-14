import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { worstGlassContrast } from "./glass-contrast.ts";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "tokens.css"), "utf8");

function block(source: string, header: string): string {
  const start = source.indexOf(header);
  if (start < 0) throw new Error(`missing ${header}`);
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  throw new Error(`unclosed ${header}`);
}

function decl(source: string, name: string): string {
  const match = source.match(new RegExp(`${name}:\\s*([^;]+);`));
  if (!match?.[1]) throw new Error(`missing ${name}`);
  return match[1].trim();
}

const dark = block(css, ":root {");
const light = block(css, ':root[data-theme="light"]');
const materials = ["--glass-ultrathin", "--glass-thin", "--glass-regular", "--glass-thick"] as const;

describe("glass contrast", () => {
  it("keeps primary text at WCAG AA on every glass material over white and black", () => {
    for (const material of materials) {
      expect(worstGlassContrast(decl(dark, "--text-base"), decl(dark, material))).toBeGreaterThanOrEqual(4.5);
      expect(worstGlassContrast(decl(light, "--text-base"), decl(light, material))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps secondary text at WCAG AA on regular and thick glass", () => {
    for (const material of ["--glass-regular", "--glass-thick"] as const) {
      expect(worstGlassContrast(decl(dark, "--text-subdued"), decl(dark, material))).toBeGreaterThanOrEqual(4.5);
      expect(worstGlassContrast(decl(light, "--text-subdued"), decl(light, material))).toBeGreaterThanOrEqual(4.5);
    }
  });
});
