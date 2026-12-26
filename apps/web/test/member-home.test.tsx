// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GarageScreen } from "@/components/club/garage";
import { MemberHome } from "@/components/club/home";
import { NotificationsScreen } from "@/components/club/notifications";
import { sendBrowserCallsTo } from "./support/browser-setup";
import {
  NEXT_VISIT,
  NOTE,
  VEHICLES,
  X5,
  homeBody,
  homeJob,
  notificationsBody,
  overdueCare,
  tierBody,
} from "./support/club";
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
  it("greets the Member by name", async () => {
    renderInApp(<MemberHome />);
    expect(await screen.findByRole("heading", { level: 1, name: "Welcome back, Ahmad Faizal" })).toBeTruthy();
  });

  it("puts the next visit before the Points", async () => {
    renderInApp(<MemberHome />);
    const next = await screen.findByRole("region", { name: "Next visit" });
    const points = screen.getByRole("region", { name: "Points" });
    expect(next.compareDocumentPosition(points) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows the Points as one row from the server: spendable, and the Tier with its discount", async () => {
    backend.on("GET /api/club/tier", { status: 200, body: tierBody({ moment: null }) });
    renderInApp(<MemberHome />);
    const card = await screen.findByRole("region", { name: "Points" });
    expect(within(card).getByText("2,350")).toBeTruthy();
    expect(within(card).getByText("Points ready to spend")).toBeTruthy();
    expect(within(card).getByText("Gold")).toBeTruthy();
    expect(await within(card).findByText("5% off detailing")).toBeTruthy();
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

  it("explains Points on hold under the balance, as the server counts them", async () => {
    home({
      points: { ...homeBody().points, spendable: 0, held: [{ points: 1050, reason: "refund_request", until: null }] },
    });
    renderInApp(<MemberHome />);
    const card = await screen.findByRole("region", { name: "Points" });
    expect(within(card).getByText("1,050 Points on hold while a refund is reviewed")).toBeTruthy();
  });

  it("says nothing about holds when nothing is held", async () => {
    renderInApp(<MemberHome />);
    const card = await screen.findByRole("region", { name: "Points" });
    expect(within(card).queryByText(/on hold/)).toBeNull();
  });

  it("opens Rewards from the whole Points row, with no button of its own", async () => {
    renderInApp(<MemberHome />);
    const card = await screen.findByRole("region", { name: "Points" });
    const links = within(card).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/rewards"]);
    expect(links[0]!.textContent).toMatch(/2,350/);
    expect(card.querySelector(".button--primary")).toBeNull();
  });

  it("says when the soonest Points expire", async () => {
    home({
      points: { ...homeBody().points, soonestExpiry: { points: 400, expiresAt: "2026-12-20T15:59:59.000Z" } },
    });
    renderInApp(<MemberHome />);
    const card = await screen.findByRole("region", { name: "Points" });
    expect(within(card).getByText("400 Points expire on Sun, 20 Dec 2026")).toBeTruthy();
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

  it("celebrates a first claim with its Points, leading to Rewards", async () => {
    home({ claim: { points: 350, notificationId: NOTE.points } });
    renderInApp(<MemberHome />);
    expect(await screen.findByRole("heading", { level: 1, name: "Welcome to WG Club, Ahmad Faizal" })).toBeTruthy();
    const claim = screen.getByRole("region", { name: "Your 350 Points are here" });
    expect(
      within(claim).getByText("They're from your visits before you joined. See what they can get you."),
    ).toBeTruthy();
    expect(within(claim).getByRole("link", { name: "See Rewards" }).getAttribute("href")).toBe("/rewards");
    expect(backend.callsTo("POST /api/club/notifications/{id}/read")).toHaveLength(0);
  });

  it("marks the claim read on the way to Rewards, and it's gone once the server says so", async () => {
    home({ claim: { points: 350, notificationId: NOTE.points } });
    backend.on("POST /api/club/notifications/{id}/read", () => {
      home();
      return { status: 204 };
    });
    renderInApp(<MemberHome />);
    const claim = await screen.findByRole("region", { name: "Your 350 Points are here" });
    fireEvent.click(within(claim).getByRole("link", { name: "See Rewards" }));

    await waitFor(() => expect(backend.callsTo("POST /api/club/notifications/{id}/read")).toHaveLength(1));
    expect(backend.callsTo("POST /api/club/notifications/{id}/read")[0]?.path).toBe(
      `/api/club/notifications/${NOTE.points}/read`,
    );
    await waitFor(() => expect(screen.queryByRole("region", { name: /Points are here/ })).toBeNull());
    expect(screen.getByRole("heading", { level: 1, name: "Welcome back, Ahmad Faizal" })).toBeTruthy();
  });

  it("puts the claim away when its notification is read from the Notifications page", async () => {
    home({ claim: { points: 350, notificationId: NOTE.points } });
    backend.on("GET /api/club/notifications", { status: 200, body: notificationsBody() });
    backend.on("POST /api/club/notifications/{id}/read", () => {
      home();
      return { status: 204 };
    });
    renderInApp(
      <>
        <MemberHome />
        <NotificationsScreen />
      </>,
    );
    await screen.findByRole("region", { name: "Your 350 Points are here" });
    const rows = within(await screen.findByRole("list", { name: "Notifications" })).getAllByRole("listitem");
    fireEvent.click(within(rows[1]!).getByRole("button", { name: "Mark as read" }));

    await waitFor(() => expect(screen.queryByRole("region", { name: /Points are here/ })).toBeNull());
    expect(backend.callsTo("POST /api/club/notifications/{id}/read")[0]?.path).toBe(
      `/api/club/notifications/${NOTE.points}/read`,
    );
  });

  it("has no claim card without a claim", async () => {
    renderInApp(<MemberHome />);
    await screen.findByRole("region", { name: "Points" });
    expect(screen.queryByRole("region", { name: /Points are here/ })).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Welcome back, Ahmad Faizal" })).toBeTruthy();
  });

  it("says when there's no Booking yet and offers to book", async () => {
    renderInApp(<MemberHome />);
    const next = await screen.findByRole("region", { name: "Next visit" });
    expect(within(next).getByText("Nothing booked")).toBeTruthy();
    expect(within(next).getByRole("link", { name: "Book a visit" }).getAttribute("href")).toBe("/book");
  });

  it("offers the last visit again when nothing's booked", async () => {
    const last = { branch: NEXT_VISIT.branch, vehicle: NEXT_VISIT.vehicle, services: [{ en: "Fine Polish" }] };
    home({ lastVisit: { ...last, serviceCodes: ["fine_polish"], quotedCode: null } });
    renderInApp(<MemberHome />);
    const next = await screen.findByRole("region", { name: "Next visit" });
    expect(within(next).getByText("Last time: Fine Polish for your Honda Civic FE.")).toBeTruthy();
    expect(within(next).getByRole("link", { name: "Book the same again" }).getAttribute("href")).toBe(
      `/book?vehicle=${NEXT_VISIT.vehicle.id}&branch=${NEXT_VISIT.branch.id}&services=fine_polish`,
    );
  });

  it("shows the next visit with its check-in QR", async () => {
    home({ visits: [NEXT_VISIT] });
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

  it("lists the visits after the next one, each opening its Booking", async () => {
    const later = { ...NEXT_VISIT, id: X5, code: "BKLATER1", start: "2026-12-20T02:00:00.000Z" };
    home({ visits: [NEXT_VISIT, later] });
    renderInApp(<MemberHome />);
    const list = await screen.findByRole("region", { name: "Later visits" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(
      within(list)
        .getByRole("link", { name: /Sun, 20 Dec 2026, 10:00/ })
        .getAttribute("href"),
    ).toBe(`/bookings/${X5}`);
  });

  describe("while a car is at a Branch", () => {
    const card = async (over: Record<string, unknown> = {}) => {
      home({ jobs: [homeJob(over)] });
      renderInApp(<MemberHome />);
      return within(await screen.findByRole("region", { name: "With us now" }));
    };
    const JOB_PAGE = `/jobs/${homeJob().id}`;

    it("puts the Job first, with its step and ready time, and doesn't say nothing is booked", async () => {
      const job = await card();
      expect(job.getByText("In progress")).toBeTruthy();
      expect(job.getByText("Ready around 20:30")).toBeTruthy();
      expect(job.getByRole("link", { name: "Follow your Job" }).getAttribute("href")).toBe(JOB_PAGE);
      expect(screen.queryByText("Nothing booked")).toBeNull();
      expect(screen.getAllByRole("heading", { level: 2 })[0]!.textContent).toBe("With us now");
    });

    it("gives the day when the car is ready on another one", async () => {
      const job = await card({ readyAround: "2026-12-15T10:00:00.000Z" });
      expect(job.getByText("Ready around Tue, 15 Dec 2026, 18:00")).toBeTruthy();
    });

    it("asks for the approval the work is waiting on", async () => {
      const job = await card({ step: "checked_in", awaitingCustomer: true });
      expect(job.getByText("Your approval is needed")).toBeTruthy();
      expect(job.getByRole("link", { name: "Review the change" }).getAttribute("href")).toBe(`${JOB_PAGE}/agreed-work`);
    });

    it("leads to the bill once the car is ready, until it's paid", async () => {
      const job = await card({ step: "ready", amountDueSen: 94_900 });
      expect(job.getByText("Ready to collect")).toBeTruthy();
      expect(job.getByText("RM 949.00 left to pay")).toBeTruthy();
      expect(job.getByRole("link", { name: "See the bill and pay" }).getAttribute("href")).toBe(JOB_PAGE);
    });

    it("says it's all paid when nothing is left", async () => {
      const job = await card({ step: "ready", amountDueSen: 0 });
      expect(job.getByText("All paid. Show your Job at the counter to collect it.")).toBeTruthy();
      expect(job.getByRole("link", { name: "Follow your Job" })).toBeTruthy();
    });
  });

  it("puts a car the server says is overdue for care above Next visit, with a way to book it", async () => {
    const [civic, x5, held] = VEHICLES;
    home({ vehicles: [civic, { ...x5, careReminder: overdueCare("2026-09-02") }, held] });
    renderInApp(<MemberHome />);
    const due = await screen.findByRole("region", { name: "BMW X5 is due for care" });
    expect(within(due).getByText("Overdue since 2 Sept 2026")).toBeTruthy();
    expect(within(due).getByRole("link", { name: "Book a care visit" }).getAttribute("href")).toBe(
      `/book?vehicle=${X5}&from=home`,
    );
    const next = screen.getByRole("region", { name: "Next visit" });
    expect(due.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("goes by the server's overdue flag, not the due date", async () => {
    const [civic, x5, held] = VEHICLES;
    home({
      vehicles: [
        { ...civic, careReminder: { dueOn: "2020-01-01", paused: false, overdue: false } },
        { ...x5, careReminder: { ...overdueCare(), dueOn: "2099-01-01" } },
        held,
      ],
    });
    renderInApp(<MemberHome />);
    expect(await screen.findByRole("region", { name: "BMW X5 is due for care" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: /Honda Civic FE is due/ })).toBeNull();
  });

  it("has no care card when nothing is overdue", async () => {
    renderInApp(<MemberHome />);
    await screen.findByRole("region", { name: "Next visit" });
    expect(screen.queryByRole("region", { name: /is due for care/ })).toBeNull();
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
      `/book?vehicle=${VEHICLES[0]!.id}&from=home`,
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

  it("leads to the Referral page, leaving the bell, Profile and Sign out to the header and Profile", async () => {
    renderInApp(<MemberHome />);
    expect((await screen.findByRole("link", { name: "Share your code" })).getAttribute("href")).toBe("/referral");
    expect(screen.queryByRole("link", { name: /^Notifications/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Profile" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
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
    expect(within(list).getByRole("link", { name: "Book BMW X5" }).getAttribute("href")).toBe(
      `/book?vehicle=${X5}&from=home`,
    );
  });

  it("shows a failure with a retry", async () => {
    backend.on("GET /api/club/vehicles", problemReply("internal", 500));
    renderInApp(<GarageScreen />);
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
