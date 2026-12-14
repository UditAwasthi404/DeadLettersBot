/** Worst-case contrast of a glass fill over a solid wallpaper. */

export type Rgb = [number, number, number];

export function parseHex(hex: string): Rgb {
  const raw = hex.trim().replace("#", "");
  const n = Number.parseInt(raw, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function parseRgba(value: string): { rgb: Rgb; alpha: number } {
  const match = value.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
  if (!match) throw new Error(`not a color: ${value}`);
  return {
    rgb: [Number(match[1]), Number(match[2]), Number(match[3])],
    alpha: match[4] === undefined ? 1 : Number(match[4]),
  };
}

export function composite(fill: { rgb: Rgb; alpha: number }, wallpaper: Rgb): Rgb {
  const a = fill.alpha;
  return [
    fill.rgb[0] * a + wallpaper[0] * (1 - a),
    fill.rgb[1] * a + wallpaper[1] * (1 - a),
    fill.rgb[2] * a + wallpaper[2] * (1 - a),
  ];
}

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(rgb: Rgb): number {
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

export function contrastRatio(foreground: Rgb, background: Rgb): number {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

export function worstGlassContrast(text: string, fill: string): number {
  const ink = parseHex(text);
  const glass = parseRgba(fill);
  const onWhite = contrastRatio(ink, composite(glass, [255, 255, 255]));
  const onBlack = contrastRatio(ink, composite(glass, [0, 0, 0]));
  return Math.min(onWhite, onBlack);
}
