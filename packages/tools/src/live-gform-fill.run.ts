/** Live fill of the public AgentOS Google Form in headless Chromium. */

import { chromium } from "playwright";
import { BrowserSession } from "./browser-tools.ts";

const URL =
  "https://docs.google.com/forms/d/e/1FAIpQLSc7EvZSSjynwyg0bLVXQjz37EWndigPXe3i_uuCpzW7lBKUmQ/viewform";

const VALUES = {
  name: "Udit Awasthi",
  email: "uditawasthi19jan@gmail.com",
  age: "19",
  language: "TypeScript",
  tools: ["Cursor", "Git", "Docker"],
  level: "Intermediate",
  rating: "4",
  date: "2026-12-15",
  time: "18:30",
  project:
    "AgentOS is a desktop AI agent that can use its own computer to browse, fill forms and get real work done.",
};

async function main(): Promise<void> {
  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
  const session = new BrowserSession();
  await session.attachPageForTests(page);
  try {
    const nav = (await session.computer({ action: "navigate", url: URL })) as {
      ok?: boolean;
      outline?: string;
      title?: string;
    };
    console.log("navigate", { ok: nav.ok, title: nav.title });
    const disabled = String(nav.outline || "")
      .split("\n")
      .filter((line) => line.includes("[disabled]"));
    console.log("disabled after navigate", disabled.length);
    if (disabled.length) throw new Error("controls still disabled after settle");

    await session.computer({ action: "type", query: "Full name", text: VALUES.name });
    await session.computer({ action: "type", query: "Email", text: VALUES.email });
    await session.computer({ action: "type", query: "Age", text: VALUES.age });
    await session.computer({ action: "click", query: VALUES.language });
    await session.computer({
      action: "set_checked",
      query: "Cursor",
      values: VALUES.tools,
    });

    for (let pageNo = 1; pageNo <= 4; pageNo += 1) {
      const snap = (await session.computer({ action: "snapshot", page: pageNo })) as {
        outline?: string;
        truncated?: boolean;
      };
      if (String(snap.outline || "").includes("Experience level")) break;
      if (!snap.truncated) break;
    }
    const level = await session.computer({
      action: "select_option",
      query: "Experience level",
      text: VALUES.level,
    });
    console.log("select_option", {
      ok: (level as { ok?: boolean }).ok,
      detail: (level as { detail?: string }).detail,
    });

    await session.computer({ action: "click", query: VALUES.rating });
    await session.computer({ action: "set_date", query: "Date", text: VALUES.date });
    const time = await session.computer({
      action: "set_time",
      query: "Hour",
      text: VALUES.time,
    });
    console.log("set_time", {
      ok: (time as { ok?: boolean }).ok,
      detail: (time as { detail?: string }).detail,
    });

    for (let pageNo = 1; pageNo <= 4; pageNo += 1) {
      const snap = (await session.computer({ action: "snapshot", page: pageNo })) as {
        outline?: string;
        truncated?: boolean;
      };
      if (/Tell us about your project/i.test(String(snap.outline || ""))) break;
      if (!snap.truncated) break;
    }
    await session.computer({
      action: "type",
      query: "Tell us about your project",
      text: VALUES.project,
    });

    const beforeSubmit = await page.evaluate(() => {
      const itemValue = (heading: RegExp) => {
        const items = Array.from(document.querySelectorAll('[role="listitem"], .Qr7Oae'));
        for (const item of items) {
          const title = item.querySelector('[role="heading"]')?.textContent || "";
          if (!heading.test(title)) continue;
          const input = item.querySelector(
            "input:not([type=hidden]):not([type=radio]):not([type=checkbox]), textarea",
          );
          if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) {
            return input.value;
          }
        }
        return "";
      };
      const selectedLevels = Array.from(document.querySelectorAll('[role="option"]'))
        .filter((opt) => opt.getAttribute("aria-selected") === "true")
        .map((opt) => (opt.textContent || "").trim())
        .filter(Boolean);
      return {
        name: itemValue(/^Full name/i),
        email: itemValue(/^Email/i),
        age: itemValue(/^Age/i),
        language: document
          .querySelector('[role="radio"][aria-label="TypeScript"]')
          ?.getAttribute("aria-checked"),
        tools: ["Cursor", "Git", "Docker", "Figma", "VS Code"].filter(
          (label) =>
            document
              .querySelector(`[role="checkbox"][aria-label="${label}"]`)
              ?.getAttribute("aria-checked") === "true",
        ),
        level:
          selectedLevels.find((name) => name !== "Choose") || selectedLevels[0] || "",
        rating: document
          .querySelector('[role="radio"][aria-checked="true"][aria-label="4"]')
          ?.getAttribute("aria-label"),
        date: (document.querySelector('input[type="date"]') as HTMLInputElement | null)?.value,
        hour: (document.querySelector('input[aria-label="Hour"]') as HTMLInputElement | null)?.value,
        minute: (document.querySelector('input[aria-label="Minute"]') as HTMLInputElement | null)
          ?.value,
        project: itemValue(/Tell us about your project/i),
      };
    });
    console.log("pre-submit values", JSON.stringify(beforeSubmit, null, 2));

    const missing: string[] = [];
    if (beforeSubmit.name !== VALUES.name) missing.push("name");
    if (beforeSubmit.email !== VALUES.email) missing.push("email");
    if (beforeSubmit.age !== VALUES.age) missing.push("age");
    if (beforeSubmit.language !== "true") missing.push("language");
    if (beforeSubmit.tools.join(",") !== VALUES.tools.join(",")) missing.push("tools");
    if (beforeSubmit.level !== VALUES.level) missing.push("level");
    if (beforeSubmit.rating !== VALUES.rating) missing.push("rating");
    if (beforeSubmit.date !== VALUES.date) missing.push("date");
    if (beforeSubmit.hour !== "18" || beforeSubmit.minute !== "30") missing.push("time");
    if (!beforeSubmit.project.includes("AgentOS")) missing.push("project");
    if (missing.length) throw new Error(`fields incomplete: ${missing.join(", ")}`);

    await session.computer({ action: "click", query: "Submit" });
    await page.waitForTimeout(2000);
    const confirmation = await page.evaluate(() => document.body?.innerText?.slice(0, 800) ?? "");
    console.log("confirmation text:\n", confirmation);
    if (!/your response has been recorded/i.test(confirmation)) {
      throw new Error("did not see confirmation");
    }
    console.log("LIVE_GFORM_OK");
  } finally {
    await session.disconnect().catch(() => {});
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
