export const PRO_STORAGE_KEY = "dlb:pro";

export function readProMode(): boolean {
  try {
    return localStorage.getItem(PRO_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeProMode(enabled: boolean): void {
  try {
    localStorage.setItem(PRO_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Ignore private-mode storage failures.
  }
}
