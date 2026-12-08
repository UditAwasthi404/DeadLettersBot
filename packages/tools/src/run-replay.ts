/**
 * G3 — Scrubbable run timeline (screenshots, marks, actions, validator)
 * + short auto-video path (ffmpeg).
 */

import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export interface TimelineFrame {
  index: number;
  at: string;
  action: string;
  url?: string;
  outlineDigest?: string;
  marks?: number;
  validator?: string;
  /** Relative or absolute path to a JPEG/PNG. */
  screenshotPath?: string;
  note?: string;
}

export interface RunTimeline {
  runId: string;
  frames: TimelineFrame[];
}

export function createTimeline(runId: string): RunTimeline {
  return { runId, frames: [] };
}

export function appendFrame(
  timeline: RunTimeline,
  frame: Omit<TimelineFrame, "index" | "at"> & { at?: string },
): TimelineFrame {
  const row: TimelineFrame = {
    ...frame,
    index: timeline.frames.length,
    at: frame.at ?? new Date().toISOString(),
  };
  timeline.frames.push(row);
  return row;
}

export function writeTimeline(timeline: RunTimeline, dir: string): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${timeline.runId.replace(/[^\w.-]+/g, "_")}.timeline.json`);
  writeFileSync(path, `${JSON.stringify(timeline, null, 2)}\n`, "utf8");
  return path;
}

/**
 * Build an ffmpeg concat demuxer file from timeline screenshots.
 * Caller runs: ffmpeg -f concat -safe 0 -i list.txt -vf fps=2 out.mp4
 */
export function ffmpegConcatList(timeline: RunTimeline, secondsPerFrame = 0.5): string {
  const lines: string[] = [];
  for (const frame of timeline.frames) {
    if (!frame.screenshotPath || !existsSync(frame.screenshotPath)) continue;
    const escaped = frame.screenshotPath.replace(/'/g, "'\\''");
    lines.push(`file '${escaped}'`);
    lines.push(`duration ${secondsPerFrame}`);
  }
  if (lines.length >= 2) {
    // ffmpeg concat needs the last file repeated without duration for some builds
    const last = timeline.frames.filter((f) => f.screenshotPath).at(-1);
    if (last?.screenshotPath) {
      lines.push(`file '${last.screenshotPath.replace(/'/g, "'\\''")}'`);
    }
  }
  return lines.join("\n");
}

export function writeFfmpegList(timeline: RunTimeline, dir: string): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${timeline.runId.replace(/[^\w.-]+/g, "_")}.ffconcat.txt`);
  writeFileSync(path, `${ffmpegConcatList(timeline)}\n`, "utf8");
  return path;
}

export function scrubHint(timeline: RunTimeline, index: number): string {
  const frame = timeline.frames[index];
  if (!frame) return "Frame out of range.";
  return `Frame ${frame.index}: ${frame.action} @ ${frame.at}${frame.validator ? ` [${frame.validator}]` : ""}`;
}
