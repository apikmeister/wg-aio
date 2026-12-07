// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BookingDetailScreen } from "@/components/bookings/booking-detail";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { DAY, adminDetailBody, previewBody, startsBody } from "./support/bookings";
import { BOOKING, CHECKOUT, CLOCK, myt } from "./support/club";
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
    expect(screen.getByText("Siti Test")).toBeTruthy();
    expect(screen.getByText(/\+601100001001/)).toBeTruthy();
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

  it("shows the server's refusal when the Booking has moved on", async () => {
    backend.on("POST /api/admin/bookings/{id}/cancel", problemReply("booking-not-confirmed", 409));
    await open();
    fireEvent.click(button("Cancel Booking"));
    fireEvent.click(await screen.findByRole("button", { name: "Yes, cancel it" }));
    expect(await screen.findByText("This Booking isn't waiting for its visit any more.")).toBeTruthy();
    expect(screen.getByText("Trace ID: trace-0000")).toBeTruthy();
  });

  it("waits for the Customer's Deposit on a held Booking", async () => {
    detail({
      status: "tentative",
      canReschedule: false,
      payments: [],
      deposit: { requiredSen: 10000, paidSen: 0, outcome: null, checkoutId: CHECKOUT },
    });
    await open();
    expect(screen.getByText("Waiting for the Customer to pay the Deposit through the link.")).toBeTruthy();
    expect(screen.getByText("RM 100.00 due")).toBeTruthy();
    expect(screen.getByText("No payments yet")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Pay the Deposit" })).toBeNull();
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
