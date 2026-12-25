import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  backToTheSeed,
  club,
  demoHub,
  fitsThePhone,
  origin,
  PHONE,
  readFromPage,
  resetDemo,
  root,
  setClock,
  signInStaff,
} from "../support/pages.js";

const branch = (page: Page, name: string) =>
  page.getByRole("region", { name: "Branches" }).getByRole("article", { name });

type Catalogue = { services: { code: string; rates: { sizeClass: string; priceSen: number }[] }[] };

// Farah pays list price and drives a medium car, so WG Club's total can be held against the site's
async function farahOnThePublicSite(page: Page) {
  await page.getByRole("button", { name: "Use Farah Aziz" }).click();
  await expect(page).toHaveURL(new RegExp(`^${club("/sign-in")}`));
  await page.goto(root());
  await expect(page.getByRole("heading", { level: 1, name: "Premium care for everyday cars" })).toBeVisible();
}

test.afterAll(async ({ browser }) => {
  // the beats after this file start from the morning
  await backToTheSeed(browser);
});

test("beat 10: a visitor prices a car, finds a Branch open by the Demo Clock, opens a car and hands off to WG Club; then the Roadmap", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const hub = await demoHub(browser);
  await resetDemo(hub);
  await farahOnThePublicSite(hub);
  const page = hub;

  // 08:00 on the story morning: nothing has opened yet
  await expect(branch(page, "Kota Damansara")).toContainText(/Opens today 9:30\sam/);
  await expect(branch(page, "Cheras")).toContainText(/Opens today 10\sam/);

  // a medium car, Ceramic Coating with deep swirls: Fine Polish and Ceramic Coating
  const prices = page.getByRole("region", { name: "What does your car need?" });
  const sizes = prices.getByRole("radiogroup", { name: "Car size" });
  // no size looks picked until she picks one
  await expect(sizes.getByRole("radio", { name: /Medium/ })).not.toBeChecked();
  await sizes.getByText("Medium", { exact: true }).click();
  await expect(sizes.getByRole("radio", { name: /Medium/ })).toBeChecked();
  const lasting = prices.getByRole("group", { name: "Ceramic Coating" });
  // the swirl level picks the card
  await lasting.getByRole("radio", { name: "Deep swirls" }).click();
  const { body: catalogue } = await readFromPage<Catalogue>(page, root("/api/public/catalogue"));
  const listed = (code: string) =>
    catalogue.services.find((s) => s.code === code)!.rates.find((r) => r.sizeClass === "M")!.priceSen;
  const sen = listed("fine_polish") + listed("ceramic_coating");
  const rm = (sen / 100).toLocaleString("en-GB");
  await expect(lasting.getByRole("button", { name: "Chosen" })).toHaveAccessibleDescription(`RM ${rm}`);
  const tray = page.getByRole("region", { name: "Estimate" });
  await expect(tray).toContainText("Estimate · 1 pick");
  await expect(tray).toContainText(`RM ${rm}`);

  // a car in the Showroom and back again, by Back and by its own link, with the estimate intact
  const showroom = page.getByRole("region", { name: "Cars for sale" });
  const theVios = showroom.getByRole("link", { name: /Vios 1\.5 G/ });
  const estimateIntact = async () => {
    await expect(sizes.getByRole("radio", { name: /Medium/ })).toBeChecked();
    await expect(lasting.getByRole("button", { name: "Chosen" })).toHaveAccessibleDescription(`RM ${rm}`);
    await expect(tray).toContainText("Estimate · 1 pick");
    await expect(tray).toContainText(`RM ${rm}`);
  };
  // a section link first, so Back has to return to an address with a section in it
  await tray.getByRole("link", { name: "Change size" }).click();
  await expect(page).toHaveURL(root("/#size"));
  await showroom.getByRole("button", { name: /^Show all \d+$/ }).click();
  await theVios.click();
  await expect(page.getByRole("heading", { level: 1, name: /Vios 1\.5 G/ })).toBeVisible();
  await expect(page.getByText("Buyers join WG Club with Points and a Ceramic Coating Voucher.")).toBeVisible();
  await expect(page.getByRole("form", { name: "Ask about this car" })).toBeVisible();
  await page.goBack();
  await estimateIntact();
  await theVios.click();
  await page.getByRole("link", { name: "All cars for sale" }).click();
  await estimateIntact();
  await expect(showroom).toBeInViewport();

  // evening on the Demo Clock: Cheras is open till 9, Kota Damansara is shut until Monday
  await setClock(page, "19:30");
  await expect(branch(page, "Cheras")).toContainText("Open now");
  await expect(branch(page, "Kota Damansara")).toContainText(/Opens Mon 9:30\sam/);

  // the hand-off carries the size and the Services, and no price
  await tray.getByRole("button", { name: "Book in WG Club" }).click();
  const dialog = page.getByRole("dialog", { name: "Continue in WG Club" });
  const carried = dialog.getByRole("group", { name: "Carried over · Medium" });
  await expect(carried).toContainText("Ceramic Coating · Deep swirls");
  await expect(carried).toContainText("Fine Polish + Ceramic Coating");
  const link = new URL((await dialog.getByRole("link", { name: "Continue to WG Club" }).getAttribute("href"))!);
  expect(link.origin + link.pathname).toBe(club("/book"));
  expect(Object.fromEntries(link.searchParams)).toEqual({ size: "M", services: "fine_polish,ceramic_coating" });

  // signed out in WG Club, so sign-in first, then back to the same Booking
  await dialog.getByRole("link", { name: "Continue to WG Club" }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/sign-in" && url.searchParams.has("next"));
  const waiting = page.getByRole("region", { name: "Waiting for you" });
  await expect(waiting).toContainText("Fine Polish");
  await expect(waiting).toContainText("Ceramic Coating");
  await expect(waiting).toContainText("Size: Medium");
  await page.getByRole("button", { name: "Use Farah Aziz" }).click();
  await expect(page.getByLabel("6-digit code")).toHaveValue(/^\d{6}$/);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL((url) => url.origin === origin("ORIGIN_CLUB") && url.pathname === "/book");

  // her Mazda by its size and both Services, priced again by the server
  await expect(page.getByRole("region", { name: "Car" })).toContainText("Mazda 3");
  // her last visit was at Cheras, so it's picked and folded already
  const branches = page.getByRole("radiogroup", { name: "Branch" });
  await expect(page.getByRole("region", { name: "Branch" })).toContainText("Cheras");
  await expect(branches).toBeHidden();
  await page.getByRole("button", { name: "Change Branch" }).click();
  await expect(branches.getByRole("radio", { name: /Cheras/ })).toBeChecked();
  await branches.getByText("Cheras", { exact: true }).click();
  await expect(branches.getByRole("radio", { name: /Cheras/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Fine Polish" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Ceramic Coating" })).toBeChecked();
  await expect(page.getByRole("region", { name: "Total" })).toContainText(new RegExp(`RM\\s${rm}\\.00`));
  await page.context().close();

  // the Owner's dashboard again, then the Roadmap and the credit line
  const owner = await signInStaff(browser, "Owner (demo)", "/");
  await expect(owner.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await owner.getByRole("navigation", { name: "Demo" }).getByRole("link", { name: "Roadmap" }).click();
  await expect(owner).toHaveURL(root("/demo/roadmap"));
  await expect(owner.getByRole("heading", { level: 1, name: "Roadmap" })).toBeVisible();
  await expect(owner.getByRole("region", { name: "Phase 2" }).getByRole("listitem")).toHaveCount(12);
  await expect(
    owner.getByRole("main").getByText("Concept prototype by Fiqvis, not an official Wheelersgate system"),
  ).toBeVisible();
  await owner.context().close();
});

test("the public home fits a phone, dark in either theme, in English and Bahasa Melayu", async ({ browser }) => {
  const page = await demoHub(browser, PHONE);
  await page.goto(root());
  await expect(page.getByRole("heading", { level: 1, name: "Premium care for everyday cars" })).toBeVisible();

  // a new visitor's theme is light, and the home page is dark without changing it
  const html = page.locator("html");
  await expect(html).toHaveClass(/\bdark\b/);
  await fitsThePhone(page);
  await page.getByRole("region", { name: "Contact" }).getByRole("link", { name: "Booking Terms" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Booking Terms" })).toBeVisible();
  await expect(html).toHaveClass(/\blight\b/);
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Premium care for everyday cars" })).toBeVisible();
  await expect(html).toHaveClass(/\bdark\b/);

  await page.goto(root("/booking-terms"));
  await page.getByRole("banner").getByRole("button", { name: "Switch to dark mode" }).click();
  // links from the smaller pages land on their section
  for (const [hash, name] of [
    ["prices", "What does your car need?"],
    ["showroom", "Cars for sale"],
    ["branches", "Branches"],
  ] as const) {
    await page.goto(root("/booking-terms"));
    await page.goto(root(`/#${hash}`));
    await expect(page.getByRole("region", { name, exact: true })).toBeInViewport();
  }

  // and the dark she chose there is still hers after the home page
  await page.goto(root());
  await expect(html).toHaveClass(/\bdark\b/);
  await page.getByRole("region", { name: "Contact" }).getByRole("link", { name: "Booking Terms" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Booking Terms" })).toBeVisible();
  await expect(page.getByRole("banner").getByRole("button", { name: "Switch to light mode" })).toBeVisible();
  await expect(html).toHaveClass(/\bdark\b/);
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Premium care for everyday cars" })).toBeVisible();

  await page.getByRole("banner").getByRole("button", { name: "Menu" }).click();
  const menu = page.getByRole("dialog", { name: "Menu" });
  await menu.getByRole("button", { name: /Language/ }).click();
  await page.getByRole("option", { name: "Bahasa Melayu" }).click();
  await expect(menu.getByRole("link", { name: "Cawangan" })).toBeVisible();
  await expect(menu.getByRole("button", { name: /Bahasa/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { level: 1, name: "Penjagaan premium untuk kereta harian" })).toBeVisible();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);

  const prices = page.getByRole("region", { name: "Apa yang kereta anda perlukan?" });
  await prices
    .getByRole("group", { name: "Cucian Kereta Premium", exact: true })
    .getByRole("button", { name: "Pilih" })
    .click();
  const tray = page.getByRole("region", { name: "Anggaran" });
  await expect(tray).toBeVisible();
  await fitsThePhone(page);

  // at the very bottom the whole footer, language menu and all, sits clear of the tray
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(async () => {
    const footer = (await page.getByRole("contentinfo").boundingBox())!;
    const above = (await tray.boundingBox())!;
    expect(footer.y + footer.height).toBeLessThanOrEqual(above.y + 1);
  }).toPass();
  await page.context().close();
});
