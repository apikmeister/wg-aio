import { expect } from "@playwright/test";
import type { Browser, BrowserContextOptions, Page } from "@playwright/test";
import { ACCESS_CODE } from "./demo.js";

export const origin = (name: "ORIGIN_ROOT" | "ORIGIN_CLUB" | "ORIGIN_ADMIN") => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} wasn't set by global setup`);
  return value;
};

export const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

// the same calls the browser makes: from the page's own site, marked as ours
export const fromSite = (site: string) => ({ origin: site, "x-requested-with": "wg-web" });

// each browser gets its own access cookie through the Live Link
export async function demoHub(browser: Browser, options: BrowserContextOptions = {}) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await page.goto(`${origin("ORIGIN_ROOT")}/enter/${ACCESS_CODE}`);
  await expect(page).toHaveURL(`${origin("ORIGIN_ROOT")}/demo`);
  return page;
}

// back to the seed, waiting out the rate limit if an earlier beat reset a moment ago
export async function resetDemo(page: Page) {
  for (let attempt = 1; ; attempt++) {
    const res = await page.request.post(`${origin("ORIGIN_ROOT")}/api/demo/reset`, {
      headers: fromSite(origin("ORIGIN_ROOT")),
      data: { confirm: "RESET" },
    });
    if (res.status() !== 429 || attempt >= 3) {
      expect(res.status()).toBe(200);
      return;
    }
    const { retryAfterSeconds = 30 } = (await res.json()) as { retryAfterSeconds?: number };
    await page.waitForTimeout(retryAfterSeconds * 1000 + 500);
  }
}

export async function fromDemoHub(browser: Browser, persona: string, options: BrowserContextOptions = {}) {
  const page = await demoHub(browser, options);
  await page.getByRole("button", { name: `Use ${persona}` }).click();
  return page;
}

// a staff persona card fills in the password; signing in lands on their home page
export async function signInStaff(
  browser: Browser,
  persona: string,
  home: string,
  options: BrowserContextOptions = {},
) {
  const page = await fromDemoHub(browser, persona, options);
  await expect(page).toHaveURL(new RegExp(`^${origin("ORIGIN_ADMIN")}/sign-in`));
  await expect(page.getByLabel("Password")).not.toHaveValue("");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(`${origin("ORIGIN_ADMIN")}${home}`);
  return page;
}

export async function signInAhmad(page: Page) {
  await page.getByRole("button", { name: "Use Ahmad Rizal" }).click();
  await expect(page).toHaveURL(new RegExp(`^${origin("ORIGIN_CLUB")}/sign-in`));
  const code = page.getByLabel("6-digit code");
  const tooSoon = page.getByText(/^Wait \d+s before asking for another code\.$/);
  await page.getByRole("button", { name: "Use Ahmad Rizal" }).click();
  // an earlier beat asked for his code a moment ago, so the next one may have to wait
  await expect(code.or(tooSoon)).toBeVisible();
  if (await tooSoon.isVisible()) {
    const seconds = Number(/\d+/.exec(await tooSoon.innerText())?.[0] ?? 60);
    await page.waitForTimeout(seconds * 1000 + 1000);
    await page.getByRole("button", { name: "Use Ahmad Rizal" }).click();
  }
  await expect(code).toHaveValue(/^\d{6}$/);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(`${origin("ORIGIN_CLUB")}/`);
}

export async function fitsThePhone(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

// small generated pictures standing in for real photos, one per name
export async function photoFiles(page: Page, names: string[]) {
  const urls = await page.evaluate(
    (count) =>
      Array.from({ length: count }, (_, i) => {
        const canvas = document.createElement("canvas");
        canvas.width = 96;
        canvas.height = 64;
        const g = canvas.getContext("2d")!;
        g.fillStyle = ["#c0392b", "#2c3e50", "#7f8c8d", "#1f6f8b"][i % 4]!;
        g.fillRect(0, 0, 96, 64);
        g.fillStyle = "#fff";
        g.fillRect(12 + (i % 4) * 20, 20, 30, 8);
        return canvas.toDataURL("image/png");
      }),
    names.length,
  );
  return urls.map((url, i) => ({
    name: names[i]!,
    mimeType: "image/png",
    buffer: Buffer.from(url.split(",")[1]!, "base64"),
  }));
}
