// @vitest-environment jsdom
import { screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsScreen } from "@/components/admin/settings/settings-screen";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/settings" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

beforeEach(() => {
  backend.reset();
  backend.on("GET /api/admin/settings/booking-terms", { status: 200, body: { versions: [] } });
});

describe("the Settings page", () => {
  it("lists every Thin area beside Booking Terms and the WG Club numbers", async () => {
    renderInApp(<SettingsScreen />);

    const more = screen.getByRole("navigation", { name: "More settings" });
    const links = within(more)
      .getAllByRole("link")
      .map((a) => [a.querySelector("span")?.textContent, a.getAttribute("href")]);
    expect(links).toEqual([
      ["Prices per Size Class", "/settings/prices"],
      ["Durations per Size Class", "/settings/durations"],
      ["Branch hours", "/settings/branch-hours"],
      ["Closed dates", "/settings/closed-dates"],
      ["Bays", "/settings/bays"],
      ["Services each Branch offers", "/settings/branch-services"],
      ["Care Reminder interval", "/settings/care-reminder"],
      ["Rewards catalogue", "/settings/rewards"],
      ["Showroom contact", "/settings/showroom-contact"],
    ]);
    expect(screen.getByRole("region", { name: "Booking Terms" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "WG Club numbers" })).toBeTruthy();
  });

  it("reads in 中文 too", () => {
    renderInApp(<SettingsScreen />, "zh-CN");
    const more = screen.getByRole("navigation", { name: "更多设置" });
    expect(
      within(more)
        .getByRole("link", { name: /各车型尺寸价格/ })
        .getAttribute("href"),
    ).toBe("/settings/prices");
  });
});
