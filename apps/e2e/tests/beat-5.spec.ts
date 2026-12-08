import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  bookTheCivic,
  checkIn,
  demoHub,
  fitsThePhone,
  origin,
  PHONE,
  resetDemo,
  signInAhmad,
  signInStaff,
  startWork,
} from "../support/pages.js";

// Jessica Yap in the seed
const CX5_OWNER_PHONE = "011-0000 4006";

// the 10:00 Axia under way with Wei Jie, as the morning would have left it
const startTheAxia = (page: Page) => startWork(page, "BPP 7350", "Wei Jie");

// the Demo Panel only moves forward, which is all the story needs
async function setClock(page: Page, time: string) {
  const panel = page.getByRole("region", { name: "Demo Panel" });
  if (!(await panel.isVisible())) await page.getByRole("button", { name: /^Demo Panel/ }).click();
  await panel.getByLabel("Set time (MYT)").fill(`2026-12-12T${time}`);
  await panel.getByRole("button", { name: "Set", exact: true }).click();
  await expect(panel.getByText(new RegExp(`^Now .*${time}$`))).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: /^Demo Panel/ }).click();
}

const bayRow = (page: Page, code: string) =>
  page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: new RegExp(`^${code},`) }) });

test("beat 5: the overrun moves the CX-5 to F1, the Vios is a no-show, and the HR-V is pulled from the queue", async ({
  browser,
}) => {
  test.setTimeout(240_000);

  const hub = await demoHub(browser);
  await resetDemo(hub);
  const ahmad = await demoHub(browser, PHONE);
  await signInAhmad(ahmad);
  await bookTheCivic(ahmad);
  await ahmad.context().close();

  const manager = await signInStaff(browser, "Siew Ling", "/board");
  await checkIn(manager, "WXY 8812");
  await startTheAxia(manager);

  // 10:30: the 10:00 Vios hasn't come, so it's a no-show and F1 is free
  await manager.goto(`${origin("ORIGIN_ADMIN")}/board`);
  await setClock(manager, "10:30");
  const f1 = bayRow(manager, "F1");
  await expect(f1.getByRole("button", { name: /^Booking: .*WTV 1818.*No-show/ })).toBeVisible({ timeout: 10_000 });

  // 10:40: the HR-V at the head of the queue goes to the next free Bay, which the server finds is F1
  await setClock(manager, "10:40");
  const queue = manager.getByRole("region", { name: "Walk-in Queue" });
  await expect(queue.getByRole("listitem").first()).toContainText("VHR 5061");
  await queue.getByRole("button", { name: /^Pull Honda HR-V .*VHR 5061 into a Bay$/ }).click();
  await manager
    .getByRole("dialog", { name: /VHR 5061/ })
    .getByRole("button", { name: "Next free Bay" })
    .click();
  const done = manager.getByRole("status", { name: "What just happened" });
  await expect(done).toContainText(/VHR 5061 is in F1, 10:40–12:10/);
  await expect(f1.getByRole("button", { name: /VHR 5061.*10:40–12:10/ })).toBeVisible();
  await expect(queue.getByText("VHR 5061")).toHaveCount(0);

  // the Axia needs another hour, which clashes with the CX-5 at 13:00; it moves to F1 in the same step
  await bayRow(manager, "G1")
    .getByRole("button", { name: /BPP 7350/ })
    .click();
  const sheet = manager.getByRole("dialog", { name: /BPP 7350/ });
  await sheet.getByRole("button", { name: "Add 30 minutes" }).click();
  await sheet.getByRole("button", { name: "Extend by 1 h" }).click();
  await expect(done).toContainText(/BPP 7350 now runs to 14:00\./);
  await expect(done).toContainText(/VCX 5520 moved to F1 at the same time\./);
  await expect(bayRow(manager, "G1").getByRole("button", { name: /BPP 7350.*10:00–14:00/ })).toBeVisible();
  await expect(f1.getByRole("button", { name: /VCX 5520.*13:00–16:30/ })).toBeVisible();
  await expect(bayRow(manager, "G1").getByRole("button", { name: /VCX 5520/ })).toHaveCount(0);

  // the CX-5's owner has the "Booking moved" message in the Dev Inbox
  await hub.goto(`${origin("ORIGIN_ROOT")}/demo/inbox`);
  const phone = hub.getByRole("searchbox", { name: "Customer phone" });
  await phone.fill(CX5_OWNER_PHONE);
  await phone.press("Enter");
  const messages = hub.getByRole("list", { name: "Dev Inbox" }).getByRole("listitem");
  await expect(messages.filter({ hasText: /has moved to Bay F1\. The time stays the same\./ })).toHaveCount(1);
  await expect(messages.filter({ hasNotText: "+601100004006" })).toHaveCount(0);

  // on a phone the timeline scrolls inside its own box; the queue and the Walk-in screen fit the width
  await manager.setViewportSize(PHONE.viewport);
  await expect(queue).toBeVisible();
  await fitsThePhone(manager);
  await manager.goto(`${origin("ORIGIN_ADMIN")}/walk-ins`);
  await expect(manager.getByRole("form", { name: "Register a Walk-in" })).toBeVisible();
  await expect(manager.getByRole("region", { name: "Walk-in Queue" })).toContainText("BMB 3307");
  await fitsThePhone(manager);

  await manager.context().close();
  await hub.context().close();
});
