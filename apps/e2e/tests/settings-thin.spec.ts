import { expect, test } from "@playwright/test";
import { admin, backToTheSeed, fitsThePhone, PHONE, readFromPage, signInStaff } from "../support/pages.js";

type Hours = {
  branches: { id: string; code: string }[];
  hours: { branchId: string; weekday: number; opensAt: string | null; closesAt: string | null }[];
};
type ClosedDates = {
  closedDates: { date: string; kind: string; branch: { code: string } | null; reason: { en: string } }[];
};

// changed hours and closed days would change every other spec's story
test.beforeAll(async ({ browser }) => {
  await backToTheSeed(browser);
});
test.afterAll(async ({ browser }) => {
  await backToTheSeed(browser);
});

test("the Owner changes one Branch's hours", async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = await signInStaff(browser, "Owner (demo)", "/");
  await owner.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings", exact: true }).click();
  await expect(owner).toHaveURL(admin("/settings"));

  await owner
    .getByRole("navigation", { name: "All settings" })
    .getByRole("link", { name: /^Branch hours/ })
    .click();
  await expect(owner).toHaveURL(admin("/settings/branch-hours"));
  await expect(owner.getByRole("heading", { level: 1, name: "Branch hours" })).toBeVisible();

  const form = owner.getByRole("form", { name: "Branch hours" });
  await form.getByRole("radio", { name: "Kota Damansara" }).click();
  const kd = form.getByRole("table", { name: "Opening hours at Kota Damansara" });
  await expect(kd.getByLabel("Closes on Saturday")).toHaveValue("18:00");
  await expect(kd.getByRole("checkbox", { name: "Open on Sunday" })).not.toBeChecked();
  await expect(form.getByRole("button", { name: "Save changes" })).toBeDisabled();
  await kd.getByLabel("Closes on Saturday").fill("17:00");
  await expect(form.getByText("1 change not saved yet")).toBeVisible();
  await expect(form.getByRole("listitem").filter({ hasText: "Kota Damansara · Saturday" })).toContainText("17:00");

  // leaving with the edit not saved asks first, and Keep editing stays put
  await owner.getByRole("link", { name: "All settings" }).click();
  const leave = owner.getByRole("dialog").filter({ hasText: "Leave without saving?" });
  await expect(leave).toBeVisible();
  await expect(owner).toHaveURL(admin("/settings/branch-hours"));
  await leave.getByRole("button", { name: "Keep editing" }).click();
  await expect(leave).toBeHidden();
  await expect(kd.getByLabel("Closes on Saturday")).toHaveValue("17:00");

  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form.getByRole("status", { name: "Changes saved" })).toBeVisible();

  const saved = await readFromPage<Hours>(owner, admin("/api/admin/settings/branch-hours"));
  expect(saved.status).toBe(200);
  const kdId = saved.body.branches.find((b) => b.code === "kd")!.id;
  expect(saved.body.hours.find((h) => h.branchId === kdId && h.weekday === 6)).toMatchObject({
    opensAt: "09:30",
    closesAt: "17:00",
  });
  expect(saved.body.hours.find((h) => h.branchId === kdId && h.weekday === 0)).toMatchObject({
    opensAt: null,
    closesAt: null,
  });

  await owner.setViewportSize(PHONE.viewport);
  await owner.reload();
  await expect(owner.getByRole("form", { name: "Branch hours" })).toBeVisible();
  await fitsThePhone(owner);
  await owner.context().close();
});

test("the Owner changes the showroom's sales number", async ({ browser }) => {
  test.setTimeout(120_000);
  const owner = await signInStaff(browser, "Owner (demo)", "/");
  await owner.goto(admin("/settings"));
  await owner
    .getByRole("navigation", { name: "All settings" })
    .getByRole("link", { name: /^Showroom contact/ })
    .click();
  await expect(owner).toHaveURL(admin("/settings/showroom-contact"));

  const form = owner.getByRole("form", { name: "Showroom contact" });
  const phone = form.getByRole("textbox", { name: "Sales mobile number" });
  await expect(phone).toHaveValue("+601100000404");
  await phone.fill("011-0000 0505");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form.getByRole("status", { name: "Changes saved" })).toBeVisible();
  await expect(phone).toHaveValue("+601100000505");

  const saved = await readFromPage<{ phone: string }>(owner, admin("/api/admin/settings/showroom-contact"));
  expect(saved.body.phone).toBe("+601100000505");
  await owner.context().close();
});

test("a Branch Manager closes a future day for their own Branch", async ({ browser }) => {
  test.setTimeout(180_000);
  const manager = await signInStaff(browser, "Siew Ling", "/board");
  await manager.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Closed dates" }).click();
  await expect(manager).toHaveURL(admin("/settings/closed-dates"));

  // the public holidays are only to read; Cheras is the one Branch to edit
  await expect(manager.getByRole("table", { name: "Public holidays" })).toContainText("Christmas Day");
  await expect(manager.getByText("Only the Owner changes public holidays.")).toBeVisible();
  await expect(manager.getByRole("form", { name: "Public holidays" })).toHaveCount(0);
  await expect(manager.getByRole("form", { name: "Kota Damansara closed dates" })).toHaveCount(0);

  const cheras = manager.getByRole("form", { name: "Cheras closed dates" });
  await cheras.getByLabel("Day to close").fill("2027-01-14");
  await cheras.getByRole("textbox", { name: "Reason in English" }).fill("Stock take");
  await cheras.getByRole("button", { name: "Add this day" }).click();
  await expect(
    cheras.getByText(
      "Bookings already made on a newly closed day stay as they are. The Branch should contact those Customers.",
    ),
  ).toBeVisible();
  await cheras.getByRole("button", { name: "Save Cheras closed dates" }).click();
  await expect(cheras.getByRole("status", { name: "Changes saved" })).toBeVisible();

  await manager.reload();
  const list = manager.getByRole("table", { name: "Cheras closed dates" });
  await expect(list.getByRole("row").filter({ hasText: "Stock take" })).toContainText("14 Jan 2027");

  const saved = await readFromPage<ClosedDates>(manager, admin("/api/admin/settings/closed-dates"));
  expect(saved.status).toBe(200);
  expect(saved.body.closedDates).toContainEqual(
    expect.objectContaining({
      date: "2027-01-14",
      kind: "branch",
      branch: expect.objectContaining({ code: "chr" }),
      reason: { en: "Stock take" },
    }),
  );

  await manager.setViewportSize(PHONE.viewport);
  await manager.reload();
  await expect(manager.getByRole("form", { name: "Cheras closed dates" })).toBeVisible();
  await fitsThePhone(manager);
  await manager.context().close();
});
