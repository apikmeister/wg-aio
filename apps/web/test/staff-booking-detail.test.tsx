// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BookingDetailScreen } from "@/components/bookings/booking-detail";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { DAY, adminDetailBody, previewBody, startsBody } from "./support/bookings";
import { BOOKING, CHECKOUT, CHERAS, CIVIC, CLOCK, myt } from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const detail = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/admin/bookings/{id}", { status: 200, body: adminDetailBody(over) });
// a day before the visit, so inside the cut-off: staff can still change it
const insideCutoff = { cutoff: { at: myt("2026-12-15", "10:00"), hours: 24, passed: true } };

beforeEach(() => {
  backend.reset();
  backend.on("GET /api/public/clock", { status: 200, body: CLOCK });
  backend.on("GET /api/admin/bookings/{id}/availability", (call) => ({
    status: 200,
    body: startsBody(call.query.get("date") ?? DAY),
  }));
  backend.on("GET /api/admin/bookings/{id}/cancel-preview", {
    status: 200,
    body: previewBody({ insideCutoff: true, depositOutcome: "kept", refundSen: 0 }),
  });
  detail(insideCutoff);
});

const open = async () => {
  renderInApp(<BookingDetailScreen site="admin" id={BOOKING} />);
  return screen.findByRole("heading", { name: "Booking BK7Q2M", level: 1 });
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("Booking detail (staff)", { timeout: 20_000 }, () => {
  it("shows the Bay, the Customer, the Booking Terms and the payments, with a way back to the board", async () => {
    detail({ ...insideCutoff, source: "staff", termsVersion: null });
    await open();
    expect(backend.callsTo("GET /api/admin/bookings/{id}")[0]!.path).toBe(`/api/admin/bookings/${BOOKING}`);
    expect(screen.getByText("Cheras · Bay G2")).toBeTruthy();
    // in the board's colours, so a Booking looks the same in both places
    expect(screen.getByText("Confirmed").className).toContain("bg-booked");
    expect(screen.getByRole("link", { name: "Siti Test" }).getAttribute("href")).toMatch(
      /^\/customers\/[0-9a-f-]{36}$/,
    );
    expect(screen.getByRole("link", { name: "Call 011-0000 1001" }).getAttribute("href")).toBe("tel:+601100001001");
    expect(screen.getByText(/· 011-0000 1001$/)).toBeTruthy();
    expect(screen.getByText("To be accepted at check-in, with the Customer there")).toBeTruthy();
    const payments = screen.getByRole("region", { name: "Payments" });
    expect(within(payments).getByText(/Deposit · FPX/)).toBeTruthy();
    expect(within(payments).getByText("RM 100.00")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Back to the board/ }).getAttribute("href")).toBe("/board");
    expect(screen.queryByRole("img", { name: /Check-in QR/ })).toBeNull();
    expect(screen.queryByText("Too close to the visit to change here")).toBeNull();
  });

  it("reschedules inside the cut-off on the staff routes", async () => {
    backend.on("POST /api/admin/bookings/{id}/reschedule", {
      status: 200,
      body: adminDetailBody({ ...insideCutoff, start: myt(DAY, "11:00"), readyAt: myt(DAY, "21:30") }),
    });
    await open();
    fireEvent.click(button("Reschedule"));
    fireEvent.click(await screen.findByRole("radio", { name: "11:00" }));
    fireEvent.click(button("Move to 11:00"));

    expect(await screen.findByText("Moved to Wed, 16 Dec 2026, 11:00.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/bookings/{id}/reschedule")[0]!.body).toEqual({ start: myt(DAY, "11:00") });
    expect(backend.callsTo("GET /api/club/bookings/{id}/availability")).toHaveLength(0);
  });

  it("shows the Deposit is kept inside the cut-off before cancelling", async () => {
    backend.on("POST /api/admin/bookings/{id}/cancel", {
      status: 200,
      body: adminDetailBody({
        ...insideCutoff,
        status: "cancelled",
        canReschedule: false,
        canCancel: false,
        deposit: { requiredSen: 10000, paidSen: 10000, outcome: "kept", checkoutId: null },
      }),
    });
    await open();
    fireEvent.click(button("Cancel Booking"));
    const confirm = await screen.findByRole("region", { name: "Cancel this Booking?" });
    expect(
      await within(confirm).findByText("It's inside the 24-hour cut-off, so the Deposit of RM 100.00 is kept."),
    ).toBeTruthy();
    fireEvent.click(within(confirm).getByRole("button", { name: "Yes, cancel it" }));

    expect(await screen.findByText("This Booking is cancelled.")).toBeTruthy();
    expect(screen.getByText("The Deposit was kept.")).toBeTruthy();
  });

  it("shows the server's refusal in staff words when the Booking has moved on", async () => {
    backend.on("POST /api/admin/bookings/{id}/cancel", problemReply("booking-not-confirmed", 409));
    backend.on("POST /api/admin/bookings/{id}/reschedule", problemReply("booking-not-confirmed", 409));
    await open();
    fireEvent.click(button("Cancel Booking"));
    fireEvent.click(await screen.findByRole("button", { name: "Yes, cancel it" }));
    const moved = "This Booking isn't waiting for its visit any more. Reload to see where it stands.";
    expect(await screen.findByText(moved)).toBeTruthy();
    expect(screen.queryByText("Trace ID: trace-0000")).toBeNull();

    fireEvent.click(button("Reschedule"));
    fireEvent.click(await screen.findByRole("radio", { name: "11:00" }));
    fireEvent.click(button("Move to 11:00"));
    expect(await screen.findByText(moved)).toBeTruthy();
    expect(screen.queryByText(/Contact the Branch/)).toBeNull();
  });

  it("says in staff words when the Booking can't be cancelled any more", async () => {
    backend.on("GET /api/admin/bookings/{id}/cancel-preview", {
      status: 200,
      body: previewBody({ insideCutoff: true, canCancel: false }),
    });
    await open();
    fireEvent.click(button("Cancel Booking"));
    expect(
      await screen.findByText("This Booking can't be cancelled now: it isn't waiting for its visit any more."),
    ).toBeTruthy();
    expect(screen.queryByText(/Contact the Branch/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Yes, cancel it" })).toBeNull();
  });

  it("waits for the Customer's Deposit on a held Booking, and sends the link again", async () => {
    const held = {
      status: "tentative",
      canReschedule: false,
      holdExpiresAt: myt("2026-12-12", "08:15"),
      payments: [],
      deposit: { requiredSen: 10000, paidSen: 0, outcome: null, checkoutId: CHECKOUT },
    };
    detail(held);
    backend.on("POST /api/admin/bookings/{id}/deposit", { status: 200, body: adminDetailBody(held) });
    await open();
    const due = screen.getByRole("region", { name: "Waiting for the Deposit" });
    expect(
      within(due).getByText(
        "Waiting for the Customer to pay the Deposit through the link. The time is held until 08:15.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("RM 100.00 due")).toBeTruthy();
    expect(screen.getByText("No payments yet")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Pay the Deposit" })).toBeNull();

    fireEvent.click(within(due).getByRole("button", { name: "Send the link again" }));
    expect(await screen.findByText("The payment link was sent again.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/bookings/{id}/deposit")[0]!.body).toEqual({ via: "link" });
  });

  it("takes a held Booking's Deposit at the counter, which confirms it", async () => {
    const held = {
      status: "tentative",
      canReschedule: false,
      holdExpiresAt: myt("2026-12-12", "08:15"),
      payments: [],
      deposit: { requiredSen: 10000, paidSen: 0, outcome: null, checkoutId: CHECKOUT },
    };
    detail(held);
    backend.on("POST /api/admin/bookings/{id}/deposit", {
      status: 200,
      body: adminDetailBody({
        payments: [
          {
            id: "0193b6c0-0000-7000-8000-000000001202",
            kind: "deposit",
            channel: "counter",
            method: "duitnow_qr",
            amountSen: 10000,
            paidAt: myt("2026-12-12", "08:02"),
          },
        ],
      }),
    });
    await open();
    const take = button(/^Take RM\s100\.00 at the counter$/);
    expect(take.hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "DuitNow QR" }));
    fireEvent.click(take);

    expect(await screen.findByText("Deposit of RM 100.00 taken. The Booking is confirmed.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/bookings/{id}/deposit")[0]!.body).toEqual({
      via: "counter",
      method: "duitnow_qr",
    });
    const heading = screen.getByRole("heading", { name: "Booking BK7Q2M", level: 1 });
    expect(within(heading.parentElement!).getByText("Confirmed")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Payments" })).getByText(/Deposit · DuitNow QR/)).toBeTruthy();
  });

  it("says when the hold ended before the Deposit was taken", async () => {
    detail({
      status: "tentative",
      canReschedule: false,
      holdExpiresAt: myt("2026-12-12", "08:15"),
      payments: [],
      deposit: { requiredSen: 10000, paidSen: 0, outcome: null, checkoutId: CHECKOUT },
    });
    backend.on("POST /api/admin/bookings/{id}/deposit", problemReply("booking-not-held", 409));
    await open();
    fireEvent.click(button("Send the link again"));
    expect(
      await screen.findByText("The hold on this time has ended, so the Deposit can't be taken. Make a new Booking."),
    ).toBeTruthy();
  });

  it("leads with Check in when the server says it can be checked in, and keeps Cancel quiet", async () => {
    detail({ ...insideCutoff, canCheckIn: true });
    await open();

    const checkIn = await screen.findByRole("link", { name: "Check in" });
    expect(checkIn.getAttribute("href")).toBe(`/check-in?plate=WXY+8812&branch=${CHERAS}`);
    expect(checkIn.className).toMatch(/button--primary/);
    const cancel = button("Cancel Booking");
    expect(cancel.className).not.toMatch(/button--(primary|danger)/);
    expect(cancel.className).toMatch(/text-danger/);
    expect(button("Reschedule").className).not.toMatch(/button--primary/);
  });

  it("finds a car with no plate at Check-in by the Customer's phone", async () => {
    detail({
      ...insideCutoff,
      canCheckIn: true,
      vehicle: { id: CIVIC, plate: null, make: "Honda", model: "Civic FE", sizeClass: "M" },
    });
    await open();
    expect((await screen.findByRole("link", { name: "Check in" })).getAttribute("href")).toBe(
      `/check-in?phone=%2B601100001001&branch=${CHERAS}`,
    );
  });

  it("offers no Check in when the server says no, even for a confirmed Booking today", async () => {
    detail({ ...insideCutoff, start: myt("2026-12-12", "10:00"), canCheckIn: false });
    await open();
    expect(screen.queryByRole("link", { name: "Check in" })).toBeNull();
  });

  it("opens the Job of a checked-in Booking", async () => {
    const jobId = "0193b6c0-0000-7000-8000-000000001001";
    detail({ status: "checked_in", canReschedule: false, canCancel: false, canCheckIn: false, jobId });
    await open();
    expect(screen.getByText("Checked in. The work carries on in its Job.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the Job" }).getAttribute("href")).toBe(`/jobs/${jobId}`);
  });

  it("says when the Booking is another Branch's", async () => {
    backend.on("GET /api/admin/bookings/{id}", problemReply("forbidden", 403));
    renderInApp(<BookingDetailScreen site="admin" id={BOOKING} />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
  });

  it("reads in Chinese", async () => {
    renderInApp(<BookingDetailScreen site="admin" id={BOOKING} />, "zh-CN");
    expect(await screen.findByRole("heading", { name: "预约 BK7Q2M", level: 1 })).toBeTruthy();
    expect(screen.getByRole("button", { name: "取消预约" })).toBeTruthy();
  });
});
