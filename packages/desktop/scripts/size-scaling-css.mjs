import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

const SPACING = /^(padding|margin)(-(top|right|bottom|left|inline|block)(-(start|end))?)?$|^(row-|column-)?gap$/;
const RADIUS = /^border(-(top|bottom|start|end)-(left|right|start|end))?-radius$/;
const SPACE_TOKEN = /^--space-\d+$/;
const RADIUS_TOKEN = /^--r-(xs|sm|md|lg|xl|2xl|panel|card|control)$/;
const LINE_TOKEN = /^--line-/;
const SKIP_FILE = /node_modules|[\\/]pet[\\/]pet(-skins)?\.css$|fixtures\.css$|window-chrome\.css$/;
const SKIP_SELECTOR = /titlebar|window-chrome|agent-screen-stage|vnc/;

function legacyPixels() {
  const css = readFileSync(join(here, "../src/design/legacy-tokens.css"), "utf8");
  const map = new Map();
  for (const match of css.matchAll(/(--legacy-size-\d+):\s*(-?[\d.]+)px;/g)) {
    map.set(match[1], Number(match[2]));
  }
  return map;
}

const scale = (value, name) => `calc(${value} * var(${name}, 1))`;

/** Lets the size settings rescale the app's hardcoded spacing, corners and line heights. */
export function sizeScalingCss() {
  const legacy = legacyPixels();

  const pixels = (token) => {
    const px = /^(-?[\d.]+)px$/.exec(token);
    if (px) return Number(px[1]);
    const ref = /^var\((--legacy-size-\d+)\)$/.exec(token);
    return ref ? legacy.get(ref[1]) : undefined;
  };

  const scaleList = (value, name, min, max) => {
    const tokens = value.trim().split(/\s+/);
    if (!tokens.every((token) => /^(0|auto|-?[\d.]+(px|%|em|rem)|var\(--[\w-]+\))$/.test(token))) {
      return value;
    }
    return tokens
      .map((token) => {
        const size = pixels(token);
        return size !== undefined && size >= min && size <= max ? scale(token, name) : token;
      })
      .join(" ");
  };

  const scaleLine = (value) => {
    const trimmed = value.trim();
    if (/^[\d.]+$/.test(trimmed)) {
      const n = Number(trimmed);
      return n >= 1.15 && n <= 2.2 ? scale(trimmed, "--line-scale") : value;
    }
    if (/^calc\(.+var\(--font-scale(, 1)?\)\)$/.test(trimmed)) return scale(trimmed, "--line-scale");
    return value;
  };

  return {
    postcssPlugin: "agentos-size-scaling",
    Once(root) {
      root.walkDecls((decl) => {
        const file = decl.source?.input?.file ?? root.source?.input?.file ?? "";
        if (!file || SKIP_FILE.test(file) || !/[\\/]src[\\/]/.test(file)) return;
        const { prop, value } = decl;
        if (/--(space|radius|line)-scale/.test(value)) return;
        if (SPACE_TOKEN.test(prop)) {
          if (/^[\d.]+px$/.test(value)) decl.value = scale(value, "--space-scale");
          return;
        }
        if (RADIUS_TOKEN.test(prop)) {
          if (/^[\d.]+px$/.test(value)) decl.value = scale(value, "--radius-scale");
          return;
        }
        if (LINE_TOKEN.test(prop)) {
          decl.value = scaleLine(value);
          return;
        }
        const parent = decl.parent;
        if (parent?.type !== "rule") return;
        if (parent.parent?.type === "atrule" && /keyframes$/.test(parent.parent.name)) return;
        if (prop === "line-height") {
          decl.value = scaleLine(value);
          return;
        }
        if (RADIUS.test(prop)) {
          decl.value = scaleList(value, "--radius-scale", 2, 48);
          return;
        }
        if (SPACING.test(prop) && !SKIP_SELECTOR.test(parent.selector)) {
          decl.value = scaleList(value, "--space-scale", 2, 64);
        }
      });
    },
  };
}
sizeScalingCss.postcss = true;
