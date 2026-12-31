/** Narrow Live vocabulary. Do not forward raw tool fields to HostComputer. */
export interface LiveProposal {
  callId: string;
  frameId: string;
  args: unknown;
}
export type LiveOutcome = "verified" | "blocked" | "unverified";

export function liveAction(
  raw: unknown,
  width: number,
  height: number,
): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const { action, x, y, direction, text, key } = row;
  const only = (...fields: string[]) =>
    Object.keys(row).every((k) => k === "action" || fields.includes(k));
  if (
    action === "type" &&
    only("text") &&
    typeof text === "string" &&
    text.length > 0 &&
    text.length <= 500 &&
    !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text)
  )
    return { action, text, submit: false };
  if (
    action === "key" &&
    only("key") &&
    typeof key === "string" &&
    /^(tab|shift\+tab|up|down|left|right|home|end|pageup|pagedown|backspace|ctrl\+[aczfl])$/i.test(
      key,
    )
  )
    return { action, key: key.toLowerCase() };
  if (action === "scroll" && only("direction") && (direction === "up" || direction === "down"))
    return { action, direction, delta: 3 };
  if (
    typeof action !== "string" ||
    !["click", "double_click", "right_click", "move"].includes(action) ||
    !only("x", "y")
  )
    return null;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    ![x, y].every((v) => Number.isInteger(v) && v >= 0 && v <= 1000) ||
    ![width, height].every((v) => Number.isSafeInteger(v) && v > 0)
  )
    return null;
  return {
    action,
    x: Math.round((x * (width - 1)) / 1000),
    y: Math.round((y * (height - 1)) / 1000),
  };
}
