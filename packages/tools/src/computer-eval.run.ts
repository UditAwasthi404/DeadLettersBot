import { runLocalComputerEval, runPublicSmoke } from "./computer-eval.ts";

const local = await runLocalComputerEval(2);
for (const mode of [local.tree, local.screenshot]) {
  console.log(`\n${mode.mode} (two passes)`);
  for (const result of mode.results) {
    console.log(
      `${result.ok ? "ok  " : "FAIL"} pass ${result.pass} ${result.id.padEnd(22)} ${result.ms}ms  ${result.detail}`,
    );
  }
  const perStep = mode.steps ? Math.round(mode.bytes / mode.steps) : 0;
  console.log(
    `${mode.mode} ${mode.passed}/${mode.passed + mode.failed} = ${(mode.rate * 100).toFixed(1)}%  steps ${mode.steps}  ${mode.ms}ms  ${mode.bytes} bytes  ~${mode.tokens} tokens  ${perStep} bytes/step`,
  );
}

console.log("\nPublic smoke (real network, not part of the local rate)");
const smoke = await runPublicSmoke();
for (const result of smoke) {
  console.log(
    `${result.ok ? "ok  " : "FAIL"} ${result.id.padEnd(16)} ${result.ms}ms  ${result.detail}`,
  );
}

if (local.tree.rate < 0.95 || local.tree.tokens >= local.screenshot.tokens) process.exitCode = 1;
