/**
 * Original topographic contour generator for the Contour UI theme.
 * Seeded value noise + marching squares — no third-party contour libs.
 */

export type ContourGenOptions = {
  width?: number;
  height?: number;
  cols?: number;
  rows?: number;
  levels?: number;
  seed?: number;
  /** Warp strength for organic drift. */
  warp?: number;
};

export type ContourPath = {
  d: string;
  level: number;
};

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Classical value noise on a lattice. */
function makeNoise(seed: number) {
  const rand = mulberry32(seed);
  const table = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) table[i] = rand() * 2 - 1;
  const hash = (x: number, y: number) => table[(x * 374761393 + y * 668265263) & 255] ?? 0;

  return (x: number, y: number) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = fade(x - x0);
    const fy = fade(y - y0);
    const v00 = hash(x0, y0);
    const v10 = hash(x0 + 1, y0);
    const v01 = hash(x0, y0 + 1);
    const v11 = hash(x0 + 1, y0 + 1);
    return lerp(lerp(v00, v10, fx), lerp(v01, v11, fx), fy);
  };
}

function fbm(noise: (x: number, y: number) => number, x: number, y: number): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i += 1) {
    value += noise(x * freq, y * freq) * amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return value;
}

type Point = { x: number; y: number };

const EDGE_TABLE: Array<[number, number] | null> = [
  null,
  [3, 0],
  [0, 1],
  [3, 1],
  [1, 2],
  null, // saddle handled specially
  [0, 2],
  [3, 2],
  [2, 3],
  [2, 0],
  null,
  [2, 1],
  [1, 3],
  [1, 0],
  [0, 3],
  null,
];

function edgePoint(
  edge: number,
  x: number,
  y: number,
  cellW: number,
  cellH: number,
  a: number,
  b: number,
  c: number,
  d: number,
  level: number,
): Point {
  const t = (v0: number, v1: number) => {
    const den = v1 - v0;
    if (Math.abs(den) < 1e-6) return 0.5;
    return Math.min(1, Math.max(0, (level - v0) / den));
  };
  switch (edge) {
    case 0:
      return { x: x + t(a, b) * cellW, y };
    case 1:
      return { x: x + cellW, y: y + t(b, c) * cellH };
    case 2:
      return { x: x + t(d, c) * cellW, y: y + cellH };
    default:
      return { x, y: y + t(a, d) * cellH };
  }
}

function segmentsForCell(
  a: number,
  b: number,
  c: number,
  d: number,
  level: number,
  x: number,
  y: number,
  cellW: number,
  cellH: number,
): Array<[Point, Point]> {
  const code =
    (a >= level ? 8 : 0) | (b >= level ? 4 : 0) | (c >= level ? 2 : 0) | (d >= level ? 1 : 0);
  if (code === 0 || code === 15) return [];
  if (code === 5 || code === 10) {
    // Ambiguous saddle: split by average.
    const avg = (a + b + c + d) / 4;
    const first = code === 5 ? [3, 0] as const : [2, 3] as const;
    const second = code === 5 ? [1, 2] as const : [0, 1] as const;
    const pick = avg >= level ? [first, second] : [second, first];
    return pick.map(([e0, e1]) => [
      edgePoint(e0, x, y, cellW, cellH, a, b, c, d, level),
      edgePoint(e1, x, y, cellW, cellH, a, b, c, d, level),
    ]);
  }
  const pair = EDGE_TABLE[code];
  if (!pair) return [];
  return [
    [
      edgePoint(pair[0], x, y, cellW, cellH, a, b, c, d, level),
      edgePoint(pair[1], x, y, cellW, cellH, a, b, c, d, level),
    ],
  ];
}

function joinSegments(segments: Array<[Point, Point]>): string[] {
  if (!segments.length) return [];
  const unused = segments.map((seg) => [...seg] as [Point, Point]);
  const paths: string[] = [];
  const near = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y) < 0.35;

  while (unused.length) {
    const start = unused.pop();
    if (!start) break;
    const chain: Point[] = [start[0], start[1]];
    let extended = true;
    while (extended) {
      extended = false;
      for (let i = unused.length - 1; i >= 0; i -= 1) {
        const seg = unused[i];
        if (!seg) continue;
        const head = chain[0];
        const tail = chain[chain.length - 1];
        if (!head || !tail) continue;
        if (near(tail, seg[0])) {
          chain.push(seg[1]);
          unused.splice(i, 1);
          extended = true;
        } else if (near(tail, seg[1])) {
          chain.push(seg[0]);
          unused.splice(i, 1);
          extended = true;
        } else if (near(head, seg[1])) {
          chain.unshift(seg[0]);
          unused.splice(i, 1);
          extended = true;
        } else if (near(head, seg[0])) {
          chain.unshift(seg[1]);
          unused.splice(i, 1);
          extended = true;
        }
      }
    }
    if (chain.length < 2) continue;
    const first = chain[0];
    if (!first) continue;
    let d = `M ${first.x.toFixed(2)} ${first.y.toFixed(2)}`;
    for (let i = 1; i < chain.length; i += 1) {
      const p = chain[i];
      if (!p) continue;
      d += ` L ${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
    }
    paths.push(d);
  }
  return paths;
}

const PATH_CACHE = new Map<string, ContourPath[]>();
const PATH_CACHE_LIMIT = 48;

function cacheKey(options: Required<Pick<ContourGenOptions, "width" | "height" | "cols" | "rows" | "levels" | "seed" | "warp">>): string {
  return `${options.width}x${options.height}:${options.cols}x${options.rows}:L${options.levels}:s${options.seed}:w${options.warp}`;
}

/** Build 6–12 nested organic contour path strings for an SVG viewBox. Cached per seed/grid. */
export function generateContourPaths(options: ContourGenOptions = {}): ContourPath[] {
  const width = options.width ?? 1200;
  const height = options.height ?? 800;
  const cols = options.cols ?? 48;
  const rows = options.rows ?? 32;
  const levels = Math.min(12, Math.max(6, options.levels ?? 9));
  const seed = options.seed ?? 2026;
  const warp = options.warp ?? 0.35;
  const key = cacheKey({ width, height, cols, rows, levels, seed, warp });
  const cached = PATH_CACHE.get(key);
  if (cached) return cached;

  const noise = makeNoise(seed);
  const warpNoise = makeNoise(seed ^ 0x9e3779b9);

  const cellW = width / cols;
  const cellH = height / rows;
  const field: number[][] = [];
  for (let j = 0; j <= rows; j += 1) {
    const row: number[] = [];
    for (let i = 0; i <= cols; i += 1) {
      const nx = i / cols;
      const ny = j / rows;
      const wx = nx + warpNoise(nx * 2.2, ny * 2.2) * warp * 0.15;
      const wy = ny + warpNoise(nx * 2.2 + 40, ny * 2.2 + 40) * warp * 0.15;
      // Radial falloff keeps lines nested like a topographic island.
      const cx = wx - 0.5;
      const cy = wy - 0.42;
      const radial = Math.sqrt(cx * cx * 1.15 + cy * cy);
      const n = fbm(noise, wx * 3.2, wy * 3.2);
      row.push(n * 0.55 - radial * 1.15 + 0.35);
    }
    field.push(row);
  }

  const out: ContourPath[] = [];
  for (let levelIndex = 0; levelIndex < levels; levelIndex += 1) {
    const level = -0.55 + (levelIndex / (levels - 1)) * 1.15;
    const segments: Array<[Point, Point]> = [];
    for (let j = 0; j < rows; j += 1) {
      for (let i = 0; i < cols; i += 1) {
        const a = field[j]?.[i] ?? 0;
        const b = field[j]?.[i + 1] ?? 0;
        const c = field[j + 1]?.[i + 1] ?? 0;
        const d = field[j + 1]?.[i] ?? 0;
        segments.push(
          ...segmentsForCell(a, b, c, d, level, i * cellW, j * cellH, cellW, cellH),
        );
      }
    }
    for (const d of joinSegments(segments)) {
      out.push({ d, level: levelIndex });
    }
  }
  if (PATH_CACHE.size >= PATH_CACHE_LIMIT) {
    const oldest = PATH_CACHE.keys().next().value;
    if (oldest !== undefined) PATH_CACHE.delete(oldest);
  }
  PATH_CACHE.set(key, out);
  return out;
}

/** Test helper — clears the path memo. */
export function clearContourPathCache(): void {
  PATH_CACHE.clear();
}
