import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { captureJpeg, selectFreshRingFrame } from "./a11y-browser.ts";

describe("event-driven browser settle and ring-buffer captures", () => {
  test("browser-tools uses settlePage for the former fixed waits", () => {
    const source = readFileSync(new URL("./browser-tools.ts", import.meta.url), "utf8");
    expect(source).toContain("await settlePage(page, 450, 80)");
    expect(source).toContain("await settlePage(page, 200, 40)");
    expect(source).toContain("await settlePage(page, 180, 40)");
    expect(source).toContain("await settlePage(page, 120, 40)");
    expect(source).toContain("if (this.downloadStarted)");
    expect(source).toContain("setTimeout(() => resolve(null), 350)");
    expect(source).not.toContain("waitForTimeout(450)");
    expect(source).not.toContain("waitForTimeout(200)");
    expect(source).not.toContain("waitForTimeout(180)");
    expect(source).not.toContain("waitForTimeout(120)");
  });

  test("ensure-bot-browser polls Openbox instead of sleeping 0.35s", () => {
    const source = readFileSync(
      new URL("../../../infra/docker/ensure-bot-browser.sh", import.meta.url),
      "utf8",
    );
    expect(source).not.toContain("sleep 0.35");
    expect(source).toContain("_NET_SUPPORTING_WM_CHECK");
  });

  test("ring frames win only when damageSeq is newer", async () => {
    const stale = selectFreshRingFrame(
      { damageSeq: 3, capturedAtMs: 10, bytes: 3, jpegBase64: "AAA" },
      3,
      0,
    );
    expect(stale).toBeNull();
    const fresh = selectFreshRingFrame(
      { damageSeq: 4, capturedAtMs: 20, bytes: 3, jpegBase64: "BBB" },
      3,
      0,
    );
    expect(fresh?.data).toBe("BBB");
    expect(typeof captureJpeg).toBe("function");
  });
});
