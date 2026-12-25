import { expect, test } from "@playwright/test";
import { PERSONA_PASSWORD } from "../support/demo.js";
import { admin, backToTheSeed, fitsThePhone, PHONE, readFromPage, signInStaff } from "../support/pages.js";

type Versions = {
  versions: { version: number; inForce: boolean; cutoffHours: number; body: { en: string; ms?: string } }[];
};
type Club = { referralPoints: number; deposits: { bookingFixedSen: number } };

const EN =
  "Your Deposit is refunded if you cancel at least 48 hours before your Booking. Later, or if you don't come, it's kept.";
const MS =
  "Deposit dipulangkan jika anda membatalkan sekurang-kurangnya 48 jam sebelum tempahan. Selepas itu, atau jika tidak hadir, ia disimpan.";
const ZH = "如在预约时间至少 48 小时前取消，订金将退还。之后取消或未到场，订金不予退还。";

// new terms and WG Club numbers would change every other spec's story, so back to the seed afterwards
test.afterAll(async ({ browser }) => {
  await backToTheSeed(browser);
});

test("the Owner publishes new Booking Terms and changes a WG Club number", async ({ browser }) => {
  test.setTimeout(240_000);
  await backToTheSeed(browser);

  const owner = await signInStaff(browser, "Owner (demo)", "/");
  await owner.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings", exact: true }).click();
  await expect(owner).toHaveURL(admin("/settings"));
  await expect(owner.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();

  // the areas that change what Customers pay or earn say they ask for the password
  const areas = owner.getByRole("navigation", { name: "All settings" });
  await expect(areas.getByRole("link", { name: /^Booking Terms/ })).toContainText("Asks for your password");
  await expect(areas.getByRole("link", { name: /^WG Club numbers/ })).toContainText("Asks for your password");
  await expect(areas.getByRole("link", { name: /^Durations per Size Class/ })).not.toContainText(
    "Asks for your password",
  );

  // each has its own page now
  await areas.getByRole("link", { name: /^Booking Terms/ }).click();
  await expect(owner).toHaveURL(admin("/settings/booking-terms"));
  await expect(owner.getByRole("heading", { level: 1, name: "Booking Terms" })).toBeVisible();
  const versions = owner.getByRole("list", { name: "Booking Terms versions" }).getByRole("article");
  await expect(versions).toHaveCount(2);
  await expect(versions.first()).toContainText("Version 2");
  await expect(versions.first()).toContainText("In force");

  const publish = owner.getByRole("form", { name: "Publish a new version" });
  await expect(
    publish.getByText(
      "Prices, Booking Terms and WG Club numbers change what Customers pay or earn, so saving them always asks for your password.",
    ),
  ).toBeVisible();
  // nothing to publish until something differs from version 2
  await publish.getByLabel("Your password").fill(PERSONA_PASSWORD);
  await expect(publish.getByText("No changes yet.")).toBeVisible();
  await expect(publish.getByRole("button", { name: "Publish version 3" })).toBeDisabled();
  await publish.getByRole("textbox", { name: "Terms in English" }).fill(EN);
  await publish.getByRole("textbox", { name: "Terms in Bahasa Melayu" }).fill(MS);
  await publish.getByRole("textbox", { name: "Terms in 中文" }).fill(ZH);
  await publish.getByRole("spinbutton", { name: "Cut-off (hours before the Booking)" }).fill("48");
  await expect(publish.getByText("4 changes not saved yet")).toBeVisible();
  await expect(publish.getByRole("listitem").filter({ hasText: "Cut-off" })).toContainText("48");
  await publish.getByRole("button", { name: "Publish version 3" }).click();

  await expect(owner.getByRole("status", { name: "Version 3 is in force" })).toBeVisible();
  await expect(versions).toHaveCount(3);
  await expect(versions.first()).toContainText("Version 3");
  await expect(versions.first()).toContainText("In force");
  await expect(versions.first()).toContainText("Cut-off 48 hours before the Booking");
  await expect(versions.nth(1)).not.toContainText("In force");

  const published = await readFromPage<Versions>(owner, admin("/api/admin/settings/booking-terms"));
  expect(published.status).toBe(200);
  expect(published.body.versions[0]).toMatchObject({
    version: 3,
    inForce: true,
    cutoffHours: 48,
    body: { en: EN, ms: MS },
  });

  // the WG Club numbers, money shown in ringgit
  await owner.getByRole("link", { name: "All settings" }).click();
  await owner
    .getByRole("navigation", { name: "All settings" })
    .getByRole("link", { name: /^WG Club numbers/ })
    .click();
  await expect(owner).toHaveURL(admin("/settings/club-numbers"));
  const club = owner.getByRole("form", { name: "WG Club numbers" });
  await expect(club.getByRole("spinbutton", { name: "Booking Deposit (RM)" })).toHaveValue("100.00");
  await expect(club.getByRole("spinbutton", { name: "Booking Deposit (RM)" })).toHaveAccessibleDescription("RM 100.00");
  await expect(club.getByRole("spinbutton", { name: "Referral Points" })).toHaveValue("300");
  await club.getByLabel("Your password").fill(PERSONA_PASSWORD);
  await expect(club.getByRole("button", { name: "Save WG Club numbers" })).toBeDisabled();
  await club.getByRole("spinbutton", { name: "Referral Points" }).fill("350");
  await expect(club.getByText("1 change not saved yet")).toBeVisible();
  await expect(club.getByRole("listitem").filter({ hasText: "Referral Points" })).toContainText("350");
  await club.getByRole("button", { name: "Save WG Club numbers" }).click();
  await expect(owner.getByRole("status", { name: "WG Club numbers saved" })).toBeVisible();
  await expect(club.getByText(/not saved yet/)).toHaveCount(0);

  const saved = await readFromPage<Club>(owner, admin("/api/admin/settings/club"));
  expect(saved.status).toBe(200);
  expect(saved.body.referralPoints).toBe(350);
  expect(saved.body.deposits.bookingFixedSen).toBe(10000);

  // once more on a phone, in dark mode and BM
  await owner.goto(admin("/profile"));
  await owner.getByRole("radiogroup", { name: "Theme" }).getByText("Dark mode", { exact: true }).click();
  await expect(owner.locator("html")).toHaveClass(/\bdark\b/);
  await owner.getByRole("radiogroup", { name: "Interface language" }).getByText("Bahasa Melayu").click();
  await expect(owner.getByRole("heading", { level: 1, name: "Profil" })).toBeVisible();
  await owner.setViewportSize(PHONE.viewport);

  await owner.goto(admin("/settings"));
  await expect(owner.getByRole("heading", { level: 1, name: "Tetapan" })).toBeVisible();
  await fitsThePhone(owner);
  await owner.goto(admin("/settings/booking-terms"));
  await expect(owner.getByRole("heading", { level: 1, name: "Terma Tempahan" })).toBeVisible();
  const senarai = owner.getByRole("list", { name: "Versi Terma Tempahan" }).getByRole("article");
  await expect(senarai.first()).toContainText("Versi 3");
  await expect(senarai.first()).toContainText(MS);
  await fitsThePhone(owner);
  await owner.goto(admin("/settings/club-numbers"));
  await expect(
    owner.getByRole("form", { name: "Nombor WG Club" }).getByRole("spinbutton", { name: "Mata Rujukan" }),
  ).toHaveValue("350");
  await expect(owner.locator("html")).toHaveClass(/\bdark\b/);
  await fitsThePhone(owner);

  await owner.context().close();
});
