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
  scope?: "window" | "taskbar";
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

const WINDOW_CHROME =
  /^(minimi[sz]e|maximi[sz]e|restore|close|close tab|new tab|tab search|back|forward|reload|refresh|view site information|bookmark this tab|add this page to favou?rites.*|extensions|settings and more.*|workspace button|open gemini in chrome|ask google|control your music.*|enter reading mode.*)$/i;

/** Window buttons, browser toolbar, tabs and the taskbar go after the app's own content. */
function chromePriority(box: HostMarkBox): number {
  if (box.scope === "taskbar") return 2;
  if (box.source !== "uia") return 0;
  if (WINDOW_CHROME.test(box.name) || /\bmemory usage\b/i.test(box.name)) return 1;
  return 0;
}

function rolePriority(role: string | undefined): number {
  if (role === "Edit" || role === "ComboBox") return 0;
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
  const taskbar = cleaned.filter((box) => box.scope === "taskbar");
  let taskbarTop = taskbar.length
    ? Math.min(...taskbar.map((box) => box.top))
    : Number.POSITIVE_INFINITY;
  const taskbarBottom = taskbar.length ? Math.max(...taskbar.map((box) => box.top + box.h)) : 0;
  if (taskbarBottom - taskbarTop > 120) taskbarTop = Number.POSITIVE_INFINITY;
  const tier = (box: HostMarkBox): number => {
    const chrome = chromePriority(box);
    if (chrome === 2) return 4;
    if (box.source !== "uia" && box.top >= taskbarTop - 4 && box.top + box.h <= taskbarBottom + 4) {
      return 5;
    }
    if (chrome === 1) return 1.5;
    return rank[box.source];
  };
  // Overlap is resolved in source order so UIA still beats OCR on the same spot.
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
  }
  const ranked = kept
    .map((box, index) => ({ box, index, tier: tier(box) }))
    .sort((a, b) => a.tier - b.tier || a.index - b.index);
  // Keep a handful of window and taskbar controls even on a crowded screen.
  const reserved = ranked
    .filter((row) => row.tier === 1.5 || row.tier === 4)
    .slice(0, Math.min(8, Math.floor(limit / 8)));
  const reservedSet = new Set(reserved);
  const rest = ranked.filter((row) => !reservedSet.has(row)).slice(0, limit - reserved.length);
  const chosen = [...rest, ...reserved]
    .sort((a, b) => a.tier - b.tier || a.index - b.index)
    .map((row) => row.box);
  return chosen.map((box, index) => ({
    ...box,
    name: box.name.slice(0, 80) || "icon",
    id: index + 1,
    x: Math.round(box.left + box.w / 2),
    y: Math.round(box.top + box.h / 2),
  }));
}

/** OCR lines in reading order, without the taskbar, for reading page content. */
export function readScreenText(boxes: readonly HostMarkBox[], limit = 3_600): string {
  const taskbar = boxes.filter((box) => box.scope === "taskbar");
  const taskbarTop = taskbar.length
    ? Math.min(...taskbar.map((box) => box.top))
    : Number.POSITIVE_INFINITY;
  const taskbarBottom = taskbar.length ? Math.max(...taskbar.map((box) => box.top + box.h)) : 0;
  const floor = taskbarBottom - taskbarTop > 120 ? Number.POSITIVE_INFINITY : taskbarTop;
  const lines = boxes
    .filter((box) => box.source === "ocr" && box.top < floor - 2)
    .sort((a, b) => a.top - b.top || a.left - b.left);
  // Pieces on the same row stay together, so a label keeps its value.
  const rows: HostMarkBox[][] = [];
  for (const line of lines) {
    const row = rows[rows.length - 1];
    const head = row?.[0];
    if (row && head && Math.abs(line.top - head.top) <= Math.max(3, head.h / 2)) row.push(line);
    else rows.push([line]);
  }
  return rows
    .map((row) =>
      row
        .sort((a, b) => a.left - b.left)
        .map((box) => box.name.replace(/\s+/g, " ").trim())
        .filter((text) => text.length > 1)
        .join(" | "),
    )
    .filter(Boolean)
    .join("\n")
    .slice(0, limit);
}

export interface ScreenArea {
  left: number;
  top: number;
  w: number;
  h: number;
}

function insideArea(x: number, y: number, areas: readonly ScreenArea[]): boolean {
  return areas.some((a) => x >= a.left && x < a.left + a.w && y >= a.top && y < a.top + a.h);
}

/**
 * Content fingerprint of a BGRA frame. Unlike a coarse average hash it changes
 * when the text on a page changes. `ignore` covers our own overlay.
 */
export function screenFingerprint(
  bgra: Uint8Array,
  width: number,
  height: number,
  ignore: readonly ScreenArea[] = [],
): string {
  const cols = 64;
  const rows = 36;
  let hash = 2166136261;
  const mix = (value: number) => {
    hash = Math.imul(hash ^ value, 16777619);
  };
  for (let row = 0; row < rows; row += 1) {
    const y0 = Math.floor((row * height) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((row + 1) * height) / rows));
    for (let col = 0; col < cols; col += 1) {
      const x0 = Math.floor((col * width) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((col + 1) * width) / cols));
      if (ignore.length && insideArea((x0 + x1) / 2, (y0 + y1) / 2, ignore)) continue;
      let sum = 0;
      let count = 0;
      for (let y = y0; y < y1 && y < height; y += 2) {
        for (let x = x0; x < x1 && x < width; x += 2) {
          const i = (y * width + x) * 4;
          sum += ((bgra[i + 2] ?? 0) * 3 + (bgra[i + 1] ?? 0) * 6 + (bgra[i] ?? 0)) / 10;
          count += 1;
        }
      }
      mix(count ? Math.round(sum / count / 4) : 0);
    }
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Drop OCR lines that read our own control overlay. */
export function withoutOverlayText(
  boxes: readonly HostMarkBox[],
  areas: readonly ScreenArea[],
): HostMarkBox[] {
  if (!areas.length) return [...boxes];
  return boxes.filter(
    (box) => box.source !== "ocr" || !insideArea(box.left + box.w / 2, box.top + box.h / 2, areas),
  );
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
