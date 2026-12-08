import { expect, test } from "@playwright/test";
import type { Browser } from "@playwright/test";
import {
  bookTheCivic,
  demoHub,
  fitsThePhone,
  origin,
  PHONE,
  photoFiles,
  resetDemo,
  signInAhmad,
  signInStaff,
  startWork,
} from "../support/pages.js";

const AHMAD_PHONE = "011-0000 1001";

// beat 4's end: Amir adds a progress photo and moves the Civic on to QC
async function amirFinishes(browser: Browser) {
  const amir = await signInStaff(browser, "Amir", "/my-jobs", PHONE);
  await amir.getByRole("link", { name: /Honda Civic FE/ }).click();
  await expect(amir.getByRole("heading", { level: 1, name: "In Progress" })).toBeVisible();
  await amir.getByLabel("Photo", { exact: true }).setInputFiles(await photoFiles(amir, ["polish-progress.png"]));
  await expect(amir.getByRole("region", { name: "Progress photos" }).getByRole("img")).toHaveCount(1);
  await amir.getByRole("button", { name: "Done, next step" }).click();
  await expect(amir.getByRole("heading", { level: 1, name: "QC" })).toBeVisible();
  await amir.context().close();
}

test("beat 6: QC with after photos, Ahmad pays with Points and online, and the Civic is collected", async ({
  browser,
}) => {
  test.setTimeout(240_000);

  const hub = await demoHub(browser);
  await resetDemo(hub);
  const ahmad = await demoHub(browser, PHONE);
  await signInAhmad(ahmad);
  await bookTheCivic(ahmad);

  const desk = await signInStaff(browser, "Nadia", "/board");
  const jobId = await startWork(desk, "WXY 8812", "Amir");
  await amirFinishes(browser);

  // Siew Ling opens the Civic from today's list, adds the after photos and passes QC
  const manager = await signInStaff(browser, "Siew Ling", "/board");
  await manager.goto(`${origin("ORIGIN_ADMIN")}/today`);
  await manager.getByRole("link", { name: /WXY 8812/ }).click();
  await expect(manager).toHaveURL(`${origin("ORIGIN_ADMIN")}/jobs/${jobId}`);
  const qc = manager.getByRole("region", { name: "Quality check" });
  await expect(qc.getByText("Add at least one after photo first.")).toBeVisible();
  await qc.getByLabel("Add after photos").setInputFiles(await photoFiles(manager, ["after-1.png", "after-2.png"]));
  await expect(qc.getByRole("img")).toHaveCount(2);
  await qc.getByRole("button", { name: "Pass QC" }).click();
  await expect(manager.getByText("Ready for Ahmad Rizal to collect.")).toBeVisible();
  await expect(manager.getByRole("list", { name: "Timeline" })).toContainText("Siew Ling passed QC");
  await manager.context().close();

  // the "ready" WhatsApp reaches him in English, his message language
  await hub.goto(`${origin("ORIGIN_ROOT")}/demo/inbox`);
  const search = hub.getByRole("searchbox", { name: "Customer phone" });
  await search.fill(AHMAD_PHONE);
  await search.press("Enter");
  const messages = hub.getByRole("list", { name: "Dev Inbox" }).getByRole("listitem");
  await expect(messages.filter({ hasText: /is ready at Wheelersgate Cheras\. See the bill for job/ })).toHaveCount(1);
  await hub.context().close();

  // RM997.50 after his Gold discount; 2,000 Points take RM100 off what's left after the Deposit
  await ahmad.goto(`${origin("ORIGIN_CLUB")}/jobs/${jobId}`);
  await expect(ahmad.getByText("Your car is ready.")).toBeVisible();
  const bill = ahmad.getByRole("table", { name: "Your bill" });
  await expect(bill.getByRole("row", { name: /Total after discount/ })).toContainText(/RM\s997\.50/);
  await ahmad.getByRole("slider", { name: "Points to use" }).fill("2000");
  await expect(bill.getByRole("row", { name: /Points/ })).toContainText(/−RM\s100\.00/);
  await fitsThePhone(ahmad);
  await ahmad.getByRole("button", { name: /^Pay RM\s797\.50 online$/ }).click();
  await expect(ahmad).toHaveURL(new RegExp(`^${origin("ORIGIN_CLUB")}/pay/[0-9a-f-]{36}$`));
  await ahmad.getByRole("button", { name: "Simulate success" }).click();
  await expect(ahmad).toHaveURL(`${origin("ORIGIN_CLUB")}/jobs/${jobId}`, { timeout: 15_000 });
  await expect(ahmad.getByRole("region", { name: "Paid, waiting for collection" })).toBeVisible();
  await fitsThePhone(ahmad);

  // Nadia hands the car back; the server checks the bill is covered
  await desk.goto(`${origin("ORIGIN_ADMIN")}/jobs/${jobId}`);
  await expect(desk.getByRole("region", { name: "Payments" })).toContainText(/Balance · DuitNow QR/);
  await desk.getByRole("button", { name: "Collect" }).click();
  await expect(desk.getByText("Collected. The car has gone home.")).toBeVisible();

  await ahmad.reload();
  await expect(ahmad.getByText("Collected. Thanks for coming in!")).toBeVisible();

  await desk.context().close();
  await ahmad.context().close();
});
