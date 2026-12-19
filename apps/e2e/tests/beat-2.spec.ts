import { expect, test } from "@playwright/test";
import type { Browser } from "@playwright/test";
import { fitsThePhone, fromDemoHub, origin, PHONE, signInStaff } from "../support/pages.js";

// he follows the public site's link signed out, signs in, and lands back on it with the picks intact
async function signInAhmadFrom(browser: Browser, link: string) {
  const page = await fromDemoHub(browser, "Ahmad Rizal", PHONE);
  await expect(page).toHaveURL(new RegExp(`^${origin("ORIGIN_CLUB")}/sign-in`));
  await page.goto(`${origin("ORIGIN_CLUB")}${link}`);
  await expect(page).toHaveURL((url) => url.pathname === "/sign-in" && isLink(url.searchParams.get("next"), link));
  // the card sends a real code to the Dev Inbox and reads it back into the form
  await page.getByRole("button", { name: "Use Ahmad Rizal" }).click();
  await expect(page.getByLabel("6-digit code")).toHaveValue(/^\d{6}$/);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL((url) => url.origin === origin("ORIGIN_CLUB") && isLink(url.href, link));
  return page;
}

// the same page and query, however the commas were encoded on the way
function isLink(href: string | null, link: string) {
  if (!href) return false;
  const [a, b] = [new URL(href, "http://x"), new URL(link, "http://x")];
  return a.pathname === b.pathname && a.searchParams.toString() === b.searchParams.toString();
}

async function signInFrontDesk(browser: Browser) {
  const page = await signInStaff(browser, "Nadia", "/board");
  await expect(page.getByRole("grid", { name: /Bay board/ })).toBeVisible();
  return page;
}

// what the public site's "Book in WG Club" dialog hands over, with a doctored total added
const HANDOFF = "/book?size=M&branch=chr&services=fine_polish,ceramic_coating&total=1&price=0.01&deposit=0";

test("beat 2: Ahmad books his Civic with a Deposit on his phone, and the board shows it", async ({ browser }) => {
  test.setTimeout(120_000);
  const frontDesk = await signInFrontDesk(browser);
  const ahmad = await signInAhmadFrom(browser, HANDOFF);

  // the hand-off picks the car, Branch and Services; the doctored total changes nothing
  await expect(ahmad.getByRole("region", { name: "Car" })).toContainText("Honda Civic FE");
  await expect(ahmad.getByRole("region", { name: "Branch" })).toContainText("Cheras");
  const total = ahmad.getByRole("region", { name: "Total" });
  await expect(total).toContainText(/RM\s997\.50/);
  await expect(total).toContainText(/RM\s100\.00/);
  await expect(ahmad.getByText(/RM\s(1\.00|0\.01|0\.00)/)).toHaveCount(0);

  // partway through he switches to Bahasa Melayu on his Profile; it's saved to his Login and the cookie follows
  const booking = ahmad.url();
  await ahmad.getByRole("banner").getByRole("link", { name: "Profile" }).click();
  const saved = ahmad.waitForResponse(
    (r) => r.url().endsWith("/api/club/profile/preferences") && r.request().method() === "PUT",
  );
  await ahmad.getByRole("radiogroup", { name: "Interface language" }).getByText("Bahasa Melayu").click();
  expect((await saved).status()).toBe(200);
  await expect(ahmad.getByRole("heading", { level: 1, name: "Profil" })).toBeVisible();
  await ahmad.goto(booking);
  await expect(ahmad.getByRole("heading", { level: 1, name: "Tempahan Baharu" })).toBeVisible();
  const cookies = await ahmad.context().cookies(origin("ORIGIN_CLUB"));
  expect(cookies.find((c) => c.name === "__Host-wg_lang")?.value).toBe("ms");
  // still the same picks, and still the server's total
  await expect(ahmad.getByRole("region", { name: "Jumlah" })).toContainText(/RM\s997\.50/);
  await fitsThePhone(ahmad);

  // 10:00, as the script has it: an 08:00 reset leaves it bookable
  const ten = ahmad.getByRole("radiogroup", { name: "Masa mula" }).getByRole("radio", { name: "10:00" });
  await expect(ten).toBeEnabled();
  await ten.click();
  // the Terms were reworded after his last visit, so he ticks them again
  const pay = ahmad.getByRole("button", { name: /^Bayar Deposit RM\s100\.00$/ });
  await expect(pay).toBeDisabled();
  await ahmad.getByText("Saya menerima Terma Tempahan (versi 2)").click();
  await expect(ahmad.getByRole("checkbox", { name: /Terma Tempahan/ })).toBeChecked();

  const posted = ahmad.waitForRequest((r) => r.url().endsWith("/api/club/bookings") && r.method() === "POST");
  const answered = ahmad.waitForResponse(
    (r) => r.url().endsWith("/api/club/bookings") && r.request().method() === "POST",
  );
  await pay.click();
  const body = (await posted).postDataJSON() as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(["acceptTermsVersion", "branchId", "serviceIds", "start", "vehicleId"]);
  expect(body.acceptTermsVersion).toBe(2);
  expect((await answered).status()).toBe(201);

  // from the moment the Booking exists, the board's polling shows it within 3 seconds
  const g2 = frontDesk.getByRole("row").filter({ has: frontDesk.getByRole("rowheader", { name: /^G2/ }) });
  const civic = g2.getByRole("button", { name: /WXY 8812, Ahmad Rizal, 10:00–/ });
  await expect(civic).toBeVisible({ timeout: 3_000 });
  await expect(civic).toHaveAccessibleName(/Tentative/);

  // the mock payment page: the server's amount, a running hold, then a simulated DuitNow payment
  await expect(ahmad).toHaveURL(new RegExp(`^${origin("ORIGIN_CLUB")}/pay/[0-9a-f-]{36}$`));
  await expect(ahmad.getByRole("heading", { level: 1, name: "Bayar Deposit" })).toBeVisible();
  await expect(ahmad.getByText(/^RM\s100\.00$/)).toBeVisible();
  await expect(ahmad.getByRole("timer")).toHaveText(/^1[0-5]:\d\d$/);
  await expect(ahmad.getByRole("radio", { name: "DuitNow QR" })).toBeChecked();
  await fitsThePhone(ahmad);
  await ahmad.getByRole("button", { name: "Simulasi berjaya" }).click();
  await expect(ahmad.getByRole("heading", { name: "Tempahan disahkan" })).toBeVisible();

  // then the Booking itself, said to be booked once, with its check-in QR
  await expect(ahmad).toHaveURL(new RegExp(`^${origin("ORIGIN_CLUB")}/bookings/[0-9a-f-]{36}$`), { timeout: 10_000 });
  await expect(ahmad.getByRole("region", { name: "Sudah ditempah" })).toBeVisible();
  await expect(ahmad.getByRole("img", { name: /QR daftar masuk/ })).toBeVisible();
  await fitsThePhone(ahmad);

  // and home has the visit too
  await ahmad.getByRole("link", { name: /Kembali ke Utama/ }).click();
  await expect(ahmad).toHaveURL(`${origin("ORIGIN_CLUB")}/`);
  const next = ahmad.getByRole("region", { name: "Lawatan seterusnya" });
  await expect(next).toContainText("Sab, 12 Dis 2026, 10:00");
  await expect(next.getByRole("img", { name: /QR daftar masuk/ })).toBeVisible();
  await expect(ahmad.getByRole("region", { name: "Mata" })).toContainText("Gold");
  await expect(ahmad.getByRole("region", { name: "Garaj" })).toContainText("WXY 8812");
  await fitsThePhone(ahmad);

  await expect(civic).toHaveAccessibleName(/Confirmed/, { timeout: 3_500 });

  // the language stays on the next first paint, from the Login and the cookie
  await ahmad.reload();
  await expect(ahmad.getByRole("heading", { level: 1, name: "Selamat kembali" })).toBeVisible();
  await expect(ahmad.locator("html")).toHaveAttribute("lang", "ms");

  await ahmad.context().close();
  await frontDesk.context().close();
});
