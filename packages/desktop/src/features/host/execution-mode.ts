export type ExecutionMode = "sandbox" | "protected_pc";

export const EXECUTION_MODE_STORAGE_KEY = "dlb:execution-mode";

export function parseExecutionMode(value: unknown): ExecutionMode {
  return value === "protected_pc" ? "protected_pc" : "sandbox";
}

export function readStoredExecutionMode(): ExecutionMode {
  try {
    return parseExecutionMode(localStorage.getItem(EXECUTION_MODE_STORAGE_KEY));
  } catch {
    return "sandbox";
  }
}

export function writeStoredExecutionMode(mode: ExecutionMode): void {
  try {
    localStorage.setItem(EXECUTION_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore private-mode storage failures.
  }
}

export function executionModeLabel(mode: ExecutionMode): string {
  return mode === "protected_pc" ? "Protected PC" : "Sandbox VM";
}
