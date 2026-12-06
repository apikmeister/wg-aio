import { expect, test } from "@playwright/test";
import { ACCESS_CODE } from "../support/demo.js";

const origin = (name: "ORIGIN_ROOT" | "ORIGIN_ADMIN") => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} wasn't set by global setup`);
  return value;
};

test("beat 1: the Owner starts the morning on the dashboard", async ({ page }) => {
  // the Live Link: the Access Code in the path, then the Demo Hub
  await page.goto(`${origin("ORIGIN_ROOT")}/enter/${ACCESS_CODE}`);
  await expect(page).toHaveURL(`${origin("ORIGIN_ROOT")}/demo`);

  // the Owner's card hops to the Admin Portal with the persona picked
  await page.getByRole("button", { name: "Use Owner (demo)" }).click();
  await expect(page).toHaveURL(new RegExp(`^${origin("ORIGIN_ADMIN")}/sign-in`));
  await expect(page.getByLabel("Password")).not.toHaveValue("");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();

  await expect(page).toHaveURL(`${origin("ORIGIN_ADMIN")}/`);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await expect(page.getByText(/As of Sat, 12 Dec 2026, 08:3\d/)).toBeVisible();

  // the seed's story morning at Cheras: 7 Bookings filling 780 of 3,300 Bay minutes
  const today = page.getByRole("region", { name: "Today" });
  const cheras = today.getByRole("group", { name: "Cheras" });
  await expect(cheras.getByText("7", { exact: true })).toBeVisible();
  await expect(cheras.getByText("24%")).toBeVisible();
  await expect(today.getByRole("group")).toHaveCount(3);

  // Kota Damansara was shut for the Selangor holiday
  const yesterday = page.getByRole("region", { name: "Yesterday" });
  await expect(
    yesterday.getByRole("group", { name: "Kota Damansara" }).getByText("Closed", { exact: true }),
  ).toBeVisible();
  await expect(yesterday.getByRole("grid", { name: "Cheras" })).toBeVisible();

  const revenue = page.getByRole("region", { name: "Revenue" });
  await expect(revenue.getByRole("group", { name: "Revenue by month" }).getByRole("button")).toHaveCount(13);

  const showroom = page.getByRole("region", { name: "Showroom" });
  await expect(showroom.getByRole("group", { name: "Listings" })).toContainText(
    /Available\s*6.*Reserved\s*2.*Sold\s*4/,
  );
  await expect(page.getByRole("list", { name: "Customers per Tier" })).toContainText(/Black\s*4/);

  // narrowing to one Branch
  await page.getByRole("radio", { name: "Cheras" }).click();
  await expect(today.getByRole("group")).toHaveCount(1);
});
