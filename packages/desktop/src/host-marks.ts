/**
 * Numbered screen marks for HostComputer.
 *
 * The model is poor at reading pixel coordinates off a screenshot, so each
 * capture is labelled with boxes from UI Automation, Windows OCR and the icon
 * detector. The model clicks a mark number; the desktop clicks that box.
 */

export type HostMarkSource = "uia" | "ocr" | "icon";

export interface HostMarkBox {
  name: string;
  source: HostMarkSource;
  role?: string;
  left: number;
  top: number;
  w: number;
  h: number;
}

export interface HostMark extends HostMarkBox {
  id: number;
  /** Center in screenshot pixels. */
  x: number;
  y: number;
}

export const HOST_MARK_LIMIT = 80;

/** Strip VS Code/Electron Private Use Area icon glyphs and Win32 '&' mnemonics. */
export function cleanMarkLabel(raw: string): string {
  const withoutGlyphs = raw
    .replace(/(?:[\uE000-\uF8FF]|\u200B|\u200C|\u200D|\uFEFF)/g, " ")
    .split("&&")
    .map((part) => part.replace(/&(?=[A-Za-z0-9])/g, ""))
    .join("&");
  return withoutGlyphs.replace(/\s+/g, " ").trim();
}

function area(box: HostMarkBox): number {
  return Math.max(0, box.w) * Math.max(0, box.h);
}

function overlapRatio(a: HostMarkBox, b: HostMarkBox): number {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.left + a.w, b.left + b.w);
  const bottom = Math.min(a.top + a.h, b.top + b.h);
  const inter = Math.max(0, right - left) * Math.max(0, bottom - top);
  const areaA = area(a);
  const areaB = area(b);
  const smaller = Math.min(areaA, areaB);
  const larger = Math.max(areaA, areaB);
  if (smaller <= 0) return 0;
  // A large editor/pane container must not swallow a small named UIA button inside it.
  if (a.source === "uia" && b.source === "uia" && larger > smaller * 5) {
    const union = areaA + areaB - inter;
    return union > 0 ? inter / union : 0;
  }
  return inter / smaller;
}

function centerInside(inner: HostMarkBox, outer: HostMarkBox): boolean {
  const x = inner.left + inner.w / 2;
  const y = inner.top + inner.h / 2;
  return x >= outer.left && y >= outer.top && x <= outer.left + outer.w && y <= outer.top + outer.h;
}

function rolePriority(role: string | undefined): number {
  if (
    role === "Button" ||
    role === "SplitButton" ||
    role === "CheckBox" ||
    role === "RadioButton" ||
    role === "MenuItem" ||
    role === "TabItem" ||
    role === "Hyperlink"
  ) {
    return 0;
  }
  if (role === "Edit" || role === "ComboBox") return 1;
  if (role === "Document") return 2;
  return 3;
}

/**
 * UI Automation wins, then OCR text, then unnamed icons. A later box is dropped
 * when it sits on top of one already kept.
 */
export function mergeMarks(boxes: readonly HostMarkBox[], limit = HOST_MARK_LIMIT): HostMark[] {
  const rank: Record<HostMarkSource, number> = { uia: 0, ocr: 1, icon: 2 };
  const cleaned = boxes.map((box) => ({
    ...box,
    name: box.source === "icon" ? "icon" : cleanMarkLabel(box.name),
  }));
  const ordered = [...cleaned].sort(
    (a, b) => rank[a.source] - rank[b.source] || rolePriority(a.role) - rolePriority(b.role),
  );
  const kept: HostMarkBox[] = [];
  for (const box of ordered) {
    if (box.w < 6 || box.h < 6) continue;
    if (!box.name && box.source !== "icon") continue;
    const covered = kept.some(
      (other) =>
        overlapRatio(box, other) > 0.55 || (box.source !== "uia" && centerInside(box, other)),
    );
    if (covered) continue;
    kept.push(box);
    if (kept.length >= limit) break;
  }
  return kept.map((box, index) => ({
    ...box,
    name: box.name.slice(0, 80) || "icon",
    id: index + 1,
    x: Math.round(box.left + box.w / 2),
    y: Math.round(box.top + box.h / 2),
  }));
}

export function findMark(marks: readonly HostMark[], id: number): HostMark | null {
  return marks.find((mark) => mark.id === id) ?? null;
}

/** 5x7 digits, one bit per pixel, rows top to bottom. */
const DIGITS = [
  "01110 10001 10001 10001 10001 10001 01110",
  "00100 01100 00100 00100 00100 00100 01110",
  "01110 10001 00001 00010 00100 01000 11111",
  "11110 00001 00001 01110 00001 00001 11110",
  "00010 00110 01010 10010 11111 00010 00010",
  "11111 10000 11110 00001 00001 10001 01110",
  "01110 10000 10000 11110 10001 10001 01110",
  "11111 00001 00010 00100 01000 01000 01000",
  "01110 10001 10001 01110 10001 10001 01110",
  "01110 10001 10001 01111 00001 00001 01110",
];

function setPixel(
  bgra: Buffer,
  width: number,
  height: number,
  x: number,
  y: number,
  b: number,
  g: number,
  r: number,
): void {
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  const i = (y * width + x) * 4;
  bgra[i] = b;
  bgra[i + 1] = g;
  bgra[i + 2] = r;
  bgra[i + 3] = 255;
}

function drawDigit(
  bgra: Buffer,
  width: number,
  height: number,
  digit: number,
  ox: number,
  oy: number,
  scale: number,
): void {
  const rows = DIGITS[digit]?.split(" ") ?? [];
  for (let row = 0; row < rows.length; row += 1) {
    const bits = rows[row] ?? "";
    for (let col = 0; col < bits.length; col += 1) {
      if (bits[col] !== "1") continue;
      for (let dy = 0; dy < scale; dy += 1) {
        for (let dx = 0; dx < scale; dx += 1) {
          setPixel(bgra, width, height, ox + col * scale + dx, oy + row * scale + dy, 20, 20, 20);
        }
      }
    }
  }
}

/** Draw boxes and number badges onto a BGRA bitmap, in place. */
export function paintMarks(
  bgra: Buffer,
  width: number,
  height: number,
  marks: readonly HostMark[],
): void {
  for (const mark of marks) {
    const left = Math.round(mark.left);
    const top = Math.round(mark.top);
    const right = Math.round(mark.left + mark.w);
    const bottom = Math.round(mark.top + mark.h);
    for (let x = left; x <= right; x += 1) {
      setPixel(bgra, width, height, x, top, 0, 210, 255);
      setPixel(bgra, width, height, x, bottom, 0, 210, 255);
    }
    for (let y = top; y <= bottom; y += 1) {
      setPixel(bgra, width, height, left, y, 0, 210, 255);
      setPixel(bgra, width, height, right, y, 0, 210, 255);
    }
    const label = String(mark.id);
    const scale = 2;
    const badgeW = label.length * 6 * scale + 4;
    const badgeH = 7 * scale + 4;
    const bx = Math.max(0, Math.min(width - badgeW, left));
    const by = Math.max(0, top - badgeH);
    for (let y = by; y < by + badgeH; y += 1) {
      for (let x = bx; x < bx + badgeW; x += 1) {
        setPixel(bgra, width, height, x, y, 0, 220, 255);
      }
    }
    for (let i = 0; i < label.length; i += 1) {
      drawDigit(bgra, width, height, Number(label[i]), bx + 2 + i * 6 * scale, by + 2, scale);
    }
  }
}
