// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ClubBackLink, ClubBottomNav, ClubHeader } from "@/components/club/nav";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { X5, notificationsBody } from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const at = { path: "/", search: "" };
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => at.path,
  useSearchParams: () => new URLSearchParams(at.search),
}));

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
  at.path = "/";
  at.search = "";
});

const header = () => screen.getByRole("banner");

describe("the WG Club header", () => {
  it("has the bell and the Profile link on every page, and no language or theme switch", () => {
    for (const path of ["/", "/book", "/garage", "/garage/new", "/quotes/new", "/rewards", "/profile", "/pay/x"]) {
      at.path = path;
      const { unmount } = renderInApp(<ClubHeader />);
      expect(
        within(header())
          .getByRole("link", { name: /^Notifications/ })
          .getAttribute("href"),
      ).toBe("/notifications");
      expect(within(header()).getByRole("link", { name: "Profile" }).getAttribute("href")).toBe("/profile");
      expect(within(header()).queryByRole("radiogroup")).toBeNull();
      expect(within(header()).queryByRole("button", { name: /dark mode|light mode/ })).toBeNull();
      unmount();
    }
  });

  it("marks the Profile link while on the Profile", () => {
    at.path = "/profile";
    renderInApp(<ClubHeader />);
    expect(screen.getByRole("link", { name: "Profile" }).getAttribute("aria-current")).toBe("page");
  });

  it("shows the server's unread count on the bell", async () => {
    backend.on("GET /api/club/notifications", { status: 200, body: notificationsBody({ unread: 7 }) });
    renderInApp(<ClubHeader />);
    const bell = await screen.findByRole("link", { name: "Notifications, 7 unread" });
    expect(bell.textContent).toContain("7");
    expect(backend.callsTo("GET /api/club/notifications")[0]?.query.get("limit")).toBe("1");
  });

  it("reads out a large unread count the way the reader writes numbers", async () => {
    backend.on("GET /api/club/notifications", { status: 200, body: notificationsBody({ unread: 1234 }) });
    renderInApp(<ClubHeader />);
    expect(await screen.findByRole("link", { name: "Notifications, 1,234 unread" })).toBeTruthy();
  });

  it("has a plain bell once everything is read, or if the count doesn't load", async () => {
    backend.on("GET /api/club/notifications", { status: 200, body: notificationsBody({ unread: 0 }) });
    const { unmount } = renderInApp(<ClubHeader />);
    await waitFor(() => expect(backend.callsTo("GET /api/club/notifications")).toHaveLength(1));
    expect(await screen.findByRole("link", { name: "Notifications" })).toBeTruthy();
    unmount();

    backend.on("GET /api/club/notifications", problemReply("internal", 500));
    renderInApp(<ClubHeader />, "ms");
    expect(await screen.findByRole("link", { name: "Pemberitahuan" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Profil" })).toBeTruthy();
  });
});

describe("the Back link", () => {
  const back = (path: string, search = "", locale: "en" | "ms" | "zh-CN" = "en") => {
    cleanup();
    at.path = path;
    at.search = search;
    renderInApp(<ClubBackLink />, locale);
    return screen.getByRole("link", { name: /←/ });
  };

  it("is a tap target at least 44 px tall", () => {
    expect(back("/points").className).toMatch(/\bmin-h-11\b/);
  });

  it("goes up to the Quotations from asking for one", () => {
    const link = back("/quotes/new");
    expect(link.textContent).toBe("← Back to Quotations");
    expect(link.getAttribute("href")).toBe("/quotes");
  });

  it("goes up to the Garage from adding a Vehicle", () => {
    const link = back("/garage/new");
    expect(link.textContent).toBe("← Back to Garage");
    expect(link.getAttribute("href")).toBe("/garage");
  });

  it("goes back to the Vehicle a Booking was started from", () => {
    const link = back("/book", `vehicle=${X5}`);
    expect(link.textContent).toBe("← Back to your car");
    expect(link.getAttribute("href")).toBe(`/garage/${X5}`);
  });

  it("goes back to Home or the Garage when Book was pressed there", () => {
    expect(back("/book", `vehicle=${X5}&from=home`).getAttribute("href")).toBe("/");
    expect(back("/book", `vehicle=${X5}&from=garage`).getAttribute("href")).toBe("/garage");
  });

  it("goes Home from a Booking started anywhere else, or for a Vehicle it can't read", () => {
    expect(back("/book").getAttribute("href")).toBe("/");
    expect(back("/book", "size=M&branch=chr").getAttribute("href")).toBe("/");
    expect(back("/book", "vehicle=not-a-car").getAttribute("href")).toBe("/");
  });

  it("goes up to the Garage from a Job, which belongs to a car", () => {
    const link = back("/jobs/0193a000-0000-7000-8000-000000000001");
    expect(link.textContent).toBe("← Back to Garage");
    expect(link.getAttribute("href")).toBe("/garage");
  });

  it("goes up to Rewards from Points, Tier, Vouchers and Referrals", () => {
    for (const path of ["/points", "/tier", "/vouchers", "/referral"]) {
      const link = back(path);
      expect(link.textContent).toBe("← Back to Rewards");
      expect(link.getAttribute("href")).toBe("/rewards");
    }
  });

  it("speaks the reader's language", () => {
    expect(back("/quotes/new", "", "ms").textContent).toBe("← Kembali ke Sebut Harga");
    expect(back("/book", `vehicle=${X5}`, "zh-CN").textContent).toBe("← 返回您的车辆");
  });
});

describe("the tab bar", () => {
  const current = (path: string) => {
    cleanup();
    at.path = path;
    renderInApp(<ClubBottomNav />);
    const tabs = within(screen.getByRole("navigation", { name: "WG Club" })).getAllByRole("link");
    return tabs.filter((tab) => tab.getAttribute("aria-current") === "page").map((tab) => tab.textContent);
  };

  it("has the five tabs, each with its name", () => {
    renderInApp(<ClubBottomNav />);
    const tabs = within(screen.getByRole("navigation", { name: "WG Club" })).getAllByRole("link");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Home", "Book", "Garage", "Rewards", "Quotations"]);
    expect(tabs.every((tab) => tab.querySelector("svg"))).toBe(true);
  });

  it("marks Rewards on every page about Points, and Garage on a Job", () => {
    for (const path of ["/rewards", "/points", "/tier", "/vouchers", "/referral"])
      expect(current(path)).toEqual(["Rewards"]);
    expect(current("/jobs/0193a000-0000-7000-8000-000000000001")).toEqual(["Garage"]);
    expect(current("/")).toEqual(["Home"]);
  });
});
