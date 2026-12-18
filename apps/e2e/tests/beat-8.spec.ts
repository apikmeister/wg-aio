import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { admin, demoHub, fitsThePhone, origin, PHONE, resetDemo, signInMember, signInStaff } from "../support/pages.js";

const TAN_PHONE = "011-0000 1002";
const C200 = "2021 Mercedes-Benz C200 Avantgarde";

const listing = (page: Page, title: string) =>
  page.getByRole("article").filter({ has: page.getByRole("heading", { name: title, exact: true }) });

test("beat 8: Sales sells the C200 to Tan Mei Ling, who joins WG Club with Pending Points and the welcome Voucher, and stays Silver", async ({
  browser,
}) => {
  test.setTimeout(180_000);

  const hub = await demoHub(browser);
  await resetDemo(hub);

  const sales = await signInStaff(browser, "Marcus", "/showroom/listings");
  await expect(listing(sales, C200)).toContainText("Available");
  await listing(sales, C200).getByRole("link", { name: "Sell this car" }).click();
  await expect(sales).toHaveURL(/\/showroom\/sell\?listing=[0-9a-f-]{36}$/);

  // she has no record, so Sales adds her with WhatsApp in Chinese
  await sales.getByRole("textbox", { name: "Buyer's phone" }).fill(TAN_PHONE);
  await sales.getByRole("button", { name: "Find buyer" }).click();
  const newBuyer = sales.getByRole("form", { name: "New buyer" });
  await expect(newBuyer).toContainText("No Customer has +601100001002 yet.");
  await newBuyer.getByRole("textbox", { name: "Name" }).fill("Tan Mei Ling");
  await newBuyer.getByText("中文", { exact: true }).click();
  await newBuyer.getByRole("button", { name: "Add buyer" }).click();
  await expect(sales.getByRole("heading", { name: "Tan Mei Ling" })).toBeVisible();
  await expect(
    sales.getByText("Tan Mei Ling needs at least 100 spendable Points for a discount on this car."),
  ).toBeVisible();

  // RM168,800 with no discount, so 1,688 Points at RM100 a Point and no Tier multiplier
  const summary = sales.getByRole("region", { name: "The sale" });
  await expect(summary).toContainText(/Net amount\s*RM\s168,800\.00/);
  await expect(summary).toContainText(/Points the buyer earns\s*1,688 Points/);
  const payment = sales.getByRole("group", { name: "Payment 1" });
  await payment.getByRole("button", { name: /^Use RM\s168,800\.00$/ }).click();
  await payment.getByRole("textbox", { name: "Reference" }).fill("TT-C200");
  await sales.getByRole("button", { name: "Record sale" }).click();

  const sold = sales.getByRole("status", { name: "Sold to Tan Mei Ling" });
  await expect(sold).toContainText(/1,688 Points, Pending until Sat,? 26 Dec 2026/);
  await expect(sold).toContainText(/welcome Ceramic Coating Voucher, valid until/);

  await sold.getByRole("link", { name: "See the Listings" }).click();
  await expect(sales).toHaveURL(admin("/showroom/listings"));
  await expect(listing(sales, C200)).toContainText("Sold");
  await expect(listing(sales, C200).getByRole("link", { name: "Sell this car" })).toHaveCount(0);

  await sales.goto(admin("/showroom/my-sales"));
  const sale = listing(sales, C200);
  await expect(sale).toContainText("Tan Mei Ling · +601100001002");
  await expect(sale).toContainText(/Points given\s*1,688/);
  await sales.context().close();

  // her invite to WG Club is in the Dev Inbox, in Chinese
  await hub.goto(`${origin("ORIGIN_ROOT")}/demo/inbox`);
  const search = hub.getByRole("searchbox", { name: "Customer phone" });
  await search.fill(TAN_PHONE);
  await search.press("Enter");
  const messages = hub.getByRole("list", { name: "Dev Inbox" }).getByRole("listitem");
  await expect(messages.filter({ hasText: "您现已成为 WG Club 会员" })).toHaveCount(1);

  // her persona card works now; with no Tier multiplier on a car she stays Silver
  await hub.goto(`${origin("ORIGIN_ROOT")}/demo`);
  await signInMember(hub, "Tan Mei Ling");
  // her first sign-in claims the car's Points, and Home says so
  await expect(hub.getByRole("region", { name: "Your 1,688 Points are here" })).toBeVisible();
  await expect(hub.getByRole("region", { name: "Points", exact: true })).toContainText(
    /1,688 Points pending, available Sat,? 26 Dec 2026/,
  );
  await hub.goto(`${origin("ORIGIN_CLUB")}/tier`);
  await expect(hub.getByRole("region", { name: "Your Tier" })).toContainText("Silver");
  await hub.context().close();

  // once more on a phone, in dark mode and BM
  const phone = await signInStaff(browser, "Marcus", "/showroom/listings", PHONE);
  await phone.goto(admin("/profile"));
  await phone.getByRole("radiogroup", { name: "Theme" }).getByText("Dark mode", { exact: true }).click();
  await expect(phone.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);
  await phone.getByRole("radiogroup", { name: "Interface language" }).getByText("Bahasa Melayu").click();
  await expect(phone.getByRole("radio", { name: "Mod gelap" })).toBeChecked();

  await phone.goto(admin("/showroom/listings"));
  await expect(phone.getByRole("heading", { level: 1, name: "Senarai kereta" })).toBeVisible();
  await expect(listing(phone, C200)).toContainText("Dijual");
  await expect(phone.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);
  await fitsThePhone(phone);

  await phone.goto(admin("/showroom/sell"));
  await expect(phone.getByRole("heading", { level: 1, name: "Rekod jualan" })).toBeVisible();
  await expect(phone.getByRole("radiogroup", { name: "Kereta" })).toBeVisible();
  await fitsThePhone(phone);

  await phone.goto(admin("/showroom/enquiries"));
  await expect(phone.getByRole("heading", { level: 1, name: "Pertanyaan" })).toBeVisible();
  await expect(phone.getByRole("article").first()).toBeVisible();
  await fitsThePhone(phone);

  await phone.goto(admin("/showroom/my-sales"));
  await expect(listing(phone, C200)).toContainText("1,688");
  await fitsThePhone(phone);

  await phone.context().close();
});
