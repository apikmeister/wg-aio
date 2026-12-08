import { expect, test } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import {
  amirFinishes,
  bookTheCivic,
  demoHub,
  fitsThePhone,
  handBack,
  origin,
  passQc,
  payTheBill,
  PHONE,
  resetDemo,
  signInAhmad,
  signInStaff,
  startWork,
} from "../support/pages.js";

const club = (path: string) => `${origin("ORIGIN_CLUB")}${path}`;

// booked, worked on, passed QC, paid with Points and online, and handed back
async function collectTheCivic(browser: Browser, ahmad: Page) {
  await bookTheCivic(ahmad);
  const desk = await signInStaff(browser, "Nadia", "/board");
  const jobId = await startWork(desk, "WXY 8812", "Amir");
  await amirFinishes(browser);
  const manager = await signInStaff(browser, "Siew Ling", "/board");
  await manager.goto(`${origin("ORIGIN_ADMIN")}/jobs/${jobId}`);
  await passQc(manager);
  await manager.context().close();
  await payTheBill(ahmad, jobId);
  await handBack(desk, jobId);
  await desk.context().close();
}

async function sevenDaysLater(page: Page) {
  await page.getByRole("button", { name: /^Demo Panel/ }).click();
  const panel = page.getByRole("region", { name: "Demo Panel" });
  await panel.getByRole("button", { name: "+7 days" }).click();
  await expect(panel.getByText(/^Now /)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Demo Panel/ }).click();
}

test("beat 7: Ahmad's Points arrive Pending, he moves up to Platinum live, and +7 days makes them spendable", async ({
  browser,
}) => {
  test.setTimeout(300_000);

  const hub = await demoHub(browser);
  await resetDemo(hub);
  await hub.context().close();
  const ahmad = await demoHub(browser, PHONE);
  await signInAhmad(ahmad);
  await collectTheCivic(browser, ahmad);

  // RM897.50 paid × 1.25 at Gold = 1,121 Points, Pending for a week
  await ahmad.goto(club("/"));
  const card = ahmad.getByRole("region", { name: "Points" });
  await expect(card).toContainText(/1,121 Points pending, available Sat, 19 Dec 2026/);
  // the Pending Points already count, so Qualifying crosses 10,000 and home says so
  const moment = ahmad.getByRole("region", { name: "You're Platinum" });
  await expect(moment).toContainText("from Gold to Platinum");
  await fitsThePhone(ahmad);

  await card.getByRole("link", { name: "See your Points" }).click();
  await expect(ahmad).toHaveURL(club("/points"));
  await expect(ahmad.getByRole("region", { name: "Ready to spend" })).toContainText("1,460");
  await expect(ahmad.getByRole("region", { name: "Pending" })).toContainText(
    "1,121 Points pending, available Sat, 19 Dec 2026",
  );
  await expect(ahmad.getByRole("region", { name: "History" }).getByRole("listitem").first()).toContainText("+1,121");
  await fitsThePhone(ahmad);

  // back Home the moment is still waiting, since he hasn't closed it
  await ahmad.getByRole("link", { name: /Back to Home/ }).click();
  await moment.getByRole("link", { name: "See your new benefits" }).click();
  await expect(ahmad).toHaveURL(club("/tier"));
  await expect(moment).toContainText("from Gold to Platinum");
  await expect(ahmad.getByRole("region", { name: "Your Tier" })).toContainText(
    "10,261 Qualifying Points in the last 12 months",
  );
  await fitsThePhone(ahmad);
  const seen = ahmad.waitForResponse((r) => r.url().endsWith("/api/club/tier/seen") && r.ok());
  await moment.getByRole("button", { name: "Got it" }).click();
  await seen;
  await expect(moment).toHaveCount(0);

  // closed once, it doesn't come back
  await ahmad.reload();
  await expect(ahmad.getByRole("region", { name: "Your Tier" })).toContainText("Platinum");
  await expect(moment).toHaveCount(0);
  await ahmad.getByRole("link", { name: /Back to Home/ }).click();
  await expect(card).toBeVisible();
  await expect(moment).toHaveCount(0);

  // a week on, the sale can't be refunded any more and the Points are spendable
  await card.getByRole("link", { name: "See your Points" }).click();
  await expect(ahmad.getByRole("region", { name: "Ready to spend" })).toContainText("1,460");
  await sevenDaysLater(ahmad);
  await expect(ahmad.getByRole("region", { name: "Ready to spend" })).toContainText("2,581");
  await expect(ahmad.getByRole("region", { name: "Pending" })).toHaveCount(0);

  // once more on the phone, in dark mode and BM
  await ahmad.goto(club("/"));
  await ahmad.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(ahmad.locator("html")).toHaveClass(/\bdark\b/);
  await ahmad.getByRole("radio", { name: "Bahasa Melayu" }).click();
  await expect(ahmad.getByRole("heading", { level: 1, name: "Selamat kembali" })).toBeVisible();
  await fitsThePhone(ahmad);

  await ahmad.getByRole("link", { name: "Lihat Mata anda" }).click();
  await expect(ahmad.getByRole("heading", { level: 1, name: "Mata" })).toBeVisible();
  await expect(ahmad.getByRole("region", { name: "Sedia dibelanjakan" })).toContainText("2,581");
  await expect(ahmad.locator("html")).toHaveClass(/\bdark\b/);
  await fitsThePhone(ahmad);

  await ahmad.goto(club("/tier"));
  await expect(ahmad.getByRole("region", { name: "Tahap anda" })).toContainText("Platinum");
  await expect(ahmad.getByRole("region", { name: "Faedah" })).toBeVisible();
  await expect(ahmad.getByRole("region", { name: "Anda kini Platinum" })).toHaveCount(0);
  await fitsThePhone(ahmad);

  await ahmad.context().close();
});
