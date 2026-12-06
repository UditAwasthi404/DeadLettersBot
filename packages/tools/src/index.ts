export { recordingAccepts } from "./recording.ts";
export {
  COMPUTER_DESCRIPTION,
  COMPUTER_PARAMETERS,
  checklistFromMemory,
  compactOlderComputerResults,
  detachImage,
  presentToolResult,
} from "./computer-use.ts";
export {
  attachRefsToModel,
  buildFormModel,
  fillForm,
  formatFormModelLines,
  normalizeValue,
  setField,
  submitMismatch,
} from "./interaction-harness.ts";

export { X11_POINTER_SCRIPT } from "./x11-pointer.ts";
export { behaviorTrace } from "./golden-trace.ts";
export type { BehaviorTrace, TraceEvidence, TraceToolCall, TraceTurn } from "./golden-trace.ts";
export { diffTrace } from "./golden-trace-diff.ts";
export { scanGoldenJson, scanGoldenStrings, survivingSourceText } from "./golden-leak-scan.ts";
export type { LeakFinding } from "./golden-leak-scan.ts";
export {
  appendFile,
  deleteFile,
  listDirectory,
  readFile,
  writeFile,
} from "./file-tools.ts";
export { shellEscape } from "./shell-escape.ts";
export { runShell } from "./shell-tool.ts";
export { fetchURL, searchWeb } from "./web-tools.ts";
export { callMcpTool, discoverMcpTools, validateMcpEndpoint } from "./mcp.ts";
