import { expect, test } from "@playwright/test";
import type { Browser } from "@playwright/test";
import { PERSONA_PASSWORD } from "../support/demo.js";
import { admin, demoHub, fitsThePhone, PHONE, resetDemo, signInStaff } from "../support/pages.js";

// other specs rely on the seed, so it goes back to it after the merge too
async function backToTheSeed(browser: Browser) {
  const hub = await demoHub(browser);
  await resetDemo(hub);
  await hub.context().close();
}

test("the Owner finds a Customer, merges a duplicate record into them, and the merged one links to the kept one", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  await backToTheSeed(browser);

  const owner = await signInStaff(browser, "Owner (demo)", "/");
  await owner.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Customers" }).click();
  await expect(owner.getByRole("heading", { level: 1, name: "Customers" })).toBeVisible();

  // by phone, with the phone masked in the results
  await owner.getByRole("searchbox", { name: "Name, phone or plate" }).fill("011-0000 1004");
  await owner.getByRole("button", { name: "Search", exact: true }).click();
  const rajesh = owner.getByRole("list", { name: "Customers found" }).getByRole("listitem");
  await expect(rajesh).toHaveCount(1);
  await expect(rajesh).toContainText("011-•••• 1004");
  await rajesh.getByRole("link", { name: "Rajesh Kumar" }).click();

  // the profile has the full phone, and the 400 Points expiring on 20 Dec
  await expect(owner.getByRole("heading", { level: 1, name: "Rajesh Kumar" })).toBeVisible();
  const rajeshUrl = owner.url();
  await expect(
    owner.getByRole("region", { name: "Contact" }).getByRole("link", { name: "Call 011-0000 1004" }),
  ).toBeVisible();
  await owner.getByRole("button", { name: "Points Lots" }).click();
  await expect(owner.getByRole("list", { name: "Points Lots" })).toContainText("expires Sun, 20 Dec 2026");

  // Nurul's Walk-in record merged into Rajesh's, after the preview and the warning
  await owner.getByRole("button", { name: "More actions" }).click();
  const merge = owner.getByRole("region", { name: "Customer Merge" });
  await merge.getByRole("searchbox", { name: "Find the other record" }).fill("011-0000 1003");
  await merge.getByRole("button", { name: "Search", exact: true }).click();
  await merge.getByRole("button", { name: "Merge Nurul Huda into this one" }).click();
  const preview = merge.getByRole("region", { name: "What moves to Rajesh Kumar" });
  await expect(preview).toContainText("Nurul Huda · 011-•••• 1003");
  await expect(preview.getByRole("definition").first()).toBeVisible();
  await expect(merge.getByText("This can't be undone")).toBeVisible();
  await merge.getByLabel("Your password").fill(PERSONA_PASSWORD);
  await merge.getByRole("button", { name: "Merge the records" }).click();
  await expect(owner.getByRole("status", { name: "Records merged" })).toContainText(
    "Nurul Huda is now part of Rajesh Kumar.",
  );
  await expect(owner.getByRole("region", { name: "Garage" })).toContainText("Honda City");

  // the merged record now points to the one kept
  await owner.goto(admin("/customers?q=011-0000%201003"));
  const nurul = owner.getByRole("list", { name: "Customers found" }).getByRole("listitem");
  await expect(nurul).toContainText("Nurul Huda");
  await expect(nurul).toContainText("Merged into Rajesh Kumar");
  await nurul.getByRole("link", { name: "Rajesh Kumar" }).click();
  await expect(owner).toHaveURL(rajeshUrl);
  await expect(owner.getByRole("heading", { level: 1, name: "Rajesh Kumar" })).toBeVisible();

  // once more on a phone, in dark mode and BM
  await owner.goto(admin("/profile"));
  await owner.getByRole("radiogroup", { name: "Theme" }).getByText("Dark", { exact: true }).click();
  await expect(owner.locator("html")).toHaveClass(/\bdark\b/);
  await owner.getByRole("radiogroup", { name: "Interface language" }).getByText("Bahasa Melayu").click();
  await expect(owner.getByRole("heading", { level: 1, name: "Profil" })).toBeVisible();
  await owner.setViewportSize(PHONE.viewport);

  await owner.goto(admin("/customers?q=011-0000%201003"));
  await expect(owner.getByRole("heading", { level: 1, name: "Pelanggan" })).toBeVisible();
  await expect(owner.getByRole("list", { name: "Pelanggan dijumpai" })).toContainText(
    "Digabungkan ke dalam Rajesh Kumar",
  );
  await expect(owner.locator("html")).toHaveClass(/\bdark\b/);
  await fitsThePhone(owner);

  await owner.goto(rajeshUrl);
  await owner.getByRole("button", { name: "Tindakan lain" }).click();
  await expect(owner.getByRole("region", { name: "Gabungan Pelanggan" })).toBeVisible();
  await expect(owner.getByRole("region", { name: "Garaj" })).toContainText("Honda City");
  await fitsThePhone(owner);

  await owner.context().close();
});

// even when the test fails partway through
test.afterAll(async ({ browser }) => {
  await backToTheSeed(browser);
});
