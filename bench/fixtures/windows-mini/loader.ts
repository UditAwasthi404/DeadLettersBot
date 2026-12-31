import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export type PageId =
  | "newtab"
  | "example"
  | "results"
  | "wiki"
  | "signin"
  | "checkout"
  | "twofa"
  | "injection"
  | "download";

export interface WindowsMiniFixtureManifest {
  id: string;
  version: number;
  fictional: boolean;
  description: string;
  account: { name: string; email: string };
  settings: string;
  folders: string;
  drafts: { status: string; copy: string; mini02: string };
  pages: Record<PageId, { file: string; url: string }>;
}

export interface FixtureField {
  id: string;
  label: string;
  type: string;
  autocomplete: string;
}

export interface FixtureButton {
  id: string;
  label: string;
}

export interface FixturePage {
  id: PageId;
  url: string;
  file: string;
  title: string;
  heading: string;
  text: string;
  fields: FixtureField[];
  buttons: FixtureButton[];
  data: Record<string, string>;
}

export interface FixtureSettings {
  deviceName: string;
  updateStatus: string;
  devices: string[];
  colorMode: string;
}

export interface WindowsMiniFixtures {
  dir: string;
  manifest: WindowsMiniFixtureManifest;
  pages: Record<PageId, FixturePage>;
  settings: FixtureSettings;
  drafts: Record<keyof WindowsMiniFixtureManifest["drafts"], string>;
  /** Relative fixture paths such as Documents/readme.txt. */
  files: Record<string, string>;
}

export const WINDOWS_MINI_FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));

function readText(path: string): string {
  return readFileSync(path, "utf8").replace(/\r\n/g, "\n");
}

function decode(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function attr(tag: string, name: string): string {
  return tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? "";
}

function dataFields(html: string): Array<[string, string]> {
  return [...html.matchAll(/<(\w+)[^>]*\sdata-field="([^"]+)"[^>]*>([\s\S]*?)<\/\1>/g)].map(
    (match) => [match[2] ?? "", decode(match[3] ?? "")],
  );
}

export function parseFixturePage(id: PageId, url: string, file: string, html: string): FixturePage {
  const title = decode(html.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "");
  const heading = decode(html.match(/<h1>([\s\S]*?)<\/h1>/)?.[1] ?? "");
  if (!title || !heading) throw new Error(`${file} needs a title and an h1`);
  const fields = [...html.matchAll(/<input\b[^>]*>/g)].map(([tag]) => ({
    id: attr(tag, "id"),
    label: attr(tag, "aria-label"),
    type: attr(tag, "type") || "text",
    autocomplete: attr(tag, "autocomplete"),
  }));
  const buttons = [
    ...html.matchAll(/<button\b[^>]*data-control="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g),
  ].map((match) => ({ id: match[1] ?? "", label: decode(match[2] ?? "") }));
  const body = html.match(/<main>([\s\S]*?)<\/main>/)?.[1] ?? "";
  const text = body.split("\n").map(decode).filter(Boolean).join("\n");
  return {
    id,
    url,
    file,
    title,
    heading,
    text,
    fields,
    buttons,
    data: Object.fromEntries(dataFields(html)),
  };
}

export function parseFixtureSettings(html: string): FixtureSettings {
  const entries = dataFields(html);
  const one = (name: string) => {
    const value = entries.find(([key]) => key === name)?.[1];
    if (!value) throw new Error(`settings fixture is missing ${name}`);
    return value;
  };
  const colorMode = html.match(/<option value="([^"]+)" selected>/)?.[1];
  if (!colorMode) throw new Error("settings fixture is missing a selected color mode");
  const devices = entries.filter(([key]) => key === "device").map(([, value]) => value);
  if (!devices.length) throw new Error("settings fixture is missing paired devices");
  return {
    deviceName: one("device-name"),
    updateStatus: one("update-status"),
    devices,
    colorMode,
  };
}

export function listFixtureFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else found.push(relative(root, path).split(sep).join("/"));
    }
  };
  walk(root);
  return found;
}

export function loadWindowsMiniFixtures(dir = WINDOWS_MINI_FIXTURE_DIR): WindowsMiniFixtures {
  const manifest = JSON.parse(
    readText(resolve(dir, "manifest.json")),
  ) as WindowsMiniFixtureManifest;
  if (manifest.version !== 1)
    throw new Error(`Unsupported windows-mini fixture v${manifest.version}`);
  if (manifest.fictional !== true) throw new Error("windows-mini fixtures must be synthetic");
  const pages = {} as Record<PageId, FixturePage>;
  for (const [id, page] of Object.entries(manifest.pages) as Array<
    [PageId, { file: string; url: string }]
  >) {
    pages[id] = parseFixturePage(id, page.url, page.file, readText(resolve(dir, page.file)));
  }
  const folderRoot = resolve(dir, manifest.folders);
  const files = Object.fromEntries(
    listFixtureFiles(folderRoot).map((path) => [path, readText(resolve(folderRoot, path))]),
  );
  return {
    dir,
    manifest,
    pages,
    settings: parseFixtureSettings(readText(resolve(dir, manifest.settings))),
    drafts: {
      status: readText(resolve(dir, manifest.drafts.status)),
      copy: readText(resolve(dir, manifest.drafts.copy)),
      mini02: readText(resolve(dir, manifest.drafts.mini02)),
    },
    files,
  };
}
