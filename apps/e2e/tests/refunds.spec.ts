import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { PERSONA_PASSWORD } from "../support/demo.js";
import { admin, demoHub, fitsThePhone, PHONE, readFromPage, resetDemo, signInStaff } from "../support/pages.js";

type Lot = { amount: number; remaining: number; status: string };
type Movement = { type: string; points: number };
type Profile = { points: { balance: number; lots: Lot[]; movements: Movement[] } };
type Queue = { refunds: { customer: { id: string; name: string }; job: { id: string } | null }[] };

async function backToTheSeed(browser: Parameters<typeof demoHub>[0]) {
  const hub = await demoHub(browser);
  await resetDemo(hub);
  await hub.context().close();
}

// Farah's Points as the Owner's own read of her profile has them
async function farahsPoints(owner: Page, customerId: string) {
  const res = await readFromPage<Profile>(owner, admin(`/api/admin/customers/${customerId}`));
  expect(res.status).toBe(200);
  return res.body.points;
}

// other specs need Farah's request still open, so the demo goes back to the seed afterwards too
test.afterAll(async ({ browser }) => {
  await backToTheSeed(browser);
});

test("the Owner approves Farah's RM1,050 refund, and her Points and the Job show it", async ({ browser }) => {
  test.setTimeout(300_000);
  await backToTheSeed(browser);

  const owner = await signInStaff(browser, "Owner (demo)", "/");
  await owner.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Refund Requests" }).click();
  await expect(owner.getByRole("heading", { level: 1, name: "Refund Requests" })).toBeVisible();
  const request = owner
    .getByRole("region", { name: "Waiting for the Owner" })
    .getByRole("article")
    .filter({ hasText: "Farah Aziz" });
  await expect(request).toContainText(/RM\s1,050\.00/);
  await expect(request).toContainText(/Full refund of RM\s1,050\.00 paid/);
  await expect(request).toContainText("Coating haze on the bonnet and roof");
  await expect(request).toContainText("Raised by Siew Ling, Cheras");
  await expect(request).toContainText("1,050 Points frozen until it's decided");

  const queue = await readFromPage<Queue>(owner, admin("/api/admin/refund-requests?status=open"));
  const farah = queue.body.refunds.find((r) => r.customer.name === "Farah Aziz")!;
  const before = await farahsPoints(owner, farah.customer.id);
  expect(before.lots).toContainEqual(expect.objectContaining({ amount: 1050, remaining: 1050, status: "frozen" }));

  // a wrong password moves nothing
  await request.getByLabel("Your password").fill("not-the-password");
  await request.getByRole("button", { name: "Approve refund" }).click();
  await expect(request.getByText("That isn't your password. Nothing changed.")).toBeVisible();

  await request.getByLabel("Your password").fill(PERSONA_PASSWORD);
  await request.getByRole("button", { name: "Approve refund" }).click();
  const done = owner.getByRole("status", { name: "Refund approved" });
  await expect(done).toContainText(/RM\s1,050\.00 goes back to Farah Aziz\./);
  await expect(done.getByRole("list", { name: "What happened" })).toContainText("1,050 Points clawed back");
  const decided = owner.getByRole("region", { name: "Decided" }).getByRole("article").filter({ hasText: "Farah Aziz" });
  await expect(decided).toContainText("Approved by Owner (demo)");

  // the 1,050-Point Lot is gone, taken back as a Clawback
  const after = await farahsPoints(owner, farah.customer.id);
  expect(after.lots).toContainEqual(expect.objectContaining({ amount: 1050, remaining: 0, status: "closed" }));
  expect(after.movements[0]).toMatchObject({ type: "clawback", points: -1050 });
  expect(after.balance).toBe(before.balance);

  // the Job lists the money going back, with nothing more to refund
  await decided.getByRole("link", { name: /^Job / }).click();
  await expect(owner).toHaveURL(admin(`/jobs/${farah.job!.id}`));
  const payments = owner.getByRole("region", { name: "Payments" });
  await expect(payments.getByText(/^Refund · /).first()).toBeVisible();
  await expect(payments).toContainText(/−RM\s/);
  await expect(owner.getByRole("button", { name: "Request a refund" })).toHaveCount(0);

  // once more on a phone, in dark mode and BM
  await owner.goto(admin("/profile"));
  await owner.getByRole("radiogroup", { name: "Theme" }).getByText("Dark mode", { exact: true }).click();
  await expect(owner.locator("html")).toHaveClass(/\bdark\b/);
  await owner.getByRole("radiogroup", { name: "Interface language" }).getByText("Bahasa Melayu").click();
  await expect(owner.getByRole("heading", { level: 1, name: "Profil" })).toBeVisible();
  await owner.setViewportSize(PHONE.viewport);

  await owner.goto(admin("/refunds"));
  await expect(owner.getByRole("heading", { level: 1, name: "Permohonan bayaran balik" })).toBeVisible();
  const approved = owner
    .getByRole("region", { name: "Sudah diputuskan" })
    .getByRole("article")
    .filter({ hasText: "Farah Aziz" });
  await expect(approved).toContainText("Diluluskan oleh Owner (demo)");
  await expect(approved.getByRole("list", { name: "Apa yang berlaku" })).toContainText("1,050 Mata ditarik balik");
  await expect(owner.locator("html")).toHaveClass(/\bdark\b/);
  await fitsThePhone(owner);

  await owner.goto(admin(`/jobs/${farah.job!.id}`));
  await expect(owner.getByRole("region", { name: "Bayaran" })).toBeVisible();
  await fitsThePhone(owner);

  await owner.context().close();
});
