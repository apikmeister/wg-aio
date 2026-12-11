import { expect, test } from "@playwright/test";
import { club, demoHub, fitsThePhone, PHONE, readFromPage, resetDemo, signInMember } from "../support/pages.js";

// Lim leaves a Voucher behind and his language saved, so the next spec starts from the seed again
test.afterAll(async ({ browser }) => {
  const hub = await demoHub(browser);
  await resetDemo(hub);
  await hub.context().close();
});

test("a Member gets a Reward with their Points and finds the Voucher with its QR in the wallet", async ({
  browser,
}) => {
  test.setTimeout(180_000);

  const hub = await demoHub(browser);
  await resetDemo(hub);
  await hub.context().close();
  const lim = await demoHub(browser, PHONE);
  await signInMember(lim, "Lim Wei Ken");

  await lim.getByRole("navigation", { name: "WG Club" }).getByRole("link", { name: "Rewards" }).click();
  await expect(lim).toHaveURL(club("/rewards"));
  const { body: before } = await readFromPage<{ spendable: number }>(lim, club("/api/club/rewards"));

  // Rewards from both Companies; the dearest car one is still out of reach
  await expect(lim.getByRole("region", { name: "WG Detailing" })).toBeVisible();
  const car = lim
    .getByRole("region", { name: "Wheelersgate Automotives" })
    .getByRole("article", { name: "RM1,000 off your next car" });
  await expect(car).toContainText("20,000 Points");
  await expect(car).toContainText(/more Points needed/);
  await expect(car.getByRole("button")).toHaveCount(0);
  await fitsThePhone(lim);

  // told first that an unused Voucher returns nothing
  const wash = lim.getByRole("article", { name: "Free Premium Car Wash" });
  await wash.getByRole("button", { name: "Get this Reward" }).click();
  const notice = lim.getByRole("region", { name: "Before you get it" });
  await expect(notice).toContainText("An unused Voucher returns nothing when it expires");
  await expect(notice).toContainText("800 Points come off your balance now, and the Voucher lasts 6 months.");
  await notice.getByRole("button", { name: "Get it for 800 Points" }).click();

  const done = lim.getByRole("region", { name: "Your Voucher is ready" });
  await expect(done.getByRole("img", { name: "QR for Free Premium Car Wash" })).toBeVisible();
  const left = (before.spendable - 800).toLocaleString("en-GB");
  await expect(done).toContainText(`${left} Points left to spend`);
  await expect(lim.getByRole("region", { name: "Ready to spend" })).toContainText(left);
  await fitsThePhone(lim);

  await done.getByRole("link", { name: "See all your Vouchers" }).click();
  await expect(lim).toHaveURL(club("/vouchers"));
  const voucher = lim.getByRole("region", { name: "Ready to use" }).getByRole("article", {
    name: "Free Premium Car Wash",
  });
  await expect(voucher.getByRole("img", { name: "QR for Free Premium Car Wash" })).toBeVisible();
  await expect(voucher).toContainText("Covers one Premium Car Wash");
  await expect(voucher).toContainText("Use at WG Detailing");
  await expect(voucher).toContainText("Expires Sat, 12 Jun 2027");
  await fitsThePhone(lim);

  // once more in dark mode and BM
  await lim.getByRole("banner").getByRole("link", { name: "Profile" }).click();
  await lim.getByRole("radiogroup", { name: "Theme" }).getByText("Dark mode", { exact: true }).click();
  await expect(lim.locator("html")).toHaveClass(/\bdark\b/);
  await lim.getByRole("radiogroup", { name: "Interface language" }).getByText("Bahasa Melayu").click();
  await expect(lim.getByRole("radio", { name: "Mod gelap" })).toBeChecked();
  await lim.goto(club("/vouchers"));
  await expect(lim.getByRole("heading", { level: 1, name: "Baucar anda" })).toBeVisible();
  await expect(
    lim
      .getByRole("region", { name: "Sedia digunakan" })
      .getByRole("img", { name: "QR untuk Cucian Kereta Premium Percuma" }),
  ).toBeVisible();
  await fitsThePhone(lim);

  await lim.getByRole("link", { name: /Kembali ke Ganjaran/ }).click();
  await expect(lim.getByRole("heading", { level: 1, name: "Ganjaran" })).toBeVisible();
  await lim
    .getByRole("article", { name: "Diskaun RM20 untuk detailing" })
    .getByRole("button", { name: "Dapatkan Ganjaran ini" })
    .click();
  await expect(lim.getByRole("region", { name: "Sebelum anda mendapatkannya" })).toContainText(
    "Baucar yang tidak digunakan tidak memulangkan apa-apa",
  );
  await expect(lim.locator("html")).toHaveClass(/\bdark\b/);
  await fitsThePhone(lim);

  // home leads to Rewards, and Rewards to the wallet
  await lim.getByRole("navigation", { name: "WG Club" }).getByRole("link", { name: "Utama" }).click();
  const points = lim.getByRole("region", { name: "Mata" });
  await expect(points.getByRole("link", { name: "Baucar anda" })).toHaveCount(0);
  await points.getByRole("link", { name: "Tebus Ganjaran" }).click();
  await expect(lim).toHaveURL(club("/rewards"));
  await lim.getByRole("link", { name: "Baucar anda", exact: true }).click();
  await expect(lim).toHaveURL(club("/vouchers"));
  await fitsThePhone(lim);

  await lim.context().close();
});
