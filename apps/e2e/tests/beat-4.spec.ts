import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { fitsThePhone, origin, PHONE, photoFiles, readFromPage, signInStaff } from "../support/pages.js";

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
  // on the demo phone, from his persona card
  const amir = await signInStaff(browser, "Amir", "/my-jobs", PHONE);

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
    const jobId = new URL(page.url()).pathname.split("/").pop()!;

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

    const [photo] = await photoFiles(amir, ["polish-progress.png"]);
    await amir.getByLabel("Photo", { exact: true }).setInputFiles(photo!);
    await photosLoaded(amir.getByRole("region", { name: "Progress photos" }), 1);
    await fitsThePhone(amir);

    await amir.getByRole("button", { name: "Send to QC" }).click();
    await expect(amir.getByRole("heading", { level: 1, name: "QC" })).toBeVisible({ timeout: 15_000 });
    await expect(amir.getByRole("heading", { name: "Waiting for QC" })).toBeVisible();
    await expect(amir.getByRole("button", { name: "Send to QC" })).toHaveCount(0);
    await fitsThePhone(amir);

    // the counter's own read of the Job agrees
    const desk = await signInStaff(browser, "Nadia", "/board");
    try {
      const stored = await readFromPage<{ job: { step: string } }>(
        desk,
        `${origin("ORIGIN_ADMIN")}/api/admin/jobs/${jobId}/check-in`,
      );
      expect(stored.status).toBe(200);
      expect(stored.body.job.step).toBe("qc");
    } finally {
      await desk.context().close();
    }

    await amir.getByRole("link", { name: /All my Jobs/ }).click();
    await expect(amir.getByRole("link", { name: /Honda Civic FE/ })).toContainText("QC");
  } finally {
    await amir.context().close();
  }
});
