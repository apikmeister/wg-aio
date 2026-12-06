import { expect, test } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import { ACCESS_CODE } from "../support/demo.js";

const origin = (name: "ORIGIN_ROOT" | "ORIGIN_CLUB" | "ORIGIN_ADMIN") => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} wasn't set by global setup`);
  return value;
};

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

// each browser gets its own access cookie through the Live Link, then a persona card from the Demo Hub
async function fromDemoHub(browser: Browser, persona: string, options = {}) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await page.goto(`${origin("ORIGIN_ROOT")}/enter/${ACCESS_CODE}`);
  await expect(page).toHaveURL(`${origin("ORIGIN_ROOT")}/demo`);
  await page.getByRole("button", { name: `Use ${persona}` }).click();
  return page;
}

async function signInAhmad(browser: Browser) {
  const page = await fromDemoHub(browser, "Ahmad Rizal", PHONE);
  await expect(page).toHaveURL(new RegExp(`^${origin("ORIGIN_CLUB")}/sign-in`));
  // the card sends a real code to the Dev Inbox and reads it back into the form
  await page.getByRole("button", { name: "Use Ahmad Rizal" }).click();
  await expect(page.getByLabel("6-digit code")).toHaveValue(/^\d{6}$/);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(`${origin("ORIGIN_CLUB")}/`);
  return page;
}

async function signInFrontDesk(browser: Browser) {
  const page = await fromDemoHub(browser, "Nadia");
  await expect(page).toHaveURL(new RegExp(`^${origin("ORIGIN_ADMIN")}/sign-in`));
  await expect(page.getByLabel("Password")).not.toHaveValue("");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(`${origin("ORIGIN_ADMIN")}/board`);
  await expect(page.getByRole("grid", { name: /Bay board/ })).toBeVisible();
  return page;
}

async function fitsThePhone(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

// what the public site's "Book in WG Club" dialog hands over, with a doctored total added
const HANDOFF = "/book?size=M&branch=chr&services=fine_polish,ceramic_coating&total=1&price=0.01&deposit=0";

test("beat 2: Ahmad books his Civic with a Deposit on his phone, and the board shows it", async ({ browser }) => {
  test.setTimeout(120_000);
  const ahmad = await signInAhmad(browser);
  const frontDesk = await signInFrontDesk(browser);

  // home: Points and the Garage, from the seed
  await expect(ahmad.getByRole("heading", { level: 1, name: "Welcome back" })).toBeVisible();
  await expect(ahmad.getByRole("region", { name: "Points" })).toContainText("Gold");
  await expect(ahmad.getByRole("region", { name: "Garage" })).toContainText("WXY 8812");
  await fitsThePhone(ahmad);

  // the hand-off picks the car, Branch and Services; the doctored total changes nothing
  await ahmad.goto(`${origin("ORIGIN_CLUB")}${HANDOFF}`);
  await expect(ahmad.getByRole("radio", { name: /Honda Civic FE/ })).toBeChecked();
  await expect(ahmad.getByRole("radio", { name: /Cheras/ })).toBeChecked();
  const total = ahmad.getByRole("region", { name: "Total" });
  await expect(total).toContainText(/RM\s997\.50/);
  await expect(total).toContainText(/RM\s100\.00/);
  await expect(ahmad.getByText(/RM\s(1\.00|0\.01|0\.00)/)).toHaveCount(0);

  // partway through he switches to Bahasa Melayu; it's saved to his Login and the cookie follows
  const saved = ahmad.waitForResponse(
    (r) => r.url().endsWith("/api/club/profile/preferences") && r.request().method() === "PUT",
  );
  await ahmad.getByRole("radio", { name: "Bahasa Melayu" }).click();
  expect((await saved).status()).toBe(200);
  await expect(ahmad.getByRole("heading", { level: 1, name: "Tempahan Baharu" })).toBeVisible();
  const cookies = await ahmad.context().cookies(origin("ORIGIN_CLUB"));
  expect(cookies.find((c) => c.name === "__Host-wg_lang")?.value).toBe("ms");
  // still the same picks, and still the server's total
  await expect(ahmad.getByRole("region", { name: "Jumlah" })).toContainText(/RM\s997\.50/);
  await fitsThePhone(ahmad);

  // the first time offered: the Demo Clock has moved on from 08:30, so 10:00 may have gone
  const times = ahmad.getByRole("radiogroup", { name: "Masa mula" });
  const first = times.getByRole("radio", { disabled: false }).first();
  const startsAt = (await first.textContent())!.trim();
  await first.click();
  // the seed has Ahmad on the current Booking Terms already, so there's nothing to tick
  await expect(ahmad.getByText("Anda telah menerima Terma Tempahan semasa.")).toBeVisible();

  const posted = ahmad.waitForRequest((r) => r.url().endsWith("/api/club/bookings") && r.method() === "POST");
  await ahmad.getByRole("button", { name: /^Bayar Deposit RM\s100\.00$/ }).click();
  const body = (await posted).postDataJSON() as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(["branchId", "serviceIds", "start", "vehicleId"]);

  // the Tentative Booking lands on G2 within one poll of the board, give or take the round trip
  const g2 = frontDesk.getByRole("row").filter({ has: frontDesk.getByRole("rowheader", { name: /^G2/ }) });
  const civic = g2.getByRole("button", { name: new RegExp(`WXY 8812, Ahmad Rizal, ${startsAt}–`) });
  await expect(civic).toBeVisible({ timeout: 3_500 });
  await expect(civic).toHaveAccessibleName(/Tentative/);

  // the mock payment page: the server's amount, a running hold, then a simulated DuitNow payment
  await expect(ahmad).toHaveURL(new RegExp(`^${origin("ORIGIN_CLUB")}/pay/[0-9a-f-]{36}$`));
  await expect(ahmad.getByRole("heading", { level: 1, name: "Bayar Deposit" })).toBeVisible();
  await expect(ahmad.getByText(/^RM\s100\.00$/)).toBeVisible();
  await expect(ahmad.getByRole("timer")).toHaveText(/^1[0-5]:\d\d$/);
  await expect(ahmad.getByRole("radio", { name: "DuitNow QR" })).toBeChecked();
  await fitsThePhone(ahmad);
  await ahmad.getByRole("button", { name: "Simulasi berjaya" }).click();
  await expect(ahmad.getByRole("heading", { name: "Tempahan disahkan" })).toBeVisible();

  // then home, with the visit and its check-in QR
  await expect(ahmad).toHaveURL(`${origin("ORIGIN_CLUB")}/`, { timeout: 10_000 });
  const next = ahmad.getByRole("region", { name: "Lawatan seterusnya" });
  await expect(next).toContainText(`Sab, 12 Dis 2026, ${startsAt}`);
  await expect(next.getByRole("img", { name: /QR daftar masuk/ })).toBeVisible();

  await expect(civic).toHaveAccessibleName(/Confirmed/, { timeout: 3_500 });

  // the language stays on the next first paint, from the Login and the cookie
  await ahmad.reload();
  await expect(ahmad.getByRole("heading", { level: 1, name: "Selamat kembali" })).toBeVisible();
  await expect(ahmad.locator("html")).toHaveAttribute("lang", "ms");

  await ahmad.context().close();
  await frontDesk.context().close();
});
