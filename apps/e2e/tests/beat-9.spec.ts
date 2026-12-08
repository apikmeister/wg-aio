import { expect, test } from "@playwright/test";
import type { Browser, Locator, Page } from "@playwright/test";
import { PERSONA_PASSWORD } from "../support/demo.js";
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
  setClock,
  signInAhmad,
  signInStaff,
  startWork,
} from "../support/pages.js";

const admin = (path: string) => `${origin("ORIGIN_ADMIN")}${path}`;
const root = (path: string) => `${origin("ORIGIN_ROOT")}${path}`;

const bayRow = (page: Page, code: string) =>
  page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: new RegExp(`^${code},`) }) });

// the day so far: the Civic booked and worked on, the Axia's overrun moving the CX-5, QC passed and the bill paid
async function theDaySoFar(browser: Browser) {
  const ahmad = await demoHub(browser, PHONE);
  await signInAhmad(ahmad);
  await bookTheCivic(ahmad);
  const desk = await signInStaff(browser, "Nadia", "/board");
  const jobId = await startWork(desk, "WXY 8812", "Amir");
  await startWork(desk, "BPP 7350", "Wei Jie");

  const manager = await signInStaff(browser, "Siew Ling", "/board");
  await setClock(manager, "10:40");
  await bayRow(manager, "G1")
    .getByRole("button", { name: /BPP 7350/ })
    .click();
  const sheet = manager.getByRole("dialog", { name: /BPP 7350/ });
  await sheet.getByRole("button", { name: "Add 30 minutes" }).click();
  await sheet.getByRole("button", { name: "Extend by 1 h" }).click();
  await expect(manager.getByRole("status", { name: "What just happened" })).toContainText(
    /VCX 5520 moved to F1 at the same time\./,
  );

  await amirFinishes(browser);
  await manager.goto(admin(`/jobs/${jobId}`));
  await passQc(manager);
  await manager.context().close();
  await payTheBill(ahmad, jobId);
  await handBack(desk, jobId);
  await desk.context().close();
  await ahmad.context().close();
}

async function onlyAction(filters: Locator, action: string) {
  await filters.getByRole("button", { name: /Action$/ }).click();
  await filters.page().getByRole("option", { name: action, exact: true }).click();
}

test("beat 9: the Owner reviews today's audit log, approves the +800, checks Sign-in security and opens How it's built", async ({
  browser,
}) => {
  test.setTimeout(600_000);

  const hub = await demoHub(browser);
  await resetDemo(hub);
  await hub.context().close();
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
    owner.getByRole("region", { name: "Active on WG Admin" }).getByRole("listitem").filter({ hasText: "This session" }),
  ).toHaveCount(1);
  const ahmadSession = owner
    .getByRole("region", { name: "Active on WG Club" })
    .getByRole("listitem")
    .filter({ hasText: "Ahmad Rizal" })
    .first();
  await ahmadSession.getByRole("button", { name: "Revoke Ahmad Rizal's session" }).click();
  await expect(owner.getByText("Ended Ahmad Rizal's session on WG Club.")).toBeVisible();
  await expect(owner.getByRole("region", { name: "Security baseline" })).toContainText("argon2id");

  // and how it's all built and run, from the sidebar's demo links
  await owner.getByRole("navigation", { name: "Demo" }).getByRole("link", { name: "How it's built and run" }).click();
  await expect(owner).toHaveURL(root("/demo/how-its-built"));
  await expect(owner.getByRole("heading", { level: 1, name: "How it's built and run" })).toBeVisible();
  for (const region of ["Architecture", "Security checklist", "Backups"]) {
    await expect(owner.getByRole("region", { name: region })).toBeVisible();
  }
  await expect(owner.getByRole("table", { name: "Pinned versions" })).toContainText("drizzle-orm");

  // once more on a phone, in dark mode and BM
  await owner.goto(admin("/profile"));
  await owner.getByRole("radiogroup", { name: "Theme" }).getByText("Dark mode", { exact: true }).click();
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
  const toDark = owner.getByRole("button", { name: "Tukar ke mod gelap" });
  if (await toDark.isVisible()) await toDark.click();
  await expect(owner.locator("html")).toHaveClass(/\bdark\b/);
  await expect(owner.getByRole("table", { name: "Versi yang dipin" })).toBeVisible();
  await fitsThePhone(owner);

  await owner.context().close();
});
