/**
 * Incremental Windows UIA snapshot helper.
 * Element hashes let unchanged subtrees skip re-serialization on the next step.
 */

import { createHash } from "node:crypto";

export interface UiaSnapshotElement {
  name: string;
  role: string;
  scope?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  enabled?: boolean;
  value?: string;
  toggleState?: string;
  isPassword?: boolean;
  windowTitle?: string;
}

export interface UiaSnapshotDiff {
  added: string[];
  removed: string[];
  changed: string[];
  unchanged: string[];
}

export function hashUiaElement(element: UiaSnapshotElement): string {
  const value = element.isPassword ? "" : (element.value ?? "");
  const raw = [
    element.name,
    element.role,
    element.scope ?? "",
    Math.round(element.x),
    Math.round(element.y),
    Math.round(element.w),
    Math.round(element.h),
    element.enabled === false ? "0" : "1",
    value,
    element.toggleState ?? "",
    element.isPassword ? "pw" : "",
    element.windowTitle ?? "",
  ].join("|");
  return createHash("sha256").update(raw).digest("hex").slice(0, 16);
}

export function serializeUiaElement(element: UiaSnapshotElement): string {
  const secret = element.isPassword ? " password" : "";
  const value =
    !element.isPassword && element.value ? ` value=${JSON.stringify(element.value)}` : "";
  return `${element.role} ${JSON.stringify(element.name)} ${element.x},${element.y} ${element.w}x${element.h}${value}${secret}`;
}

export function digestUiaSnapshot(elements: readonly UiaSnapshotElement[]): string {
  const body = elements.map((element) => hashUiaElement(element)).join(",");
  return createHash("sha256").update(body).digest("hex").slice(0, 16);
}

export function diffUiaSnapshots(
  previous: readonly UiaSnapshotElement[],
  current: readonly UiaSnapshotElement[],
): UiaSnapshotDiff {
  const prev = new Map(previous.map((element) => [hashUiaElement(element), element]));
  const next = new Map(current.map((element) => [hashUiaElement(element), element]));
  const added: string[] = [];
  const removed: string[] = [];
  const changed: string[] = [];
  const unchanged: string[] = [];
  for (const [hash, element] of next) {
    if (prev.has(hash)) unchanged.push(serializeUiaElement(element));
    else added.push(serializeUiaElement(element));
  }
  for (const [hash, element] of prev) {
    if (!next.has(hash)) removed.push(serializeUiaElement(element));
  }
  const prevByName = new Map(
    previous.map((element) => [`${element.role}:${element.name}`, element]),
  );
  for (const element of current) {
    const before = prevByName.get(`${element.role}:${element.name}`);
    if (!before) continue;
    if (hashUiaElement(before) !== hashUiaElement(element) && before.name === element.name) {
      changed.push(serializeUiaElement(element));
    }
  }
  return { added, removed, changed, unchanged };
}

export class UiaSnapshotCache {
  private hashes = new Map<string, string>();
  private elements: UiaSnapshotElement[] = [];
  private digest = "";

  update(elements: readonly UiaSnapshotElement[]): {
    digest: string;
    diff: UiaSnapshotDiff;
    serialized: string;
    reused: number;
    unchanged: boolean;
  } {
    const started = Date.now();
    const next = elements.map((element) => ({ ...element }));
    const diff = diffUiaSnapshots(this.elements, next);
    let reused = 0;
    const lines: string[] = [];
    const hashes = new Map<string, string>();
    for (const element of next) {
      const hash = hashUiaElement(element);
      hashes.set(hash, serializeUiaElement(element));
      const cached = this.hashes.get(hash);
      if (cached) {
        reused += 1;
        lines.push(cached);
      } else {
        lines.push(serializeUiaElement(element));
      }
    }
    const digest = digestUiaSnapshot(next);
    const unchanged = Boolean(this.digest) && digest === this.digest;
    this.hashes = hashes;
    this.elements = next;
    this.digest = digest;
    void started;
    return {
      digest,
      diff,
      serialized: unchanged ? "no change" : lines.join("\n"),
      reused,
      unchanged,
    };
  }

  currentDigest(): string {
    return this.digest;
  }

  clear(): void {
    this.hashes.clear();
    this.elements = [];
    this.digest = "";
  }
}
