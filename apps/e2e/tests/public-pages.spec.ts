import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { backToTheSeed, demoHub, fitsThePhone, PHONE, readFromPage, root, signInStaff } from "../support/pages.js";

const CAMRY = "2021 Toyota Camry 2.5 V";
const BANNER = "Demo. Every name, phone number and booking here is made up.";
const CREDIT = "Concept prototype by Fiqvis, not an official Wheelersgate system";

type Listings = { listings: { id: string; title: string; status: string }[] };
type Terms = { version: number; body: { en: string } };

const listing = (page: Page, title: string) =>
  page.getByRole("article").filter({ has: page.getByRole("heading", { name: title, exact: true }) });

async function hasTheDemoChrome(page: Page) {
  await expect(page.getByRole("note").filter({ hasText: BANNER })).toBeVisible();
  await expect(page.getByRole("contentinfo").getByText(CREDIT)).toBeVisible();
}

async function listingsOnTheSite(page: Page) {
  const { body } = await readFromPage<Listings>(page, root("/api/public/listings"));
  return body.listings;
}

test.afterAll(async ({ browser }) => {
  // a car goes off the site below
  await backToTheSeed(browser);
});

test("the Contact link leads to the Booking Terms, each car has its own page, and a draft has none", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const page = await demoHub(browser);
  await page.goto(root());
  const contact = page.getByRole("region", { name: "Contact" });

  // the terms in force, as the backend has them
  await contact.getByRole("link", { name: "Booking Terms" }).click();
  await expect(page).toHaveURL(root("/booking-terms"));
  await expect(page.getByRole("heading", { level: 1, name: "Booking Terms" })).toBeVisible();
  const { body: terms } = await readFromPage<Terms>(page, root("/api/public/booking-terms"));
  await expect(page.getByText(new RegExp(`^Version ${terms.version} · in force since `))).toBeVisible();
  await expect(page.getByRole("main")).toContainText(terms.body.en.split(/\n{2,}/)[0]!);
  await hasTheDemoChrome(page);

  // from the home page to every car for sale, narrowed in the link, then to one car's own page
  await page.goto(root());
  await page
    .getByRole("region", { name: "Cars for sale" })
    .getByRole("link", { name: "See all cars for sale" })
    .click();
  await expect(page).toHaveURL(root("/cars"));
  await expect(page.getByRole("heading", { level: 1, name: "Cars for sale" })).toBeVisible();
  await expect(page.getByRole("banner").getByRole("link", { name: "Wheelersgate Automotives" })).toBeVisible();
  await page.getByRole("button", { name: /All makes/ }).click();
  await page.getByRole("option", { name: "Toyota" }).click();
  await expect(page).toHaveURL(root("/cars?make=Toyota"));
  await hasTheDemoChrome(page);
  await page.getByRole("list", { name: "Cars" }).getByRole("link", { name: CAMRY }).click();
  await expect(page).toHaveURL(new RegExp(`^${root("/cars/")}[0-9a-f-]{36}$`));
  await expect(page.getByRole("heading", { level: 1, name: CAMRY })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Specs" })).toBeVisible();
  await expect(page.getByText(/^About RM [\d,]+ a month$/)).toBeVisible();
  await expect(page.getByRole("form", { name: "Ask us to WhatsApp you" })).toBeVisible();
  await hasTheDemoChrome(page);
  const camryPage = page.url();

  // the buyer saves the Camry and a similar car on this phone, then compares them
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const similar = page.getByRole("region", { name: "Similar cars" });
  const other = (await similar.getByRole("heading", { level: 3 }).first().textContent())!;
  await similar.getByRole("button", { name: `Save ${other}` }).click();
  await page.getByRole("link", { name: "2 saved cars" }).click();
  await expect(page).toHaveURL(root("/cars/saved"));
  const compare = page.getByRole("table", { name: "Compare" });
  await expect(compare.locator("thead th")).toHaveCount(2);
  await expect(compare.getByRole("link", { name: CAMRY })).toBeVisible();
  await expect(compare.getByRole("link", { name: other })).toBeVisible();
  await page.goto(camryPage);

  // a sold car is shown, with nothing to ask
  const sold = (await listingsOnTheSite(page)).find((l) => l.status === "sold")!;
  await page.goto(root(`/cars/${sold.id}`));
  await expect(page.getByRole("heading", { level: 1, name: sold.title })).toBeVisible();
  await expect(page.getByRole("main").getByText("Sold", { exact: true })).toBeVisible();
  await expect(page.getByRole("form")).toHaveCount(0);

  // Sales takes the Camry off the site, and its page goes with it
  const sales = await signInStaff(browser, "Marcus", "/showroom/listings");
  await listing(sales, CAMRY).getByRole("button", { name: "More" }).click();
  await sales.getByRole("menuitem", { name: "Take off the site" }).click();
  await expect(listing(sales, CAMRY)).toContainText("Draft");
  await sales.context().close();

  // the backend refreshes the cached car once the change commits
  await expect(async () => {
    await page.goto(camryPage);
    await expect(page.getByRole("heading", { name: "This car is no longer listed" })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: CAMRY })).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("link", { name: "All cars for sale" })).toHaveAttribute(
    "href",
    "/cars",
  );
  const camryId = camryPage.split("/").pop()!;
  // a soft 404: the page answers 200 with the not-found page, so the 404 is checked on the API
  expect((await readFromPage(page, root(`/api/public/listings/${camryId}`))).status).toBe(404);
  await page.context().close();
});

test("the public pages fit a phone in dark mode", async ({ browser }) => {
  const page = await demoHub(browser, PHONE);
  const [first] = await listingsOnTheSite(page);
  const pages = [
    ["/booking-terms", "Booking Terms"],
    ["/cars", "Cars for sale"],
    [`/cars/${first!.id}`, first!.title],
  ] as const;

  const theme = page.getByRole("banner").getByRole("button", { name: "Theme: Match device" });
  for (const [i, [path, heading]] of pages.entries()) {
    await page.goto(root(path));
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    // switched once on the first page, then remembered
    if (i === 0) {
      await theme.click();
      await page.getByRole("menuitemradio", { name: "Dark" }).click();
    }
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await fitsThePhone(page);
  }
  await page.context().close();
});
