export type InspectorPreference = "auto" | "open" | "closed";

export function parseInspectorPreference(value: string | null): InspectorPreference {
  if (value === "open" || value === "closed" || value === "auto") return value;
  return "auto";
}

/** Auto opens only while a run is active, unless the user hid it for that run. */
export function inspectorIsOpen(input: {
  preference: InspectorPreference;
  running: boolean;
  dismissed: boolean;
}): boolean {
  if (input.preference === "open") return true;
  if (input.preference === "closed") return false;
  return input.running && !input.dismissed;
}

export function hideInspector(input: {
  preference: InspectorPreference;
  running: boolean;
}): { preference: InspectorPreference; dismissed: boolean } {
  if (input.preference === "open") {
    return { preference: "auto", dismissed: input.running };
  }
  if (!input.running) return { preference: "closed", dismissed: true };
  return { preference: "auto", dismissed: true };
}

export function showInspector(input: {
  preference: InspectorPreference;
  running: boolean;
}): { preference: InspectorPreference; dismissed: boolean } {
  if (input.running && input.preference !== "open") {
    return { preference: "auto", dismissed: false };
  }
  return { preference: "open", dismissed: false };
}

export function formatRunClock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

export function routineNameFromPrompt(prompt: string): string {
  const cleaned = prompt
    .replace(/^use the computer browser to\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
  const words = cleaned.split(" ").filter(Boolean).slice(0, 6);
  if (!words.length) return "Saved task";
  const name = words.join(" ");
  return name.length > 60 ? `${name.slice(0, 57)}…` : name;
}

export function lastUserText(items: readonly { role: string; content: string }[]): string {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.role === "user" && item.content.trim()) return item.content.trim();
  }
  return "";
}

export function stepsSinceLastUser(items: readonly { role: string }[]): number {
  let count = 0;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const role = items[index]?.role;
    if (role === "user") break;
    if (role === "tool") count += 1;
  }
  return count;
}
