import { describe, expect, test } from "bun:test";
import { scanGoldenJson, scanGoldenStrings, survivingSourceText } from "./golden-leak-scan.ts";
import { diffTrace } from "./golden-trace-diff.ts";
import { behaviorTrace } from "./golden-trace.ts";

describe("golden trace regression helpers", () => {
  test("keeps tool identity and argument shape while excluding values", () => {
    const trace = behaviorTrace(
      "local",
      {
        turns: [
          {
            bot: "main",
            index: 0,
            toolCalls: [
              {
                tool: "vault_fill",
                arguments: { value: "private@example.com", selector: "#email" },
                errored: false,
              },
            ],
          },
        ],
      },
      true,
    );
    expect(trace.turns[0]?.calls[0]).toEqual({
      tool: "vault_fill",
      argKeys: ["selector", "value"],
      errored: false,
    });
    expect(JSON.stringify(trace)).not.toContain("private@example.com");
  });

  test("reports identity, argument shape and outcome regressions", () => {
    const base = behaviorTrace(
      "local",
      {
        turns: [
          {
            bot: "main",
            index: 0,
            toolCalls: [
              { tool: "set_field", arguments: { ref: "e1", value: "x" }, errored: false },
            ],
          },
        ],
      },
      true,
    );
    const next = behaviorTrace(
      "local",
      {
        turns: [
          {
            bot: "main",
            index: 0,
            toolCalls: [{ tool: "RunShell", arguments: { command: "x" }, errored: true }],
          },
        ],
      },
      false,
    );
    const diff = diffTrace(base, next).join(" ");
    expect(diff).toContain("tool set_field -> RunShell");
    expect(diff).toContain("outcome: pass -> fail");
    expect(diff).toContain("errored false -> true");
  });

  test("detects private patterns without returning their values", () => {
    const privateEmail = "person@example.com";
    const findings = [
      ...scanGoldenStrings({ note: privateEmail }),
      ...scanGoldenJson(JSON.stringify({ note: privateEmail })),
    ];
    expect(findings.some((finding) => finding.category === "email")).toBe(true);
    expect(JSON.stringify(findings)).not.toContain(privateEmail);
    expect(
      survivingSourceText(
        ["private customer address", "short"],
        '{"note":"private customer address"}',
      ),
    ).toEqual(["private customer address"]);
  });
});
