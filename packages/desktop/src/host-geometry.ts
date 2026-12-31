/**
 * Desktop-local transform between desktop physical pixels, a grabbed crop,
 * its resized output and the canonical full frame. Nothing here touches Electron.
 */
import { type HostDisplay, downscaleSize } from "./host-computer";

export interface GeoPoint {
  x: number;
  y: number;
}
export interface GeoRect extends GeoPoint {
  w: number;
  h: number;
}
export interface GeoSize {
  width: number;
  height: number;
}

export interface HostGeometryState {
  /** Physical desktop origin of the display. */
  origin: GeoPoint;
  /** Physical size of the display. */
  display: GeoSize;
  scale: number;
  /** Browser zoom, when known. */
  zoom?: number;
}

export interface HostTransformInput extends HostGeometryState {
  /** Crop in physical pixels relative to the display origin. */
  crop?: GeoRect;
  /** Size of the resized crop. */
  output?: GeoSize;
  /** Size of the canonical full frame. Defaults to the physical display size. */
  frame?: GeoSize;
  dipOrigin?: GeoPoint;
}

export interface HostTransform {
  readonly origin: GeoPoint;
  readonly display: GeoSize;
  readonly scale: number;
  readonly zoom?: number;
  readonly crop: GeoRect;
  readonly output: GeoSize;
  readonly frame: GeoSize;
  /** Absolute physical rectangle to grab. */
  readonly grabRect: GeoRect;
  /** Resized crop point to desktop physical. */
  toPhysical(point: GeoPoint): GeoPoint;
  toCrop(point: GeoPoint): GeoPoint;
  toDip(point: GeoPoint): GeoPoint;
  cropPointToFrame(point: GeoPoint): GeoPoint;
  framePointToCrop(point: GeoPoint): GeoPoint;
  cropToFrame(rect: GeoRect): GeoRect | null;
  /** Grabbed (unresized) crop pixels to the full frame. */
  grabToFrame(rect: GeoRect): GeoRect | null;
  frameToGrab(rect: GeoRect): GeoRect | null;
  physicalToFrame(rect: GeoRect): GeoRect | null;
  /** Unrounded, unclamped mapping for callers that clip later. */
  physicalToFrameExact(rect: GeoRect): GeoRect;
  grabToFrameExact(rect: GeoRect): GeoRect;
  /** The crop in full-frame coordinates. */
  cropInFrame(): GeoRect;
  /** Desktop physical masks in resized crop space. Null when any mask is invalid. */
  masksToCrop(masks: readonly GeoRect[]): GeoRect[] | null;
}

const EPS = 1e-6;

function validRect(rect: GeoRect | null | undefined): rect is GeoRect {
  return (
    !!rect &&
    [rect.x, rect.y, rect.w, rect.h].every((n) => typeof n === "number" && Number.isFinite(n)) &&
    rect.w > 0 &&
    rect.h > 0
  );
}

function validSize(size: GeoSize | null | undefined): size is GeoSize {
  return !!size && Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0;
}

/** Round both corners outward, then clamp. */
function outward(rect: GeoRect, bounds: GeoSize): GeoRect | null {
  if (!validRect(rect)) return null;
  const x0 = Math.max(0, Math.floor(rect.x + EPS));
  const y0 = Math.max(0, Math.floor(rect.y + EPS));
  const x1 = Math.min(bounds.width, Math.ceil(rect.x + rect.w - EPS));
  const y1 = Math.min(bounds.height, Math.ceil(rect.y + rect.h - EPS));
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function createHostTransform(input: HostTransformInput): HostTransform | null {
  const { origin, display, scale, zoom } = input;
  if (!origin || !Number.isFinite(origin.x) || !Number.isFinite(origin.y)) return null;
  if (!validSize(display) || !Number.isFinite(scale) || scale <= 0) return null;
  if (zoom !== undefined && (!Number.isFinite(zoom) || zoom <= 0)) return null;
  const crop = input.crop ?? { x: 0, y: 0, w: display.width, h: display.height };
  if (!validRect(crop) || crop.x < 0 || crop.y < 0) return null;
  if (crop.x + crop.w > display.width || crop.y + crop.h > display.height) return null;
  const grab = { width: crop.w, height: crop.h };
  const output = input.output ?? grab;
  const frame = input.frame ?? display;
  if (!validSize(output) || !validSize(frame)) return null;
  const dipOrigin = input.dipOrigin ?? { x: origin.x / scale, y: origin.y / scale };

  const ox = crop.w / output.width;
  const oy = crop.h / output.height;
  const fx = frame.width / display.width;
  const fy = frame.height / display.height;

  const localToFrame = (r: GeoRect): GeoRect => ({ x: r.x * fx, y: r.y * fy, w: r.w * fx, h: r.h * fy });
  const grabToLocal = (r: GeoRect): GeoRect => ({ x: crop.x + r.x, y: crop.y + r.y, w: r.w, h: r.h });
  const cropToLocal = (r: GeoRect): GeoRect => ({
    x: crop.x + r.x * ox,
    y: crop.y + r.y * oy,
    w: r.w * ox,
    h: r.h * oy,
  });
  const physicalToLocal = (r: GeoRect): GeoRect => ({ x: r.x - origin.x, y: r.y - origin.y, w: r.w, h: r.h });
  const map = (r: GeoRect, fn: (r: GeoRect) => GeoRect, bounds: GeoSize) =>
    validRect(r) ? outward(fn(r), bounds) : null;

  const toPhysical = (p: GeoPoint): GeoPoint => ({
    x: origin.x + crop.x + p.x * ox,
    y: origin.y + crop.y + p.y * oy,
  });

  return {
    origin: { ...origin },
    display: { width: display.width, height: display.height },
    scale,
    ...(zoom !== undefined ? { zoom } : {}),
    crop: { ...crop },
    output: { width: output.width, height: output.height },
    frame: { width: frame.width, height: frame.height },
    grabRect: { x: origin.x + crop.x, y: origin.y + crop.y, w: crop.w, h: crop.h },
    toPhysical,
    toCrop: (p) => ({ x: (p.x - origin.x - crop.x) / ox, y: (p.y - origin.y - crop.y) / oy }),
    toDip: (p) => {
      const physical = toPhysical(p);
      return {
        x: dipOrigin.x + (physical.x - origin.x) / scale,
        y: dipOrigin.y + (physical.y - origin.y) / scale,
      };
    },
    cropPointToFrame: (p) => ({ x: (crop.x + p.x * ox) * fx, y: (crop.y + p.y * oy) * fy }),
    framePointToCrop: (p) => ({ x: (p.x / fx - crop.x) / ox, y: (p.y / fy - crop.y) / oy }),
    cropToFrame: (r) => map(r, (v) => localToFrame(cropToLocal(v)), frame),
    grabToFrame: (r) => map(r, (v) => localToFrame(grabToLocal(v)), frame),
    frameToGrab: (r) =>
      map(r, (v) => ({ x: v.x / fx - crop.x, y: v.y / fy - crop.y, w: v.w / fx, h: v.h / fy }), grab),
    physicalToFrame: (r) => map(r, (v) => localToFrame(physicalToLocal(v)), frame),
    physicalToFrameExact: (r) => localToFrame(physicalToLocal(r)),
    grabToFrameExact: (r) => localToFrame(grabToLocal(r)),
    cropInFrame: () => localToFrame(crop),
    masksToCrop: (masks) => {
      const out: GeoRect[] = [];
      for (const mask of masks) {
        if (!validRect(mask)) return null;
        const local = physicalToLocal(mask);
        const mapped = outward(
          { x: (local.x - crop.x) / ox, y: (local.y - crop.y) / oy, w: local.w / ox, h: local.h / oy },
          output,
        );
        if (mapped) out.push(mapped);
      }
      return out;
    },
  };
}

export function hostDisplayGeometry(display: HostDisplay): HostGeometryState {
  const scale = display.scaleFactor || 1;
  return {
    origin: { x: display.physicalX, y: display.physicalY },
    display: {
      width: Math.max(1, Math.round(display.dipWidth * scale)),
      height: Math.max(1, Math.round(display.dipHeight * scale)),
    },
    scale,
  };
}

/** Canonical frame size for a display, the same size a full capture produces. */
export function hostFrameSize(display: HostDisplay): GeoSize {
  const { display: size } = hostDisplayGeometry(display);
  const { width, height } = downscaleSize(size.width, size.height);
  return { width, height };
}

/** `region` is in absolute desktop physical pixels. */
export function hostTransformForDisplay(
  display: HostDisplay,
  options: { region?: GeoRect; output?: GeoSize; frame?: GeoSize; zoom?: number } = {},
): HostTransform | null {
  const state = hostDisplayGeometry(display);
  const region = options.region;
  return createHostTransform({
    ...state,
    ...(options.zoom !== undefined ? { zoom: options.zoom } : {}),
    ...(region
      ? { crop: { x: region.x - state.origin.x, y: region.y - state.origin.y, w: region.w, h: region.h } }
      : {}),
    ...(options.output ? { output: options.output } : {}),
    frame: options.frame ?? hostFrameSize(display),
    dipOrigin: { x: display.dipX, y: display.dipY },
  });
}

export function hostTransformValid(transform: HostTransform, now: HostGeometryState): boolean {
  return (
    transform.scale === now.scale &&
    transform.origin.x === now.origin.x &&
    transform.origin.y === now.origin.y &&
    transform.display.width === now.display.width &&
    transform.display.height === now.display.height &&
    transform.zoom === now.zoom
  );
}

export function sameHostDisplay(a: HostDisplay | null | undefined, b: HostDisplay | null | undefined): boolean {
  return (
    !!a &&
    !!b &&
    a.id === b.id &&
    a.index === b.index &&
    a.scaleFactor === b.scaleFactor &&
    a.physicalX === b.physicalX &&
    a.physicalY === b.physicalY &&
    a.dipX === b.dipX &&
    a.dipY === b.dipY &&
    a.dipWidth === b.dipWidth &&
    a.dipHeight === b.dipHeight
  );
}

export function hostGeometryCacheKey(input: {
  region?: GeoRect | null;
  scale: number;
  origin: GeoPoint;
  token?: string;
  document?: string;
  maskVersion: number | string;
}): string {
  const r = input.region;
  return JSON.stringify([
    r ? [r.x, r.y, r.w, r.h] : "full",
    input.scale,
    input.origin.x,
    input.origin.y,
    input.token ?? "",
    input.document ?? "",
    String(input.maskVersion),
  ]);
}
