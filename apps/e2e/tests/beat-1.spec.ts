import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ACCESS_CODE } from "../support/demo.js";
import { origin } from "../support/pages.js";

async function signInAsOwner(page: Page) {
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
}

test("beat 1: the Owner starts the morning on the dashboard", async ({ page }) => {
  await signInAsOwner(page);
  await expect(page.getByText(/As of Sat, 12 Dec 2026, 08:0\d/)).toBeVisible();

  // the seed's story morning at Cheras: 7 Bookings filling 780 of 3,300 Bay minutes
  const today = page.getByRole("region", { name: "Today" });
  const cheras = today.getByRole("group", { name: "Cheras" });
  await expect(cheras.getByText("7", { exact: true })).toBeVisible();
  await expect(cheras.getByText("24%")).toBeVisible();
  await expect(today.getByRole("group")).toHaveCount(3);

  // yesterday's money comes first, then today
  const yesterday = page.getByRole("region", { name: "Yesterday" });
  await expect(yesterday.getByText("Taken, all Branches")).toBeVisible();
  // Kota Damansara was shut for the Selangor holiday
  const byBranch = yesterday.getByRole("list", { name: "Taken by Branch" });
  await expect(byBranch.getByRole("listitem").filter({ hasText: "Kota Damansara" })).toContainText("Closed");
  await expect(byBranch.getByRole("listitem").filter({ hasText: "Cheras" })).toContainText(/RM\s[\d,]+\.\d{2}/);
  await expect(yesterday.getByRole("grid", { name: "Cheras" })).toBeHidden();
  await yesterday.getByRole("button", { name: "By payment method" }).click();
  await expect(yesterday.getByRole("grid", { name: "Cheras" })).toBeVisible();
  await expect(yesterday.getByRole("grid", { name: "Cheras" }).getByRole("columnheader").nth(1)).toHaveText("Net");

  const revenue = page.getByRole("region", { name: "Branch revenue" });
  await expect(revenue.getByText("All Branches, last 13 months")).toBeVisible();
  const bars = revenue.getByRole("group", { name: "Branch revenue by month" }).getByRole("button");
  await expect(bars).toHaveCount(13);
  // the Demo Clock's December isn't over yet
  await expect(bars.last()).toHaveAttribute("aria-label", /^Dec 2026 so far:/);
  await revenue.getByRole("button", { name: "By Service, Dec 2026 so far" }).click();
  await expect(revenue.getByRole("list", { name: "By Service, Dec 2026 so far" })).toBeVisible();

  const showroom = page.getByRole("region", { name: "Showroom" });
  await expect(showroom.getByRole("group", { name: "Listings" })).toContainText(
    /Available\s*6.*Reserved\s*2.*Sold, all time\s*4/,
  );
  await expect(page.getByRole("list", { name: "Customers per Tier" })).toContainText(/Black\s*4/);

  // narrowing to one Branch
  await page.getByRole("radio", { name: "Cheras" }).click();
  await expect(today.getByRole("group")).toHaveCount(1);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("the dashboard fits the width without scrolling sideways", async ({ page }) => {
    await signInAsOwner(page);
    // the lower blocks wait behind a button on a phone
    await expect(page.getByRole("region", { name: "Showroom" })).toBeHidden();
    await page.getByRole("button", { name: /^More figures/ }).click();
    await expect(page.getByRole("region", { name: "Showroom" })).toBeVisible();
    const { scrollWidth, clientWidth } = await page.evaluate(() => {
      const html = document.documentElement;
      return { scrollWidth: html.scrollWidth, clientWidth: html.clientWidth };
    });
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  });
});

test.describe("in dark mode", () => {
  test.use({ colorScheme: "dark" });

  // picked from the sidebar, so it no longer depends on the phone
  test("the dashboard turns dark and stays dark", async ({ page }) => {
    await signInAsOwner(page);
    await page.getByRole("button", { name: /^Theme: / }).click();
    await page.getByRole("menuitemradio", { name: "Dark" }).click();
    await page.reload();
    await expect(page.getByRole("region", { name: "Today" })).toBeVisible();
    await expect(page.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);
    // the computed colour may be oklch, so let a canvas turn it into RGB
    const [r, g, b] = await page.evaluate(() => {
      const ctx = document.createElement("canvas").getContext("2d")!;
      ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data];
    });
    expect(0.2126 * r! + 0.7152 * g! + 0.0722 * b!).toBeLessThan(64);
  });
});
