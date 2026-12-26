import { expect } from "@playwright/test";
import type { Browser, BrowserContextOptions, Locator, Page } from "@playwright/test";
import { Client } from "pg";
import { ACCESS_CODE } from "./demo.js";

export const origin = (name: "ORIGIN_ROOT" | "ORIGIN_CLUB" | "ORIGIN_ADMIN") => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} wasn't set by global setup`);
  return value;
};

// a full URL on each site, e.g. club("/book")
export const root = (path = "/") => `${origin("ORIGIN_ROOT")}${path}`;
export const club = (path = "/") => `${origin("ORIGIN_CLUB")}${path}`;
export const admin = (path = "/") => `${origin("ORIGIN_ADMIN")}${path}`;

export const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

// the same calls the browser makes: from the page's own site, marked as ours
export const fromSite = (site: string) => ({ origin: site, "x-requested-with": "wg-web" });

// a GET from inside the page, since Node can't always resolve club.localhost and admin.localhost
export async function readFromPage<T>(page: Page, url: string) {
  expect(new URL(page.url()).origin, "the page must be on the site it reads from").toBe(new URL(url).origin);
  return page.evaluate(async (target) => {
    const res = await fetch(target);
    return { status: res.status, body: (res.ok ? await res.json() : null) as T };
  }, url);
}

// each browser gets its own access cookie through the Live Link
export async function demoHub(browser: Browser, options: BrowserContextOptions = {}) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await page.goto(`${origin("ORIGIN_ROOT")}/enter/${ACCESS_CODE}`);
  await expect(page).toHaveURL(`${origin("ORIGIN_ROOT")}/demo`);
  return page;
}

// the tests go faster than people do, so they forget the app's rate limits rather than wait them out
async function forgetRateLimits() {
  const db = new Client({ connectionString: process.env.E2E_DATABASE_URL });
  await db.connect();
  try {
    await db.query("DELETE FROM rate_limit");
  } finally {
    await db.end();
  }
}

export async function resetDemo(page: Page) {
  await forgetRateLimits();
  const res = await page.request.post(`${origin("ORIGIN_ROOT")}/api/demo/reset`, {
    headers: fromSite(origin("ORIGIN_ROOT")),
    data: { confirm: "RESET" },
  });
  expect(res.status()).toBe(200);
}

// a reset from a browser of its own, closed again afterwards
export async function backToTheSeed(browser: Browser) {
  const hub = await demoHub(browser);
  await resetDemo(hub);
  await hub.context().close();
}

export async function fromDemoHub(browser: Browser, persona: string, options: BrowserContextOptions = {}) {
  const page = await demoHub(browser, options);
  // the story opens with the Owner, on the hub's one primary button
  const name = persona === "Owner (demo)" ? "Start as Owner" : `Use ${persona}`;
  await page.getByRole("button", { name }).click();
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

export const signInAhmad = (page: Page) => signInMember(page, "Ahmad Rizal");

// from the Demo Hub, with the persona card asking for the code and filling it in
export async function signInMember(page: Page, persona: string) {
  const card = page.getByRole("button", { name: `Use ${persona}` });
  await card.click();
  await expect(page).toHaveURL(new RegExp(`^${origin("ORIGIN_CLUB")}/sign-in`));
  const code = page.getByLabel("6-digit code");
  await forgetRateLimits();
  await card.click();
  await expect(code).toHaveValue(/^\d{6}$/);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(`${origin("ORIGIN_CLUB")}/`);
}

// the Demo Panel only moves forward, which is all the story needs
async function moveDemoClock(page: Page, move: (panel: Locator) => Promise<void>, now: RegExp) {
  const panel = page.getByRole("region", { name: "Demo Panel" });
  if (!(await panel.isVisible())) await page.getByRole("button", { name: /^Demo Panel/ }).click();
  await move(panel);
  await expect(panel.getByText(now)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Demo Panel/ }).click();
}

// a time later on the story day, e.g. "10:30"
export const setClock = (page: Page, time: string) =>
  moveDemoClock(
    page,
    async (panel) => {
      await panel.getByLabel("Set time (MYT)").fill(`2026-12-12T${time}`);
      await panel.getByRole("button", { name: "Set", exact: true }).click();
    },
    new RegExp(`^Now .*${time}$`),
  );

export const advanceClock = (page: Page, by: "+1 day" | "+7 days" | "+1 month") =>
  moveDemoClock(page, (panel) => panel.getByRole("button", { name: by }).click(), /^Now /);

// a page in the sidebar's Admin group, which stays folded until one of its pages is open
export async function openAdminPage(page: Page, name: string) {
  const main = page.getByRole("navigation", { name: "Main" });
  const link = main.getByRole("link", { name, exact: true });
  await expect(main.getByText("Admin", { exact: true })).toBeVisible();
  if (!(await link.isVisible())) await main.getByText("Admin", { exact: true }).click();
  await link.click();
}

// the demo's own pages are linked from the Demo Panel on every site
export async function openDemoPage(page: Page, name: string) {
  await page.getByRole("button", { name: /^Demo Panel/ }).click();
  await page.getByRole("region", { name: "Demo Panel" }).getByRole("link", { name }).click();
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

// Ahmad's Civic in G2 from 10:00, the Deposit paid on the mock page
export async function bookTheCivic(ahmad: Page) {
  await ahmad.goto(`${origin("ORIGIN_CLUB")}/book?size=M&branch=chr&services=fine_polish,ceramic_coating`);
  await ahmad.getByRole("radiogroup", { name: "Start time" }).getByRole("radio", { name: "10:00" }).click();
  await ahmad.getByText("I accept the Booking Terms").click();
  await ahmad.getByRole("button", { name: /^Pay RM\s100\.00 Deposit$/ }).click();
  await expect(ahmad).toHaveURL(new RegExp(`^${origin("ORIGIN_CLUB")}/pay/[0-9a-f-]{36}$`));
  await ahmad.getByRole("button", { name: "Simulate success" }).click();
  await expect(ahmad).toHaveURL(new RegExp(`^${origin("ORIGIN_CLUB")}/bookings/[0-9a-f-]{36}$`), { timeout: 10_000 });
}

// a Bay's row on the board, by its code
export const bayRow = (page: Page, code: string) =>
  page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: new RegExp(`^${code},`) }) });

// on the board: the Axia in G1 needs another hour; the board then says what moved
export async function extendTheAxia(page: Page) {
  await bayRow(page, "G1")
    .getByRole("button", { name: /BPP 7350/ })
    .click();
  const sheet = page.getByRole("dialog", { name: /BPP 7350/ });
  await sheet.getByRole("button", { name: "Add 30 minutes" }).click();
  await sheet.getByRole("button", { name: "Extend by 1 h" }).click();
  return page.getByRole("status", { name: "What just happened" });
}

// checks in today's Booking for the plate and returns the new Job's id
export async function checkIn(page: Page, plate: string) {
  await page.goto(`${origin("ORIGIN_ADMIN")}/check-in`);
  await page.getByRole("textbox", { name: "Phone or plate" }).fill(plate);
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByRole("region", { name: "Booking found" })).toContainText(plate);
  await page.getByRole("textbox", { name: "Mileage (km)" }).fill("48210");
  // a Booking made by staff has its Booking Terms ticked here
  const terms = page.getByText(/accepted the Booking Terms/);
  if (await terms.isVisible()) await terms.click();
  await page.getByRole("button", { name: "Check in", exact: true }).click();
  await expect(page).toHaveURL(/\/check-in\?job=[0-9a-f-]{36}$/);
  return new URL(page.url()).searchParams.get("job")!;
}

// checked in with a walk-round photo, the booked work confirmed in person and a Detailer on it
export async function startWork(page: Page, plate: string, detailer: string) {
  const jobId = await checkIn(page, plate);
  await page.getByLabel("Add before photos").setInputFiles(await photoFiles(page, ["walk-round.png"]));
  await expect(page.getByRole("region", { name: "Before photos" }).getByRole("img")).toHaveCount(1);
  await page.getByRole("button", { name: "Confirmed in person" }).click();
  const detailers = page.getByRole("radiogroup", { name: "Detailer" });
  await detailers.getByText(detailer, { exact: true }).click({ timeout: 10_000 });
  await page.getByRole("button", { name: "Assign" }).click();
  await expect(page.getByText(new RegExp(`^In progress with ${detailer}`))).toBeVisible();
  return jobId;
}

// Amir adds a progress photo and moves the Civic on to QC
export async function amirFinishes(browser: Browser) {
  const amir = await signInStaff(browser, "Amir", "/my-jobs", PHONE);
  await amir.getByRole("link", { name: /Honda Civic FE/ }).click();
  await expect(amir.getByRole("heading", { level: 1, name: "In Progress" })).toBeVisible();
  await amir.getByLabel("Photo", { exact: true }).setInputFiles(await photoFiles(amir, ["polish-progress.png"]));
  await expect(amir.getByRole("region", { name: "Progress photos" }).getByRole("img")).toHaveCount(1);
  await amir.getByRole("button", { name: "Send to QC" }).click();
  // it waits a few seconds for an Undo
  await expect(amir.getByRole("heading", { level: 1, name: "QC" })).toBeVisible({ timeout: 15_000 });
  await amir.context().close();
}

// on the Job's page: the after photos, then Pass QC
export async function passQc(page: Page) {
  const qc = page.getByRole("region", { name: "Quality check" });
  await qc.getByLabel("Add after photos").setInputFiles(await photoFiles(page, ["after-1.png", "after-2.png"]));
  await expect(qc.getByRole("img")).toHaveCount(2);
  await qc.getByRole("button", { name: "Pass QC" }).click();
  await expect(page.getByText(/^Ready for .+ to collect\.$/)).toBeVisible();
}

// Ahmad's bill for the Civic: 2,000 Points, then RM797.50 on the mock page
export async function payTheBill(ahmad: Page, jobId: string) {
  await ahmad.goto(`${origin("ORIGIN_CLUB")}/jobs/${jobId}`);
  await expect(ahmad.getByText("Your car is ready.")).toBeVisible();
  await ahmad.getByRole("slider", { name: "Points to use" }).fill("2000");
  await ahmad.getByRole("button", { name: /^Pay RM\s797\.50 online$/ }).click();
  await expect(ahmad).toHaveURL(new RegExp(`^${origin("ORIGIN_CLUB")}/pay/[0-9a-f-]{36}$`));
  await ahmad.getByRole("button", { name: "Simulate success" }).click();
  await expect(ahmad).toHaveURL(`${origin("ORIGIN_CLUB")}/jobs/${jobId}`, { timeout: 15_000 });
  await expect(ahmad.getByRole("region", { name: "Paid, waiting for collection" })).toBeVisible();
}

export async function handBack(desk: Page, jobId: string) {
  await desk.goto(`${origin("ORIGIN_ADMIN")}/jobs/${jobId}`);
  await desk.getByRole("button", { name: "Collect" }).click();
  await expect(desk.getByRole("region", { name: "Car handed back" })).toContainText(
    /has the car back\. Handed over at \d{2}:\d{2}\./,
  );
}
