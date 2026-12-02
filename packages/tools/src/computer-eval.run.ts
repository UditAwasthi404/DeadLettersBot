import { runLocalComputerEval, runPublicSmoke } from "./computer-eval.ts";

const local = await runLocalComputerEval(2);
console.log("\nLocal Chromium scenarios (two passes)");
for (const result of local.results) {
  console.log(
    `${result.ok ? "ok  " : "FAIL"} pass ${result.pass} ${result.id.padEnd(22)} ${result.ms}ms  ${result.detail}`,
  );
}
console.log(
  `local ${local.passed}/${local.passed + local.failed} = ${(local.rate * 100).toFixed(1)}%`,
);

console.log("\nPublic smoke (real network, not part of the local rate)");
const smoke = await runPublicSmoke();
for (const result of smoke) {
  console.log(
    `${result.ok ? "ok  " : "FAIL"} ${result.id.padEnd(16)} ${result.ms}ms  ${result.detail}`,
  );
}

if (local.rate < 0.95) process.exitCode = 1;
