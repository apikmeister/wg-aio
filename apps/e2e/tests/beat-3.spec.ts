import { writeFile } from "node:fs/promises";
import { chromium, expect, test } from "@playwright/test";
import type { Browser, BrowserContextOptions, Locator, Page } from "@playwright/test";
import { ACCESS_CODE } from "../support/demo.js";

const origin = (name: "ORIGIN_ROOT" | "ORIGIN_CLUB" | "ORIGIN_ADMIN") => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} wasn't set by global setup`);
  return value;
};

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const AHMAD_PHONE = "+601100001001";

// the same calls the browser makes: from the page's own site, marked as ours
const fromSite = (site: string) => ({ origin: site, "x-requested-with": "wg-web" });

// each browser gets its own access cookie through the Live Link
async function demoHub(browser: Browser, options: BrowserContextOptions = {}) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await page.goto(`${origin("ORIGIN_ROOT")}/enter/${ACCESS_CODE}`);
  await expect(page).toHaveURL(`${origin("ORIGIN_ROOT")}/demo`);
  return page;
}

// the earlier beats leave their own Bookings behind, so this one starts from the seed
async function resetDemo(page: Page) {
  for (let attempt = 1; ; attempt++) {
    const res = await page.request.post(`${origin("ORIGIN_ROOT")}/api/demo/reset`, {
      headers: fromSite(origin("ORIGIN_ROOT")),
      data: { confirm: "RESET" },
    });
    if (res.status() !== 429 || attempt >= 3) {
      expect(res.status()).toBe(200);
      return;
    }
    const { retryAfterSeconds = 30 } = (await res.json()) as { retryAfterSeconds?: number };
    await page.waitForTimeout(retryAfterSeconds * 1000 + 500);
  }
}

async function signInAhmad(page: Page) {
  await page.getByRole("button", { name: "Use Ahmad Rizal" }).click();
  await expect(page).toHaveURL(new RegExp(`^${origin("ORIGIN_CLUB")}/sign-in`));
  const code = page.getByLabel("6-digit code");
  const tooSoon = page.getByText(/^Wait \d+s before asking for another code\.$/);
  await page.getByRole("button", { name: "Use Ahmad Rizal" }).click();
  // beat 2 asked for his code a moment ago, so the next one may have to wait
  await expect(code.or(tooSoon)).toBeVisible();
  if (await tooSoon.isVisible()) {
    const seconds = Number(/\d+/.exec(await tooSoon.innerText())?.[0] ?? 60);
    await page.waitForTimeout(seconds * 1000 + 1000);
    await page.getByRole("button", { name: "Use Ahmad Rizal" }).click();
  }
  await expect(code).toHaveValue(/^\d{6}$/);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(`${origin("ORIGIN_CLUB")}/`);
}

async function signInFrontDesk(browser: Browser) {
  const page = await demoHub(browser, { permissions: ["camera"] });
  await page.getByRole("button", { name: "Use Nadia" }).click();
  await expect(page).toHaveURL(new RegExp(`^${origin("ORIGIN_ADMIN")}/sign-in`));
  await expect(page.getByLabel("Password")).not.toHaveValue("");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(`${origin("ORIGIN_ADMIN")}/board`);
  return page;
}

// beat 2's path: Fine Polish and Ceramic Coating at 10:00, the Deposit paid on the mock page
async function bookTheCivic(ahmad: Page) {
  await ahmad.goto(`${origin("ORIGIN_CLUB")}/book?size=M&branch=chr&services=fine_polish,ceramic_coating`);
  await expect(ahmad.getByRole("region", { name: "Total" })).toContainText(/RM\s997\.50/);
  await ahmad.getByRole("radiogroup", { name: "Start time" }).getByRole("radio", { name: "10:00" }).click();
  await ahmad.getByText("I accept the Booking Terms (version 2)").click();
  await ahmad.getByRole("button", { name: /^Pay RM\s100\.00 Deposit$/ }).click();
  await expect(ahmad).toHaveURL(new RegExp(`^${origin("ORIGIN_CLUB")}/pay/[0-9a-f-]{36}$`));
  await ahmad.getByRole("button", { name: "Simulate success" }).click();
  await expect(ahmad).toHaveURL(`${origin("ORIGIN_CLUB")}/`, { timeout: 10_000 });
}

const FRAME = { width: 640, height: 480, qr: 360 };

// Chromium plays a .y4m file as its fake webcam; this one holds the QR from Ahmad's Home, still
async function webcamShowing(qr: Locator, path: string) {
  const src = await qr.getAttribute("src");
  if (!src) throw new Error("the check-in QR has no image");
  const luma = await qr.page().evaluate(
    async ({ src, width, height, size }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const g = canvas.getContext("2d")!;
      g.fillStyle = "#fff";
      g.fillRect(0, 0, width, height);
      g.imageSmoothingEnabled = false;
      g.drawImage(img, (width - size) / 2, (height - size) / 2, size, size);
      const { data } = g.getImageData(0, 0, width, height);
      const y: number[] = [];
      for (let i = 0; i < width * height; i++) {
        y.push(Math.round(0.299 * data[4 * i]! + 0.587 * data[4 * i + 1]! + 0.114 * data[4 * i + 2]!));
      }
      return y;
    },
    { src, width: FRAME.width, height: FRAME.height, size: FRAME.qr },
  );
  const header = Buffer.from(`YUV4MPEG2 W${FRAME.width} H${FRAME.height} F30:1 Ip A1:1 C420jpeg\n`);
  // grey chroma: the picture is black and white
  const chroma = Buffer.alloc((FRAME.width / 2) * (FRAME.height / 2) * 2, 128);
  const frame = Buffer.concat([Buffer.from("FRAME\n"), Buffer.from(luma), chroma]);
  await writeFile(path, Buffer.concat([header, ...Array<Buffer>(10).fill(frame)]));
}

// three small generated pictures, standing in for the walk-round photos
async function photoFiles(page: Page) {
  const urls = await page.evaluate(() =>
    ["#c0392b", "#2c3e50", "#7f8c8d"].map((colour, i) => {
      const canvas = document.createElement("canvas");
      canvas.width = 96;
      canvas.height = 64;
      const g = canvas.getContext("2d")!;
      g.fillStyle = colour;
      g.fillRect(0, 0, 96, 64);
      g.fillStyle = "#fff";
      g.fillRect(12 + i * 20, 20, 30, 8);
      return canvas.toDataURL("image/png");
    }),
  );
  return urls.map((url, i) => ({
    name: `walk-round-${i + 1}.png`,
    mimeType: "image/png",
    buffer: Buffer.from(url.split(",")[1]!, "base64"),
  }));
}

async function fitsThePhone(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

const rm = (text: string) => Number(/RM\s?([\d,]+\.\d\d)/.exec(text)?.[1]?.replace(/,/g, ""));

test("beat 3: Ahmad's QR is scanned, he agrees the extra work on his phone, and follows the Job", async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);

  const ahmad = await demoHub(browser, PHONE);
  await resetDemo(ahmad);
  await signInAhmad(ahmad);
  await bookTheCivic(ahmad);
  const qr = ahmad.getByRole("region", { name: "Next visit" }).getByRole("img", { name: /Check-in QR/ });
  await expect(qr).toBeVisible();

  const video = testInfo.outputPath("ahmad-qr.y4m");
  await webcamShowing(qr, video);
  const camera = await chromium.launch({
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-video-capture=${video}`,
    ],
  });

  try {
    // Nadia opens Check-in from the sidebar and holds the phone up to the webcam
    const frontDesk = await signInFrontDesk(camera);
    await frontDesk.getByRole("link", { name: "Check-in" }).first().click();
    await expect(frontDesk.getByRole("heading", { level: 1, name: "Check-in" })).toBeVisible();
    const found = frontDesk.getByRole("region", { name: "Booking found" });
    await expect(found).toContainText("Ahmad Rizal");
    await expect(found).toContainText("WXY 8812");

    await frontDesk.getByRole("textbox", { name: "Mileage (km)" }).fill("48210");
    await frontDesk.getByRole("textbox", { name: "Damage notes" }).fill("Scratch on the rear bumper, left side");
    await frontDesk.getByRole("button", { name: "Check in", exact: true }).click();
    await expect(frontDesk).toHaveURL(/\/check-in\?job=[0-9a-f-]{36}$/);
    const jobId = new URL(frontDesk.url()).searchParams.get("job")!;

    // three photos go straight to the bucket and come back as links
    await frontDesk.getByLabel("Add before photos").setInputFiles(await photoFiles(frontDesk));
    const photos = frontDesk.getByRole("region", { name: "Before photos" }).getByRole("img");
    await expect(photos).toHaveCount(3);
    for (const photo of await photos.all()) {
      await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    }

    // the scratch becomes a priced line; the totals are the server's
    const work = frontDesk.getByRole("region", { name: "Agreed Work" });
    await work.getByRole("textbox", { name: "Other work" }).fill("Bumper scratch touch-up");
    await work.getByRole("textbox", { name: "Price (RM)" }).fill("80");
    await work.getByRole("textbox", { name: "Minutes" }).fill("30");
    await work.getByRole("button", { name: "Add line" }).click();
    const saved = frontDesk.waitForResponse(
      (r) => r.url().endsWith(`/api/admin/jobs/${jobId}/agreed-work`) && r.request().method() === "PUT",
    );
    await work.getByRole("button", { name: "Save changes" }).click();
    expect((await saved).status()).toBe(200);
    await expect(work.getByRole("button", { name: "Save changes" })).toBeDisabled();
    const booked = rm(await work.getByText("Booked total").locator("..").innerText());
    const total = rm(await work.getByText("Agreed Work total").locator("..").innerText());
    expect(total - booked).toBeCloseTo(80, 2);

    await frontDesk.getByRole("button", { name: "Send to Customer" }).click();
    await expect(frontDesk.getByText("Waiting for Ahmad Rizal to approve on their phone.")).toBeVisible();

    // the WhatsApp in the Dev Inbox carries the link he taps
    const inbox = await ahmad.request.get(
      `${origin("ORIGIN_CLUB")}/api/demo/dev-inbox?phone=${encodeURIComponent(AHMAD_PHONE)}`,
    );
    expect(inbox.status()).toBe(200);
    const { messages } = (await inbox.json()) as { messages: { channel: string; body: string }[] };
    const link = messages
      .map((m) => /https?:\/\/\S+\/jobs\/[0-9a-f-]{36}\/agreed-work/.exec(m.body)?.[0])
      .find(Boolean);
    expect(link).toBe(`${origin("ORIGIN_CLUB")}/jobs/${jobId}/agreed-work`);

    await ahmad.goto(link!);
    await expect(ahmad.getByRole("heading", { level: 1, name: "Your Agreed Work changed" })).toBeVisible();
    await expect(ahmad.getByText("Scratch on the rear bumper, left side")).toBeVisible();
    await expect(ahmad.getByText("Bumper scratch touch-up")).toBeVisible();
    await expect(ahmad.getByText(/RM\s80\.00/).first()).toBeVisible();
    await fitsThePhone(ahmad);
    await ahmad.getByRole("button", { name: "Agree" }).click();
    await expect(ahmad.getByRole("heading", { name: "Thanks, it's agreed" })).toBeVisible();
    await fitsThePhone(ahmad);

    // the counter sees the answer on its next poll, and the Job goes to Amir
    await expect(frontDesk.getByText("Ahmad Rizal agreed in the app.")).toBeVisible({ timeout: 5_000 });
    const detailers = frontDesk.getByRole("radiogroup", { name: "Detailer" });
    await detailers.getByText("Amir", { exact: true }).click({ timeout: 10_000 });
    await expect(detailers.getByRole("radio", { name: "Amir" })).toBeChecked();
    await frontDesk.getByRole("button", { name: "Assign" }).click();
    await expect(frontDesk.getByText(/^In progress with Amir/)).toBeVisible();

    await ahmad.getByRole("link", { name: "Follow your Job" }).click();
    await expect(ahmad).toHaveURL(`${origin("ORIGIN_CLUB")}/jobs/${jobId}`);
    await expect(ahmad.getByRole("heading", { level: 1, name: "Honda Civic FE" })).toBeVisible();
    const now = ahmad.getByRole("list", { name: "Steps" }).locator("[aria-current=step]");
    await expect(now).toContainText("In progress");
    await expect(ahmad.getByText(/^Amir.* is working on it\.$/)).toBeVisible();
    await expect(ahmad.getByRole("region", { name: "Before photos" }).getByRole("img")).toHaveCount(3);
    await fitsThePhone(ahmad);

    await frontDesk.context().close();
  } finally {
    await camera.close();
    await ahmad.context().close();
  }
});
