import { describe, expect, test } from "bun:test";
import {
  maskSensitiveRects,
  passwordRectsFromElements,
  redactSecrets,
} from "./secret-redaction.ts";

describe("outbound secret redaction", () => {
  test("scrubs API keys, bearer tokens, cards, password values, and .env secrets", () => {
    const text = [
      "Authorization: Bearer abcdefghijklmnopqrstuvwxyz",
      "OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwxyz1234",
      "password=hunter2",
      "card 4111 1111 1111 1111",
    ].join("\n");
    const redacted = redactSecrets(text);
    expect(redacted).not.toContain("abcdefghijklmnopqrstuvwxyz");
    expect(redacted).not.toContain("hunter2");
    expect(redacted).not.toContain("4111");
    expect(redacted).toContain("[secret]");
    expect(redacted).toContain("[card]");
  });

  test("masks password bounding boxes in a BGRA bitmap", () => {
    const width = 8;
    const height = 8;
    const pixels = Buffer.alloc(width * height * 4, 200);
    const painted = maskSensitiveRects(pixels, width, height, [{ x: 2, y: 2, w: 3, h: 2 }]);
    expect(painted).toBe(1);
    const i = (2 * width + 2) * 4;
    expect(pixels[i]).toBe(18);
    expect(pixels[i + 1]).toBe(18);
    expect(pixels[i + 2]).toBe(18);
    expect(pixels[0]).toBe(200);
  });

  test("collects password rects from UIA IsPassword elements", () => {
    expect(
      passwordRectsFromElements([
        { name: "Search", role: "Edit", x: 1, y: 1, w: 10, h: 10 },
        { name: "Password", role: "Edit", isPassword: true, x: 4, y: 8, w: 20, h: 12 },
      ]),
    ).toEqual([{ x: 4, y: 8, w: 20, h: 12 }]);
  });
});
