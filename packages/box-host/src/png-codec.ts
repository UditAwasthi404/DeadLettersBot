/**
 * Tiny 8-bit PNG encoder/decoder for redacted trace screenshots.
 * Supports color types 2 (RGB) and 6 (RGBA) with filters 0–4.
 */

import { deflateSync, inflateSync } from "node:zlib";

const SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
const encoder = new TextEncoder();

export interface RgbaImage {
  width: number;
  height: number;
  pixels: Uint8Array;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) {
    c ^= byte;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = encoder.encode(type);
  const body = concat([typeBytes, data]);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out.set(body, 4);
  view.setUint32(8 + data.length, crc32(body), false);
  return out;
}

export function encodePngRgba(image: RgbaImage): Uint8Array {
  const { width, height, pixels } = image;
  if (width <= 0 || height <= 0 || pixels.length < width * height * 4) {
    throw new Error("Invalid RGBA image");
  }
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    raw.set(pixels.subarray(y * stride, y * stride + stride), y * (stride + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return concat([
    SIGNATURE,
    chunk("IHDR", ihdr),
    chunk("IDAT", Uint8Array.from(deflateSync(raw))),
    chunk("IEND", new Uint8Array()),
  ]);
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilter(raw: Uint8Array, width: number, height: number, bpp: number): Uint8Array {
  const stride = width * bpp;
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)] ?? 0;
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const value = raw[src + x] ?? 0;
      const left = x >= bpp ? (out[dst + x - bpp] ?? 0) : 0;
      const up = y > 0 ? (out[dst - stride + x] ?? 0) : 0;
      const upLeft = y > 0 && x >= bpp ? (out[dst - stride + x - bpp] ?? 0) : 0;
      let recon = value;
      if (filter === 1) recon = (value + left) & 255;
      else if (filter === 2) recon = (value + up) & 255;
      else if (filter === 3) recon = (value + Math.floor((left + up) / 2)) & 255;
      else if (filter === 4) recon = (value + paeth(left, up, upLeft)) & 255;
      else if (filter !== 0) throw new Error(`Unsupported PNG filter ${filter}`);
      out[dst + x] = recon;
    }
  }
  return out;
}

function startsWithSignature(input: Uint8Array): boolean {
  if (input.length < 8) return false;
  for (let i = 0; i < 8; i += 1) if (input[i] !== SIGNATURE[i]) return false;
  return true;
}

export function decodePngRgba(input: Uint8Array): RgbaImage {
  if (!startsWithSignature(input)) throw new Error("Not a PNG");
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat: Uint8Array[] = [];
  const decoder = new TextDecoder();
  while (offset + 12 <= input.length) {
    const length = view.getUint32(offset, false);
    const type = decoder.decode(input.subarray(offset + 4, offset + 8));
    const data = input.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      const ihdr = new DataView(data.buffer, data.byteOffset, data.byteLength);
      width = ihdr.getUint32(0, false);
      height = ihdr.getUint32(4, false);
      if (data[8] !== 8) throw new Error("Only 8-bit PNG is supported");
      colorType = data[9] ?? 0;
      if (colorType !== 2 && colorType !== 6) throw new Error("Only RGB/RGBA PNG is supported");
    } else if (type === "IDAT") {
      idat.push(Uint8Array.from(data));
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  if (!width || !height || idat.length === 0) throw new Error("Incomplete PNG");
  const bpp = colorType === 6 ? 4 : 3;
  const inflated = unfilter(Uint8Array.from(inflateSync(concat(idat))), width, height, bpp);
  if (colorType === 6) return { width, height, pixels: inflated };
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < inflated.length; i += 3, j += 4) {
    rgba[j] = inflated[i] ?? 0;
    rgba[j + 1] = inflated[i + 1] ?? 0;
    rgba[j + 2] = inflated[i + 2] ?? 0;
    rgba[j + 3] = 255;
  }
  return { width, height, pixels: rgba };
}

export function isPng(input: Uint8Array): boolean {
  return startsWithSignature(input);
}
