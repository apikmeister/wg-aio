import { expect, test } from "@playwright/test";
import { admin, readFromPage, signInStaff } from "../support/pages.js";

const RM = /RM\s[\d,]+\.\d{2}/;

// yesterday in Malaysia on the Demo Clock, wherever an earlier spec left it
const yesterdayOf = (now: string) =>
  new Date(Date.parse(now) + 8 * 60 * 60 * 1000 - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

test("the Owner reads the Reports and Today's takings on the seed's numbers", async ({ browser }) => {
  const owner = await signInStaff(browser, "Owner (demo)", "/");
  const main = owner.getByRole("navigation", { name: "Main" });

  await main.getByRole("link", { name: "Reports" }).click();
  await expect(owner.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible();

  // the range ends at the last finished day, so an export would already work
  const clock = await readFromPage<{ now: string }>(owner, admin("/api/public/clock"));
  expect(clock.status).toBe(200);
  const days = owner.getByRole("group", { name: "Days to report on" });
  await expect(days.getByLabel("To")).toHaveValue(yesterdayOf(clock.body.now));
  await expect(days.getByRole("radio", { name: "Last 30 days" })).toBeChecked();

  const payments = owner.getByRole("region", { name: "Payments reconciled" });
  await expect(payments.getByRole("grid", { name: "Cheras" })).toContainText(RM);
  await expect(payments.getByRole("grid", { name: "Cheras" }).getByRole("columnheader").nth(1)).toHaveText("Net");
  await expect(payments.getByRole("group", { name: "All Branches" })).toContainText(RM);
  await expect(payments.getByRole("button", { name: "Export Payments reconciled as CSV" })).toBeVisible();

  const liability = owner.getByRole("region", { name: "Points liability per Company" });
  await expect(liability.getByRole("grid")).toContainText("WG Detailing");
  await expect(liability.getByRole("grid")).toContainText(RM);
  await expect(owner.getByRole("region", { name: "No-shows and Deposits kept" })).toBeVisible();
  await expect(owner.getByRole("region", { name: "Cross-company flows" }).getByRole("grid")).toBeVisible();
  await expect(owner.getByRole("region", { name: "Monthly Points" }).getByRole("grid")).toBeVisible();
  await expect(owner.getByRole("group", { name: "Points Debt outstanding" })).toContainText(RM);

  await expect(owner.getByText(/Exports cover finished days only/)).toHaveCount(0);
  await expect(owner.getByText("Something went wrong on our side.")).toHaveCount(0);

  await main.getByRole("link", { name: "Today's takings" }).click();
  await expect(owner.getByRole("heading", { level: 1, name: "Today's takings" })).toBeVisible();
  await expect(owner.getByRole("radiogroup", { name: "Branch" }).getByRole("radio")).toHaveText([
    "All Branches",
    "Cheras",
    "Kota Damansara",
    "Old Klang Road",
  ]);
  await expect(owner.getByRole("group", { name: "Net today" })).toContainText(RM);
  await expect(
    owner.getByRole("grid", { name: "By method" }).or(owner.getByRole("heading", { name: "No payments yet" })),
  ).toBeVisible();

  // the Owner can look back at yesterday, a finished day with no live time
  await owner.getByRole("radiogroup", { name: "Day" }).getByRole("radio", { name: "Yesterday" }).click();
  await expect(owner.getByRole("group", { name: "Net yesterday" })).toContainText(RM);
  await expect(owner.getByRole("main").getByText(/^As of /)).toHaveCount(0);

  await owner.context().close();
});
