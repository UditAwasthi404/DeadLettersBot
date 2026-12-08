/**
 * Readback honesty for the form harness: a value that did not stick, a side
 * effect that could not be undone, or a widget the harness cannot really drive
 * must come back ok:false instead of a claimed success.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chromium, type Browser, type Page } from "playwright";
import {
  buildFormModel,
  fillForm,
  formatFormModelLines,
  setField,
} from "./interaction-harness.ts";

async function chromiumLaunchable(): Promise<boolean> {
  try {
    const browser = await chromium.launch({ headless: true });
    await browser.close();
    return true;
  } catch {
    return false;
  }
}

const launched = await chromiumLaunchable();
let browser: Browser | undefined;

beforeAll(async () => {
  if (launched) browser = await chromium.launch({ headless: true });
});

afterAll(async () => {
  await browser?.close();
});

async function withPage(html: string, run: (page: Page) => Promise<void>): Promise<void> {
  const page = await browser!.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await page.setContent(`<!doctype html><html><body>${html}</body></html>`);
    await run(page);
  } finally {
    await page.close();
  }
}

const value = (page: Page, selector: string) => page.locator(selector).inputValue();

describe("form harness readback honesty", () => {
  test.skipIf(!launched)("a field that truncates the value reports what it kept, not success", async () => {
    await withPage(
      `<label>Full name <input id="full"></label>
       <script>
         const full = document.getElementById("full");
         full.addEventListener("input", () => { if (full.value.length > 4) full.value = full.value.slice(0, 4); });
       </script>`,
      async (page) => {
        const result = await setField(page, { label: "Full name", value: "Udit Awasthi" });
        expect(result.ok).toBe(false);
        expect(result.finalValue).toBe("Udit");
        expect(result.reason).toContain("could not set");
        expect(result.attempts.every((attempt) => !attempt.ok)).toBe(true);
      },
    );
  }, 30_000);

  test.skipIf(!launched)("a listbox whose options do nothing is not reported as chosen", async () => {
    await withPage(
      `<div class="item"><h3>Plan</h3>
         <div id="plan" role="listbox" aria-label="Plan" aria-expanded="false" tabindex="0">
           <span>Choose</span><div role="option">Free</div><div role="option">Pro</div>
         </div>
       </div>`,
      async (page) => {
        const before = await buildFormModel(page);
        expect(before.fields.find((f) => f.label === "Plan")?.value).toBe("");
        const result = await setField(page, { label: "Plan", value: "Pro" });
        expect(result.ok).toBe(false);
        expect(result.finalValue).toBe("");
      },
    );
  }, 30_000);

  test.skipIf(!launched)("a value an async validator clears again did not stick", async () => {
    await withPage(
      `<label>Promo code <input id="promo"></label>
       <script>
         const promo = document.getElementById("promo");
         let timer;
         promo.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { promo.value = ""; }, 120); });
       </script>`,
      async (page) => {
        const result = await setField(page, { label: "Promo code", value: "SAVE10" });
        expect(result.ok).toBe(false);
        expect(result.finalValue).toBe("");
        expect(await value(page, "#promo")).toBe("");
      },
    );
  }, 30_000);

  test.skipIf(!launched)("an ARIA slider without keyboard support is not forged", async () => {
    await withPage(
      `<div class="item"><h3>Volume</h3>
         <div role="slider" aria-label="Volume" aria-valuemin="0" aria-valuemax="10" aria-valuenow="2" tabindex="0"
              style="width:200px;height:20px;background:#ddd"></div>
       </div>`,
      async (page) => {
        const result = await setField(page, { label: "Volume", value: "4" });
        expect(result.ok).toBe(false);
        expect(await page.locator('[role="slider"]').getAttribute("aria-valuenow")).toBe("2");
      },
    );
  }, 30_000);

  test.skipIf(!launched)("a date picker with no calendar cells is not forged", async () => {
    await withPage(
      `<button type="button" class="date-picker-trigger" aria-label="Pick a date" data-value="">Pick a date</button>`,
      async (page) => {
        const result = await setField(page, { label: "Pick a date", value: "2026-12-15" });
        expect(result.ok).toBe(false);
        const trigger = page.locator(".date-picker-trigger");
        expect(await trigger.getAttribute("data-value")).toBe("");
        expect((await trigger.textContent())?.trim()).toBe("Pick a date");
      },
    );
  }, 30_000);
});

describe("form harness collateral rollback honesty", () => {
  test.skipIf(!launched)("a field another field clears is restored, verified, and reported", async () => {
    await withPage(
      `<label>Coupon <input id="coupon" value="SAVE10"></label>
       <label>Email <input id="email"></label>
       <script>
         document.getElementById("email").addEventListener("input", () => { document.getElementById("coupon").value = ""; });
       </script>`,
      async (page) => {
        const result = await setField(page, { label: "Email", value: "ada@example.com" });
        expect(result.ok).toBe(true);
        expect(result.finalValue).toBe("ada@example.com");
        expect(result.collateral).toEqual([
          expect.objectContaining({ label: "Coupon", from: "SAVE10", to: "", restored: true }),
        ]);
        expect(await value(page, "#coupon")).toBe("SAVE10");
      },
    );
  }, 30_000);

  test.skipIf(!launched)("a dependent field that cannot be put back fails honestly", async () => {
    await withPage(
      `<label>Country <select id="country"><option value="">Choose</option><option>India</option><option>USA</option></select></label>
       <label>State <select id="state"><option>California</option><option>Texas</option></select></label>
       <script>
         const states = { India: ["Maharashtra", "Karnataka"], USA: ["California", "Texas"] };
         document.getElementById("country").addEventListener("change", (event) => {
           const list = states[event.target.value] || [];
           document.getElementById("state").innerHTML = list.map((s) => "<option>" + s + "</option>").join("");
         });
       </script>`,
      async (page) => {
        const result = await setField(page, { label: "Country", value: "India" });
        expect(result.ok).toBe(false);
        expect(result.finalValue).toBe("India");
        expect(result.reason).toContain("could not be undone");
        expect(result.collateral).toEqual([
          expect.objectContaining({ label: "State", from: "California", to: "Maharashtra", restored: false }),
        ]);
      },
    );
  }, 30_000);

  test.skipIf(!launched)("rolling back an unchosen radio group never picks its first option", async () => {
    await withPage(
      `<label>Express shipping <input type="checkbox" id="express"></label>
       <div class="item"><h3>Carrier</h3>
         <div role="radiogroup" aria-label="Carrier">
           <div role="radio" aria-checked="false" aria-label="Post">Post</div>
           <div role="radio" aria-checked="false" aria-label="Courier">Courier</div>
         </div>
       </div>
       <script>
         document.getElementById("express").addEventListener("change", () => {
           document.querySelector('[aria-label="Courier"]').setAttribute("aria-checked", "true");
         });
       </script>`,
      async (page) => {
        const result = await setField(page, { label: "Express shipping", value: "yes" });
        expect(result.ok).toBe(false);
        expect(result.collateral).toEqual([
          expect.objectContaining({ label: "Carrier", from: "", to: "Courier", restored: false }),
        ]);
        expect(await page.locator('[aria-label="Post"]').getAttribute("aria-checked")).toBe("false");
        expect(await page.locator('[aria-label="Courier"]').getAttribute("aria-checked")).toBe("true");
      },
    );
  }, 30_000);

  test.skipIf(!launched)("fill_form re-reads every row and fails one a later field undid", async () => {
    await withPage(
      `<fieldset aria-label="Tools"><legend>Tools</legend>
         <label><input type="checkbox" value="Cursor"> Cursor</label>
         <label><input type="checkbox" value="Git"> Git</label>
       </fieldset>`,
      async (page) => {
        const filled = await fillForm(page, { Tools: "Cursor, Git", Cursor: "no" });
        expect(filled.ok).toBe(false);
        const [tools, cursor] = filled.results;
        expect(cursor?.ok).toBe(true);
        expect(tools?.ok).toBe(false);
        expect(tools?.finalValue).toBe("Git");
        expect(tools?.reason).toContain("changed after it was set");
      },
    );
  }, 30_000);
});

describe("form harness targeting", () => {
  const reactSelectLike = `
    <div class="item"><label id="fw-label" for="fw-input">Framework</label>
      <div class="container">
        <div class="control">
          <div class="value">
            <div class="placeholder" id="fw-placeholder">Select...</div>
            <div class="single-value" hidden></div>
            <div class="input-wrap"><input id="fw-input" role="combobox" aria-expanded="false" aria-autocomplete="list" autocomplete="off"></div>
          </div>
        </div>
        <div class="menu" id="fw-listbox" role="listbox" hidden></div>
      </div>
    </div>
    <script>
      const options = ["React", "React Native", "Vue"];
      const input = document.getElementById("fw-input");
      const menu = document.getElementById("fw-listbox");
      const single = document.querySelector(".single-value");
      const placeholder = document.getElementById("fw-placeholder");
      const close = () => { menu.hidden = true; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-controls"); };
      const render = () => {
        const q = input.value.toLowerCase();
        const list = options.filter((o) => o.toLowerCase().includes(q));
        menu.innerHTML = list.map((o) => '<div role="option" aria-selected="false">' + o + "</div>").join("");
        if (!list.length) return close();
        menu.hidden = false;
        input.setAttribute("aria-expanded", "true");
        input.setAttribute("aria-controls", "fw-listbox");
        menu.querySelectorAll('[role="option"]').forEach((opt) => opt.addEventListener("click", () => {
          single.textContent = opt.textContent;
          single.hidden = false;
          placeholder.hidden = true;
          input.value = "";
          close();
        }));
      };
      menu.addEventListener("mousedown", (event) => event.preventDefault());
      input.addEventListener("input", render);
      input.addEventListener("focus", render);
      input.addEventListener("blur", () => setTimeout(() => { input.value = ""; close(); }, 0));
    </script>`;

  test.skipIf(!launched)("a React-Select style combobox reads its committed choice, not the filter text", async () => {
    await withPage(reactSelectLike, async (page) => {
      const missing = await setField(page, { label: "Framework", value: "Angular" });
      expect(missing.ok).toBe(false);
      expect(missing.finalValue).toBe("");

      const chosen = await setField(page, { label: "Framework", value: "React" });
      expect(chosen.ok).toBe(true);
      expect(chosen.finalValue).toBe("React");
      expect(await page.locator(".single-value").textContent()).toBe("React");

      const model = await buildFormModel(page);
      const field = model.fields.find((f) => f.label === "Framework");
      expect(field?.kind).toBe("custom-combobox");
      expect(field?.value).toBe("React");
    });
  }, 45_000);

  test.skipIf(!launched)("duplicate labels resolve to distinct elements by stable id", async () => {
    await withPage(
      `<section><h3>Billing</h3><label>Email <input name="email"></label></section>
       <section><h3>Shipping</h3><label>Email <input name="email"></label></section>`,
      async (page) => {
        const model = await buildFormModel(page);
        const emails = model.fields.filter((f) => f.label === "Email");
        expect(emails).toHaveLength(2);
        expect(emails[0]!.selector).not.toBe(emails[1]!.selector);
        const result = await setField(page, { label: emails[1]!.id, value: "ship@example.com" });
        expect(result.ok).toBe(true);
        expect(await page.locator("section").nth(0).locator("input").inputValue()).toBe("");
        expect(await page.locator("section").nth(1).locator("input").inputValue()).toBe("ship@example.com");
      },
    );
  }, 30_000);

  test.skipIf(!launched)("field ids survive rebuilds and fields inserted before them", async () => {
    await withPage(`<div id="wrap"><label>First <input id="a"></label></div>`, async (page) => {
      const first = (await buildFormModel(page)).fields.find((f) => f.label === "First")!.id;
      await page.evaluate(() => {
        document.getElementById("wrap")!.insertAdjacentHTML("afterbegin", '<label>Zero <input id="z"></label>');
      });
      const after = await buildFormModel(page);
      expect(after.fields.find((f) => f.label === "First")?.id).toBe(first);
      expect(after.fields.find((f) => f.label === "Zero")?.id).not.toBe(first);
    });
  }, 30_000);

  test.skipIf(!launched)("set_field by accessibility ref uses the ref's field", async () => {
    await withPage(`<label>Nickname <input id="nick"></label><label>City <input id="city"></label>`, async (page) => {
      const result = await setField(page, {
        ref: "@e7",
        label: "@e7",
        value: "Kitty",
        refs: [
          { ref: "@e7", name: "Nickname", role: "textbox" },
          { ref: "@e8", name: "City", role: "textbox" },
        ],
      });
      expect(result.ok).toBe(true);
      expect(await value(page, "#nick")).toBe("Kitty");
      expect(await value(page, "#city")).toBe("");
    });
  }, 30_000);

  test.skipIf(!launched)("password values are masked in results and outlines", async () => {
    await withPage(`<label>Password <input type="password" id="pw"></label>`, async (page) => {
      const result = await setField(page, { label: "Password", value: "hunter22" });
      expect(result.ok).toBe(true);
      expect(result.finalValue).toBe("••••");
      expect(JSON.stringify(result)).not.toContain("hunter22");
      expect(formatFormModelLines(await buildFormModel(page))).not.toContain("hunter22");
      expect(await value(page, "#pw")).toBe("hunter22");
    });
  }, 30_000);
});
