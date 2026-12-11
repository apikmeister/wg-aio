// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GarageScreen } from "@/components/club/garage";
import { MemberHome } from "@/components/club/home";
import { MemberPrefs } from "@/components/club/prefs";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { ME, NEXT_VISIT, VEHICLES, X5, homeBody, notificationsBody, tierBody } from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const home = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/club/home", { status: 200, body: homeBody(over) });

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  home();
});

describe("the Member home", () => {
  it("shows the Points card from the server: spendable, Tier and progress to the next Tier", async () => {
    renderInApp(<MemberHome />);
    const card = await screen.findByRole("region", { name: "Points" });
    expect(within(card).getByText("2,350")).toBeTruthy();
    expect(within(card).getByText("Gold")).toBeTruthy();
    const progress = within(card).getByRole("progressbar", { name: /Platinum/ });
    expect(progress.getAttribute("aria-valuenow")).toBe("4200");
    expect(progress.getAttribute("aria-valuemax")).toBe("5000");
    expect(within(card).getByText("4,200 of 5,000 Qualifying Points to Platinum")).toBeTruthy();
  });

  it("mentions Pending Points only when there are some", async () => {
    home({
      points: {
        ...homeBody().points,
        pending: 1121,
        soonestAvailable: { points: 1121, availableAt: "2026-12-19T12:30:00.000Z" },
      },
    });
    renderInApp(<MemberHome />);
    const card = await screen.findByRole("region", { name: "Points" });
    expect(within(card).getByText(/1,121 Points pending, available Sat, 19 Dec 2026/)).toBeTruthy();
  });

  it("has one main action on the Points card, with the balance opening Points and the Tier opening Tier", async () => {
    renderInApp(<MemberHome />);
    const card = await screen.findByRole("region", { name: "Points" });
    const links = within(card).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/tier", "/points", "/rewards"]);
    expect(within(card).getByRole("link", { name: /2,350/ }).getAttribute("href")).toBe("/points");
    expect(within(card).getByRole("link", { name: /Gold/ }).getAttribute("href")).toBe("/tier");
    expect(within(card).getByRole("link", { name: "Spend on Rewards" }).getAttribute("href")).toBe("/rewards");
    expect(within(card).queryByRole("link", { name: "Your Vouchers" })).toBeNull();
  });

  it("says when the soonest Points expire, leading to Rewards to spend them", async () => {
    home({
      points: { ...homeBody().points, soonestExpiry: { points: 400, expiresAt: "2026-12-20T15:59:59.000Z" } },
    });
    renderInApp(<MemberHome />);
    const card = await screen.findByRole("region", { name: "Points" });
    const expiry = within(card).getByRole("link", { name: "400 Points expire on Sun, 20 Dec 2026" });
    expect(expiry.getAttribute("href")).toBe("/rewards");
  });

  it("says nothing about expiry when no Points are due to expire", async () => {
    renderInApp(<MemberHome />);
    const card = await screen.findByRole("region", { name: "Points" });
    expect(within(card).queryByText(/expire/)).toBeNull();
  });

  it("shows a move up to a new Tier as soon as it happens, leading into the Tier page", async () => {
    backend.on("GET /api/club/tier", { status: 200, body: tierBody() });
    renderInApp(<MemberHome />);
    const moment = await screen.findByRole("region", { name: "You're Platinum" });
    expect(within(moment).getByText("Your Qualifying Points took you from Gold to Platinum.")).toBeTruthy();
    expect(within(moment).getByRole("link", { name: "See your new benefits" }).getAttribute("href")).toBe("/tier");
    expect(backend.callsTo("POST /api/club/tier/seen")).toHaveLength(0);
  });

  it("has no Tier moment once it's been seen", async () => {
    backend.on("GET /api/club/tier", { status: 200, body: tierBody({ moment: null }) });
    renderInApp(<MemberHome />);
    await screen.findByRole("region", { name: "Points" });
    await waitFor(() => expect(backend.callsTo("GET /api/club/tier")).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("region", { name: /^You're/ })).toBeNull();
  });

  it("says when there's no Booking yet and offers to book", async () => {
    renderInApp(<MemberHome />);
    const next = await screen.findByRole("region", { name: "Next visit" });
    expect(within(next).getByText("No Booking yet")).toBeTruthy();
    expect(within(next).getByRole("link", { name: "Book a visit" }).getAttribute("href")).toBe("/book");
  });

  it("shows the next visit with its check-in QR", async () => {
    home({ nextVisit: NEXT_VISIT });
    backend.on("GET /api/club/bookings/{id}/qr", {
      status: 200,
      body: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>',
      headers: { "content-type": "image/svg+xml; charset=utf-8" },
    });
    renderInApp(<MemberHome />);
    const next = await screen.findByRole("region", { name: "Next visit" });
    expect(within(next).getByText(/Sat, 12 Dec 2026, 10:00/)).toBeTruthy();
    expect(within(next).getByText(/Cheras/)).toBeTruthy();
    expect(within(next).getByText(/WXY 8812/)).toBeTruthy();
    const qr = await within(next).findByRole("img", { name: "Check-in QR for BK7Q2M" });
    expect(qr.getAttribute("src")).toMatch(/^data:image\/svg\+xml,/);
    expect(backend.callsTo("GET /api/club/bookings/{id}/qr")[0]?.path).toBe(`/api/club/bookings/${NEXT_VISIT.id}/qr`);
    expect(within(next).getByRole("link", { name: "View Booking" }).getAttribute("href")).toBe(
      `/bookings/${NEXT_VISIT.id}`,
    );
  });

  it("lists the Garage with Size Class, Warranty badges, a held plate, and a Book link per car", async () => {
    renderInApp(<MemberHome />);
    const garage = await screen.findByRole("region", { name: "Garage" });
    const cars = within(garage).getAllByRole("listitem");
    expect(cars).toHaveLength(3);
    expect(within(cars[0]!).getByText("Honda Civic FE")).toBeTruthy();
    expect(within(cars[0]!).getByText(/WXY 8812/)).toBeTruthy();
    expect(within(cars[0]!).getByText("Medium size")).toBeTruthy();
    expect(within(cars[0]!).getByRole("link", { name: "Book Honda Civic FE" }).getAttribute("href")).toBe(
      `/book?vehicle=${VEHICLES[0]!.id}`,
    );
    expect(within(cars[1]!).getByText(/SunTek PPF · until 10 Jan 2030/)).toBeTruthy();
    expect(within(cars[2]!).getByText("BKT 4410")).toBeTruthy();
    expect(within(cars[2]!).getByText("Held: confirm it at a Branch")).toBeTruthy();
    expect(within(cars[2]!).queryByRole("link", { name: /Book/ })).toBeNull();
  });

  it("says when the Garage is empty", async () => {
    home({ vehicles: [] });
    renderInApp(<MemberHome />);
    const garage = await screen.findByRole("region", { name: "Garage" });
    expect(within(garage).getByText("No car in your Garage yet")).toBeTruthy();
  });

  it("shows a skeleton while loading", async () => {
    let release = () => {};
    backend.on(
      "GET /api/club/home",
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 200, body: homeBody() });
        }),
    );
    renderInApp(<MemberHome />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/club/home")).toHaveLength(1));
    release();
    expect(await screen.findByRole("region", { name: "Points" })).toBeTruthy();
  });

  it("has a bell with the server's unread count that opens the Notifications page", async () => {
    backend.on("GET /api/club/notifications", { status: 200, body: notificationsBody({ unread: 7 }) });
    renderInApp(<MemberHome />);
    const bell = await screen.findByRole("link", { name: "Notifications, 7 unread" });
    expect(bell.getAttribute("href")).toBe("/notifications");
    expect(bell.textContent).toContain("7");
    expect(backend.callsTo("GET /api/club/notifications")[0]?.query.get("limit")).toBe("1");
  });

  it("reads out a large unread count the way the reader writes numbers", async () => {
    backend.on("GET /api/club/notifications", { status: 200, body: notificationsBody({ unread: 1234 }) });
    renderInApp(<MemberHome />);
    expect(await screen.findByRole("link", { name: "Notifications, 1,234 unread" })).toBeTruthy();
  });

  it("has a plain bell once everything is read, or if the count doesn't load", async () => {
    backend.on("GET /api/club/notifications", { status: 200, body: notificationsBody({ unread: 0 }) });
    renderInApp(<MemberHome />);
    await waitFor(() => expect(backend.callsTo("GET /api/club/notifications")).toHaveLength(1));
    const bell = await screen.findByRole("link", { name: "Notifications" });
    expect(bell.getAttribute("href")).toBe("/notifications");

    backend.on("GET /api/club/notifications", problemReply("internal", 500));
    renderInApp(<MemberHome />, "ms");
    expect(await screen.findByRole("link", { name: "Pemberitahuan" })).toBeTruthy();
  });

  it("leads to the Profile and the Referral page", async () => {
    renderInApp(<MemberHome />);
    expect((await screen.findByRole("link", { name: "Profile" })).getAttribute("href")).toBe("/profile");
    expect(screen.getByRole("link", { name: "Share your code" }).getAttribute("href")).toBe("/referral");
  });

  it("has a sign-out button", async () => {
    renderInApp(<MemberHome />);
    expect(await screen.findByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("shows the problem in the Member's language with its trace id and a retry", async () => {
    backend.on("GET /api/club/home", problemReply("internal", 500));
    renderInApp(<MemberHome />, "ms");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();
    home();
    fireEvent.click(screen.getByRole("button", { name: "Cuba lagi" }));
    expect(await screen.findByRole("region", { name: "Mata" })).toBeTruthy();
  });
});

describe("the Garage page", () => {
  it("lists the cars from the Garage endpoint", async () => {
    backend.on("GET /api/club/vehicles", { status: 200, body: { vehicles: VEHICLES } });
    renderInApp(<GarageScreen />);
    expect(screen.getByRole("heading", { level: 1, name: "Garage" })).toBeTruthy();
    const list = await screen.findByRole("list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(within(list).getByRole("link", { name: "Book BMW X5" }).getAttribute("href")).toBe(`/book?vehicle=${X5}`);
  });

  it("shows a failure with a retry", async () => {
    backend.on("GET /api/club/vehicles", problemReply("internal", 500));
    renderInApp(<GarageScreen />);
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("the language and theme switches", () => {
  const cookieWrites = () => {
    const spy = vi.spyOn(Document.prototype, "cookie", "set");
    return () => spy.mock.calls.map(([c]) => String(c).split(";")[0]);
  };

  afterEach(() => {
    vi.restoreAllMocks();
    document.documentElement.className = "";
  });

  it("saves the language to the Login, then sets the cookie and repaints in it", async () => {
    backend.on("PUT /api/club/profile/preferences", { status: 200, body: { ...ME, uiLanguage: "ms" } });
    const writes = cookieWrites();
    renderInApp(<MemberPrefs />);
    const group = screen.getByRole("radiogroup", { name: "Language" });
    expect(within(group).getByRole("radio", { name: "English" }).getAttribute("aria-checked")).toBe("true");

    fireEvent.click(within(group).getByRole("radio", { name: "Bahasa Melayu" }));

    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(backend.callsTo("PUT /api/club/profile/preferences").map((c) => c.body)).toEqual([{ uiLanguage: "ms" }]);
    expect(backend.callsTo("PUT /api/club/profile/preferences")[0]?.headers["x-requested-with"]).toBe("wg-web");
    expect(writes()).toContain("__Host-wg_lang=ms");
  });

  it("saves the theme to the Login, then paints it and sets the cookie", async () => {
    backend.on("PUT /api/club/profile/preferences", { status: 200, body: { ...ME, theme: "dark" } });
    const writes = cookieWrites();
    renderInApp(<MemberPrefs />);

    fireEvent.click(screen.getByRole("button", { name: "Switch to dark mode" }));

    await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(true));
    expect(backend.callsTo("PUT /api/club/profile/preferences").map((c) => c.body)).toEqual([{ theme: "dark" }]);
    expect(writes()).toContain("__Host-wg_theme=dark");
    expect(screen.getByRole("button", { name: "Switch to light mode" })).toBeTruthy();
  });

  it("leaves the cookies alone and says so when the save fails", async () => {
    backend.on("PUT /api/club/profile/preferences", problemReply("internal", 500));
    const writes = cookieWrites();
    renderInApp(<MemberPrefs />);

    fireEvent.click(screen.getByRole("radio", { name: "中文" }));

    expect(await screen.findByText("That setting didn't save. Try again.")).toBeTruthy();
    expect(writes()).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
  });
});
