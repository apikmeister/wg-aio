import { expect, test } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import { ACCESS_CODE } from "../support/demo.js";

const origin = (name: "ORIGIN_ROOT" | "ORIGIN_CLUB" | "ORIGIN_ADMIN") => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} wasn't set by global setup`);
  return value;
};

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

// Amir signs in from his persona card on the Demo Hub, on the demo phone
async function signInAmir(browser: Browser) {
  const context = await browser.newContext(PHONE);
  const page = await context.newPage();
  await page.goto(`${origin("ORIGIN_ROOT")}/enter/${ACCESS_CODE}`);
  await expect(page).toHaveURL(`${origin("ORIGIN_ROOT")}/demo`);
  await page.getByRole("button", { name: "Use Amir" }).click();
  await expect(page).toHaveURL(new RegExp(`^${origin("ORIGIN_ADMIN")}/sign-in`));
  await expect(page.getByLabel("Password")).not.toHaveValue("");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(`${origin("ORIGIN_ADMIN")}/my-jobs`);
  return page;
}

// a small generated picture standing in for the photo he takes
async function photoFile(page: Page) {
  const url = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 96;
    canvas.height = 64;
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#1f6f8b";
    g.fillRect(0, 0, 96, 64);
    g.fillStyle = "#f2c200";
    g.fillRect(20, 24, 56, 16);
    return canvas.toDataURL("image/png");
  });
  return { name: "polish-progress.png", mimeType: "image/png", buffer: Buffer.from(url.split(",")[1]!, "base64") };
}

async function fitsThePhone(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

async function photosLoaded(region: ReturnType<Page["getByRole"]>, count: number) {
  const photos = region.getByRole("img");
  await expect(photos).toHaveCount(count);
  for (const photo of await photos.all()) {
    await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  }
}

// follows on from beat 3, which leaves Ahmad's Civic In Progress with Amir
test("beat 4: Amir moves the Civic on from his phone, with a real photo", async ({ browser }) => {
  test.setTimeout(120_000);
  const amir = await signInAmir(browser);

  try {
    await expect(amir.getByRole("heading", { level: 1, name: "My Jobs" })).toBeVisible();
    const civic = amir.getByRole("link", { name: /Honda Civic FE/ });
    await expect(civic).toContainText("WXY 8812");
    await expect(civic).toContainText("Ahmad");
    await expect(civic).toContainText("In Progress");
    await fitsThePhone(amir);

    // a full page load, so the photo step gets the camera
    const opened = amir.waitForResponse((r) => /\/my-jobs\/[0-9a-f-]{36}$/.test(r.url()));
    await civic.click();
    const page = await opened;
    expect(page.request().resourceType()).toBe("document");
    expect(page.headers()["permissions-policy"]).toBe("camera=(self)");

    await expect(amir.getByRole("heading", { level: 1, name: "In Progress" })).toBeVisible();
    await expect(amir.getByRole("list", { name: "Steps" }).locator("[aria-current=step]")).toHaveText("In Progress");
    await expect(amir.getByText("Step 3 of 6")).toBeVisible();
    await expect(amir.getByText("WXY 8812")).toBeVisible();
    await expect(amir.getByText("Scratch on the rear bumper, left side")).toBeVisible();
    const work = amir.getByRole("region", { name: "Agreed Work" });
    for (const line of ["Fine Polish", "Ceramic Coating", "Bumper scratch touch-up"]) {
      await expect(work.getByText(line)).toBeVisible();
    }
    await photosLoaded(amir.getByRole("region", { name: "Before photos" }), 3);

    // never the Customer's phone, Points or history
    const text = await amir.locator("main").innerText();
    expect(text).not.toMatch(/\+?60\s?1\d|011-?0000/);
    expect(text).not.toMatch(/points|history|timeline/i);

    await amir.getByLabel("Photo", { exact: true }).setInputFiles(await photoFile(amir));
    await photosLoaded(amir.getByRole("region", { name: "Progress photos" }), 1);
    await fitsThePhone(amir);

    await amir.getByRole("button", { name: "Done, next step" }).click();
    await expect(amir.getByRole("heading", { level: 1, name: "QC" })).toBeVisible();
    await expect(amir.getByRole("heading", { name: "Waiting for QC" })).toBeVisible();
    await expect(amir.getByRole("button", { name: "Done, next step" })).toHaveCount(0);
    await fitsThePhone(amir);

    await amir.getByRole("link", { name: /All my Jobs/ }).click();
    await expect(amir.getByRole("link", { name: /Honda Civic FE/ })).toContainText("QC");
  } finally {
    await amir.context().close();
  }
});
