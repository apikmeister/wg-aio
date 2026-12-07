import { expect, test } from "@playwright/test";
import type { Browser, BrowserContextOptions, Page } from "@playwright/test";
import { ACCESS_CODE } from "../support/demo.js";

const origin = (name: "ORIGIN_ROOT" | "ORIGIN_CLUB" | "ORIGIN_ADMIN") => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} wasn't set by global setup`);
  return value;
};

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
// Jessica Yap in the seed
const CX5_OWNER_PHONE = "011-0000 4006";

const fromSite = (site: string) => ({ origin: site, "x-requested-with": "wg-web" });

async function demoHub(browser: Browser, options: BrowserContextOptions = {}) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await page.goto(`${origin("ORIGIN_ROOT")}/enter/${ACCESS_CODE}`);
  await expect(page).toHaveURL(`${origin("ORIGIN_ROOT")}/demo`);
  return page;
}

// the earlier beats leave their own Bookings behind, so this one starts from the seed
async function resetDemo(page: Page) {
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

async function signInAhmad(page: Page) {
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

// beat 2: Ahmad's Civic in G2 from 10:00, so the CX-5 can't go there
async function bookTheCivic(ahmad: Page) {
  await ahmad.goto(`${origin("ORIGIN_CLUB")}/book?size=M&branch=chr&services=fine_polish,ceramic_coating`);
  await ahmad.getByRole("radiogroup", { name: "Start time" }).getByRole("radio", { name: "10:00" }).click();
  await ahmad.getByText("I accept the Booking Terms (version 2)").click();
  await ahmad.getByRole("button", { name: /^Pay RM\s100\.00 Deposit$/ }).click();
  await expect(ahmad).toHaveURL(new RegExp(`^${origin("ORIGIN_CLUB")}/pay/[0-9a-f-]{36}$`));
  await ahmad.getByRole("button", { name: "Simulate success" }).click();
  await expect(ahmad).toHaveURL(`${origin("ORIGIN_CLUB")}/`, { timeout: 10_000 });
}

async function signInBranchManager(browser: Browser) {
  const page = await demoHub(browser);
  await page.getByRole("button", { name: "Use Siew Ling" }).click();
  await expect(page).toHaveURL(new RegExp(`^${origin("ORIGIN_ADMIN")}/sign-in`));
  await expect(page.getByLabel("Password")).not.toHaveValue("");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(`${origin("ORIGIN_ADMIN")}/board`);
  return page;
}

async function checkIn(page: Page, plate: string) {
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
}

// the 10:00 Axia under way with Wei Jie, as the morning would have left it
async function startTheAxia(page: Page) {
  await checkIn(page, "BPP 7350");
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 48;
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#2c3e50";
    g.fillRect(0, 0, 64, 48);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  await page
    .getByLabel("Add before photos")
    .setInputFiles({ name: "walk-round.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await expect(page.getByRole("region", { name: "Before photos" }).getByRole("img")).toHaveCount(1);
  await page.getByRole("button", { name: "Confirmed in person" }).click();
  const detailers = page.getByRole("radiogroup", { name: "Detailer" });
  await detailers.getByText("Wei Jie", { exact: true }).click({ timeout: 10_000 });
  await page.getByRole("button", { name: "Assign" }).click();
  await expect(page.getByText(/^In progress with Wei Jie/)).toBeVisible();
}

// the Demo Panel only moves forward, which is all the story needs
async function setClock(page: Page, time: string) {
  const panel = page.getByRole("region", { name: "Demo Panel" });
  if (!(await panel.isVisible())) await page.getByRole("button", { name: /^Demo Panel/ }).click();
  await panel.getByLabel("Set time (MYT)").fill(`2026-12-12T${time}`);
  await panel.getByRole("button", { name: "Set", exact: true }).click();
  await expect(panel.getByText(new RegExp(`^Now .*${time}$`))).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: /^Demo Panel/ }).click();
}

async function fitsThePhone(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

const bayRow = (page: Page, code: string) =>
  page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: new RegExp(`^${code},`) }) });

test("beat 5: the overrun moves the CX-5 to F1, the Vios is a no-show, and the HR-V is pulled from the queue", async ({
  browser,
}) => {
  test.setTimeout(240_000);

  const hub = await demoHub(browser);
  await resetDemo(hub);
  const ahmad = await demoHub(browser, PHONE);
  await signInAhmad(ahmad);
  await bookTheCivic(ahmad);
  await ahmad.context().close();

  const manager = await signInBranchManager(browser);
  await checkIn(manager, "WXY 8812");
  await startTheAxia(manager);

  // 10:30: the 10:00 Vios hasn't come, so it's a no-show and F1 is free
  await manager.goto(`${origin("ORIGIN_ADMIN")}/board`);
  await setClock(manager, "10:30");
  const f1 = bayRow(manager, "F1");
  await expect(f1.getByRole("button", { name: /^Booking: .*WTV 1818.*No-show/ })).toBeVisible({ timeout: 10_000 });

  // 10:40: the HR-V at the head of the queue goes to the next free Bay, which the server finds is F1
  await setClock(manager, "10:40");
  const queue = manager.getByRole("region", { name: "Walk-in Queue" });
  await expect(queue.getByRole("listitem").first()).toContainText("VHR 5061");
  await queue.getByRole("button", { name: /^Pull Honda HR-V .*VHR 5061 into a Bay$/ }).click();
  await manager
    .getByRole("dialog", { name: /VHR 5061/ })
    .getByRole("button", { name: "Next free Bay" })
    .click();
  const done = manager.getByRole("status", { name: "What just happened" });
  await expect(done).toContainText(/VHR 5061 is in F1, 10:40–12:10/);
  await expect(f1.getByRole("button", { name: /VHR 5061.*10:40–12:10/ })).toBeVisible();
  await expect(queue.getByText("VHR 5061")).toHaveCount(0);

  // the Axia needs another hour, which clashes with the CX-5 at 13:00; it moves to F1 in the same step
  await bayRow(manager, "G1")
    .getByRole("button", { name: /BPP 7350/ })
    .click();
  const sheet = manager.getByRole("dialog", { name: /BPP 7350/ });
  await sheet.getByRole("button", { name: "Add 30 minutes" }).click();
  await sheet.getByRole("button", { name: "Extend by 1 h" }).click();
  await expect(done).toContainText(/BPP 7350 now runs to 14:00\./);
  await expect(done).toContainText(/VCX 5520 moved to F1 at the same time\./);
  await expect(bayRow(manager, "G1").getByRole("button", { name: /BPP 7350.*10:00–14:00/ })).toBeVisible();
  await expect(f1.getByRole("button", { name: /VCX 5520.*13:00–16:30/ })).toBeVisible();
  await expect(bayRow(manager, "G1").getByRole("button", { name: /VCX 5520/ })).toHaveCount(0);

  // the CX-5's owner has the "Booking moved" message in the Dev Inbox
  await hub.goto(`${origin("ORIGIN_ROOT")}/demo/inbox`);
  const phone = hub.getByRole("searchbox", { name: "Customer phone" });
  await phone.fill(CX5_OWNER_PHONE);
  await phone.press("Enter");
  const messages = hub.getByRole("list", { name: "Dev Inbox" }).getByRole("listitem");
  await expect(messages.filter({ hasText: /has moved to Bay F1\. The time stays the same\./ })).toHaveCount(1);
  await expect(messages.filter({ hasNotText: "+601100004006" })).toHaveCount(0);

  // on a phone the timeline scrolls inside its own box; the queue and the Walk-in screen fit the width
  await manager.setViewportSize(PHONE.viewport);
  await expect(queue).toBeVisible();
  await fitsThePhone(manager);
  await manager.goto(`${origin("ORIGIN_ADMIN")}/walk-ins`);
  await expect(manager.getByRole("form", { name: "Register a Walk-in" })).toBeVisible();
  await expect(manager.getByRole("region", { name: "Walk-in Queue" })).toContainText("BMB 3307");
  await fitsThePhone(manager);

  await manager.context().close();
  await hub.context().close();
});
