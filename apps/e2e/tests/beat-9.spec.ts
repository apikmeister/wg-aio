import { expect, test } from "@playwright/test";
import type { Browser, Locator, Page } from "@playwright/test";
import { PERSONA_PASSWORD } from "../support/demo.js";
import {
  backToTheSeed,
  admin,
  amirFinishes,
  extendTheAxia,
  fitsThePhone,
  handBack,
  passQc,
  PHONE,
  root,
  setClock,
  signInStaff,
  startWork,
} from "../support/pages.js";

// Front Desk books Ahmad's Civic at the counter, so he needn't be sent another sign-in code
async function bookTheCivicForAhmad(desk: Page) {
  await desk.goto(admin("/bookings/new"));
  await desk.getByRole("textbox", { name: "Customer's mobile number" }).fill("011-0000 1001");
  await desk.getByRole("button", { name: "Find" }).click();
  await desk
    .getByText(/Honda Civic FE/)
    .first()
    .click();
  await desk.getByText("Fine Polish", { exact: true }).first().click();
  await desk.getByText("Ceramic Coating", { exact: true }).first().click();
  await desk.getByRole("radiogroup", { name: "Start time" }).getByRole("radio", { name: "10:00" }).click();
  await desk.getByRole("radiogroup", { name: "Deposit" }).getByText("Take it at the counter now").click();
  await desk.getByRole("radiogroup", { name: "Payment method" }).getByText("Debit card", { exact: true }).click();
  await desk.getByRole("button", { name: "Make the Booking" }).click();
  await expect(desk.getByRole("status", { name: "Booked" })).toContainText("Bay G2");
}

// 2,000 of his Points and the rest by DuitNow QR, taken at the counter
async function payAtTheCounter(desk: Page, jobId: string) {
  await desk.goto(admin(`/jobs/${jobId}/checkout`));
  await desk.getByRole("slider", { name: "Points to use" }).fill("2000");
  await expect(
    desk.getByRole("group", { name: "Payment 1" }).getByRole("textbox", { name: "Amount (RM)" }),
  ).toHaveValue("797.50");
  await desk.getByRole("button", { name: /^Take RM\s797\.50$/ }).click();
  await expect(desk.getByRole("region", { name: "Paid" })).toBeVisible();
}

// the day so far: the Civic booked and worked on, the Axia's overrun moving the CX-5, QC passed and the bill paid
async function theDaySoFar(browser: Browser) {
  const desk = await signInStaff(browser, "Nadia", "/board");
  await bookTheCivicForAhmad(desk);
  const jobId = await startWork(desk, "WXY 8812", "Amir");
  await startWork(desk, "BPP 7350", "Wei Jie");

  const manager = await signInStaff(browser, "Siew Ling", "/board");
  await setClock(manager, "10:40");
  await expect(await extendTheAxia(manager)).toContainText(/VCX 5520 moved to F1 at the same time\./);

  await amirFinishes(browser);
  await manager.goto(admin(`/jobs/${jobId}`));
  await passQc(manager);
  await manager.context().close();
  await payAtTheCounter(desk, jobId);
  await handBack(desk, jobId);
  await desk.context().close();
}

async function onlyAction(filters: Locator, action: string) {
  await filters.getByRole("button", { name: /Action$/ }).click();
  await filters.page().getByRole("option", { name: action, exact: true }).click();
}

test("beat 9: the Owner reviews today's audit log, approves the +800, checks Sign-in security and opens How it's built", async ({
  browser,
}) => {
  test.setTimeout(600_000);

  await backToTheSeed(browser);
  await theDaySoFar(browser);

  // today's log on the Demo Clock, each entry with the real time beside it
  const owner = await signInStaff(browser, "Owner (demo)", "/");
  await owner.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Audit log" }).click();
  await expect(owner.getByRole("heading", { level: 1, name: "Audit log" })).toBeVisible();
  await expect(owner.getByLabel("Day")).toHaveValue("2026-12-12");
  const filters = owner.getByRole("group", { name: "Filters" });
  const entries = owner.getByRole("list", { name: "Entries" }).getByRole("listitem");
  await expect(entries.first()).toContainText(/Demo Clock: Sat, 12 Dec 2026, \d\d:\d\d/);
  await expect(entries.first()).toContainText(/Real time: /);

  // the CX-5 moved by the overrun, G1 to F1
  await onlyAction(filters, "Booking moved automatically");
  const move = entries.filter({ hasText: "Siew Ling" });
  await expect(move).toHaveCount(1);
  await move.getByRole("button", { name: "Show details" }).click();
  await expect(move.getByRole("region", { name: "Before" })).toContainText("G1");
  await expect(move.getByRole("region", { name: "After" })).toContainText("F1");

  // the QC pass and Ahmad's Points
  await onlyAction(filters, "QC");
  await expect(entries.filter({ hasText: "Ahmad Rizal" }).filter({ hasText: "Siew Ling" })).toHaveCount(1);
  await onlyAction(filters, "Points spent");
  const spent = entries.filter({ hasText: "Ahmad Rizal" });
  await expect(spent).toHaveCount(1);
  await spent.getByRole("button", { name: "Show details" }).click();
  await spent.getByRole("button", { name: "Only entries about Ahmad Rizal" }).click();
  await expect(filters.getByText("Customer: Ahmad Rizal")).toBeVisible();
  await expect(entries).toHaveCount(1);

  // Siew Ling's +800 Compensation waits for the Owner's password
  await owner.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Adjustment Requests" }).click();
  const request = owner
    .getByRole("region", { name: "Waiting for a decision" })
    .getByRole("article")
    .filter({ hasText: "+800 Points" });
  await expect(request).toContainText("Compensation");
  await expect(request).toContainText("Asked by Siew Ling, Cheras");
  await request.getByLabel("Your password").fill("not-the-password");
  await request.getByRole("button", { name: "Approve" }).click();
  await expect(request.getByText("That isn't your password. Nothing changed.")).toBeVisible();
  await request.getByLabel("Your password").fill(PERSONA_PASSWORD);
  await request.getByRole("button", { name: "Approve" }).click();
  await expect(owner.getByText(/^Approved \+800 Points for .+\.$/)).toBeVisible();
  await expect(
    owner.getByRole("region", { name: "Decided" }).getByRole("article").filter({ hasText: "+800 Points" }),
  ).toContainText("Approved by Owner (demo)");

  // the approval is in the log, with Siew Ling as the requester and the Owner as approver
  await owner.goto(admin("/audit"));
  await onlyAction(filters, "Points adjusted");
  const adjusted = entries.filter({ hasText: "Siew Ling" });
  await expect(adjusted).toHaveCount(1);
  await adjusted.getByRole("button", { name: "Show details" }).click();
  await expect(adjusted).toContainText("Approved by Owner (demo)");

  // who signed in, the sessions open on both sites, and the baseline
  await owner.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sign-in security" }).click();
  await expect(owner.getByRole("region", { name: "Recent sign-ins" })).toContainText("Owner (demo)");
  await expect(
    owner.getByRole("region", { name: "Active on WG Admin" }).getByText("This session", { exact: true }),
  ).toHaveCount(1);
  await expect(owner.getByRole("region", { name: "Active on WG Club" })).toBeVisible();
  // one card per person, and ending a session asks first
  const adminSessions = owner.getByRole("region", { name: "Active on WG Admin" });
  await adminSessions
    .getByRole("button", { name: /^End Nadia's session on / })
    .first()
    .click();
  await adminSessions
    .getByRole("group", { name: /^End Nadia's session on .*\?$/ })
    .getByRole("button", { name: "Yes, end it" })
    .click();
  await expect(owner.getByText("Ended Nadia's session on WG Admin.")).toBeVisible();
  const baseline = owner.getByRole("region", { name: "Security baseline" });
  await expect(baseline).toContainText("stored scrambled");
  await expect(baseline.getByRole("list", { name: /^Password re-entry within the last 5 minutes/ })).toContainText(
    "Customer Merge",
  );

  // and how it's all built and run, from the sidebar's demo links
  await owner.getByRole("navigation", { name: "Demo" }).getByRole("link", { name: "How it's built and run" }).click();
  await expect(owner).toHaveURL(root("/demo/how-its-built"));
  await expect(owner.getByRole("heading", { level: 1, name: "How it's built and run" })).toBeVisible();
  for (const region of ["Architecture", "Security checklist", "Backups"]) {
    await expect(owner.getByRole("region", { name: region })).toBeVisible();
  }
  await expect(owner.getByRole("region", { name: "Security checklist" })).toContainText(
    "Sign-in locks after 5 wrong passwords for one sign-in name, or 20 from one network address",
  );
  await owner.getByRole("button", { name: /^Show all \d+ packages$/ }).click();
  await expect(owner.getByRole("table", { name: "Pinned versions" })).toContainText("drizzle-orm");

  // once more on a phone, in dark mode and BM
  await owner.goto(admin("/profile"));
  await owner.getByRole("radiogroup", { name: "Theme" }).getByText("Dark", { exact: true }).click();
  await expect(owner.locator("html")).toHaveClass(/\bdark\b/);
  await owner.getByRole("radiogroup", { name: "Interface language" }).getByText("Bahasa Melayu").click();
  await expect(owner.getByRole("heading", { level: 1, name: "Profil" })).toBeVisible();
  await owner.setViewportSize(PHONE.viewport);

  await owner.goto(admin("/audit"));
  await expect(owner.getByRole("heading", { level: 1, name: "Log audit" })).toBeVisible();
  const catatan = owner.getByRole("list", { name: "Catatan" }).getByRole("listitem");
  await catatan.first().getByRole("button", { name: "Tunjuk butiran" }).click();
  await expect(catatan.first().getByRole("region", { name: "Selepas" })).toBeVisible();
  await expect(owner.locator("html")).toHaveClass(/\bdark\b/);
  await fitsThePhone(owner);

  await owner.goto(admin("/adjustments"));
  await expect(owner.getByRole("region", { name: "Sudah diputuskan" })).toContainText("Pampasan");
  await fitsThePhone(owner);

  await owner.goto(admin("/security"));
  await expect(owner.getByRole("region", { name: "Aktif di WG Admin" })).toContainText("Sesi ini");
  await expect(owner.getByRole("region", { name: "Asas keselamatan" })).toBeVisible();
  await fitsThePhone(owner);

  // the root site keeps its own language and theme
  await owner.goto(root("/demo/how-its-built"));
  await owner.getByRole("button", { name: /Language/ }).click();
  await owner.getByRole("option", { name: "Bahasa Melayu" }).click();
  await expect(owner.getByRole("heading", { level: 1, name: "Cara ia dibina dan dijalankan" })).toBeVisible();
  await owner.getByRole("button", { name: /^Tema: / }).click();
  await owner.getByRole("menuitemradio", { name: "Gelap" }).click();
  await expect(owner.locator("html")).toHaveClass(/\bdark\b/);
  await owner.getByRole("button", { name: /^Tunjukkan kesemua \d+ pakej$/ }).click();
  await expect(owner.getByRole("table", { name: "Versi yang dipin" })).toBeVisible();
  await fitsThePhone(owner);

  await owner.context().close();
});
