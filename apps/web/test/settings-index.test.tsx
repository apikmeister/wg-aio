// @vitest-environment jsdom
import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SettingsScreen } from "@/components/admin/settings/settings-screen";
import { renderInApp } from "./support/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/settings" }));

describe("the Settings page", () => {
  it("points to every area, grouped under short headings, with no form of its own", () => {
    renderInApp(<SettingsScreen />);

    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "All settings" });
    const groups = within(nav)
      .getAllByRole("region")
      .map((group) => [
        within(group).getByRole("heading", { level: 2 }).textContent,
        within(group)
          .getAllByRole("link")
          .map((a) => [a.querySelector("span span")?.textContent, a.getAttribute("href")]),
      ]);
    expect(groups).toEqual([
      [
        "Services and Bookings",
        [
          ["Prices per Size Class", "/settings/prices"],
          ["Durations per Size Class", "/settings/durations"],
          ["Booking Terms", "/settings/booking-terms"],
        ],
      ],
      [
        "Branches",
        [
          ["Branch hours", "/settings/branch-hours"],
          ["Closed dates", "/settings/closed-dates"],
          ["Bays", "/settings/bays"],
          ["Services each Branch offers", "/settings/branch-services"],
        ],
      ],
      [
        "WG Club",
        [
          ["WG Club numbers", "/settings/club-numbers"],
          ["Rewards catalogue", "/settings/rewards"],
          ["Care Reminder interval", "/settings/care-reminder"],
        ],
      ],
      ["Showroom", [["Showroom contact and estimate", "/settings/showroom-contact"]]],
    ]);
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("says which areas ask for the password", () => {
    renderInApp(<SettingsScreen />);
    const nav = screen.getByRole("navigation", { name: "All settings" });

    const asking = within(nav)
      .getAllByRole("link")
      .filter((a) => within(a).queryByText("Asks for your password"))
      .map((a) => a.querySelector("span span")?.textContent);
    expect(asking).toEqual(["Prices per Size Class", "Booking Terms", "WG Club numbers"]);
  });

  it("reads in 中文 too", () => {
    renderInApp(<SettingsScreen />, "zh-CN");
    const nav = screen.getByRole("navigation", { name: "全部设置" });
    expect(
      within(nav)
        .getByRole("link", { name: /各车型尺寸价格/ })
        .getAttribute("href"),
    ).toBe("/settings/prices");
    expect(
      within(nav)
        .getByRole("link", { name: /预约条款/ })
        .getAttribute("href"),
    ).toBe("/settings/booking-terms");
  });
});
