import { describe, expect, test } from "bun:test";
import { detectSensitiveSurface, sensitiveStepCacheable } from "./sensitive-gate.ts";

describe("structural sensitive gate", () => {
  test("pauses on UIA IsPassword and DOM password inputs", () => {
    expect(detectSensitiveSurface({ action: "type", isPassword: true }).reason).toBe("password");
    expect(detectSensitiveSurface({ action: "type", inputType: "password" }).reason).toBe(
      "password",
    );
  });

  test("pauses on 2FA autocomplete, URL, and window title", () => {
    expect(detectSensitiveSurface({ action: "type", autocomplete: "one-time-code" }).reason).toBe(
      "2fa",
    );
    expect(
      detectSensitiveSurface({
        action: "click",
        url: "https://accounts.example.com/otp",
        windowTitle: "Enter verification code",
      }).reason,
    ).toBe("2fa");
  });

  test("pauses on payment autocomplete and checkout titles", () => {
    expect(detectSensitiveSurface({ action: "type", autocomplete: "cc-number" }).reason).toBe(
      "payment",
    );
    expect(detectSensitiveSurface({ action: "type", autocomplete: "cc-csc" }).reason).toBe(
      "payment",
    );
    expect(
      detectSensitiveSurface({
        action: "click",
        windowTitle: "Checkout",
        elementName: "Pay now",
      }).reason,
    ).toBe("payment");
  });

  test("sensitive steps are not cacheable", () => {
    expect(sensitiveStepCacheable({ action: "type", isPassword: true })).toBe(false);
    expect(sensitiveStepCacheable({ action: "type", windowTitle: "Notepad", text: "hello" })).toBe(
      true,
    );
  });
});
