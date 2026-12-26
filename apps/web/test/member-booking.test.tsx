// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BookingDetailScreen } from "@/components/bookings/booking-detail";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { DAY, detailBody, previewBody, startsBody } from "./support/bookings";
import { BOOKING, CHECKOUT, CLOCK, myt } from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => `/bookings/${BOOKING}` }));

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
  backend.on("GET /api/club/bookings/{id}", { status: 200, body: detailBody(over) });

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  backend.on("GET /api/public/clock", { status: 200, body: CLOCK });
  backend.on("GET /api/club/bookings/{bookingId}/qr", {
    status: 200,
    body: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    headers: { "content-type": "image/svg+xml" },
  });
  backend.on("GET /api/club/bookings/{id}/availability", (call) => ({
    status: 200,
    body: startsBody(call.query.get("date") ?? DAY),
  }));
  backend.on("GET /api/club/bookings/{id}/cancel-preview", { status: 200, body: previewBody() });
  detail();
});

const open = async () => {
  renderInApp(<BookingDetailScreen site="club" id={BOOKING} />);
  return screen.findByRole("heading", { name: "Booking BK7Q2M", level: 1 });
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("Booking detail (Member)", { timeout: 20_000 }, () => {
  it("shows the check-in QR, when to drop off and collect, and the Services", async () => {
    await open();
    expect(backend.callsTo("GET /api/club/bookings/{id}")[0]!.path).toBe(`/api/club/bookings/${BOOKING}`);
    expect(screen.getByText("Drop off Wed, 16 Dec 2026, 10:00 · Ready around 20:30")).toBeTruthy();
    expect(await screen.findByRole("img", { name: "Check-in QR for BK7Q2M" })).toBeTruthy();

    const services = screen.getByRole("region", { name: "Services" });
    expect(within(services).getByText("Fine Polish")).toBeTruthy();
    expect(within(services).getByText("Ceramic Coating")).toBeTruthy();
    expect(within(services).getByText("7 h")).toBeTruthy();
    expect(within(services).getByText("RM 520.00")).toBeTruthy();
    expect(screen.getByText("RM 100.00 paid")).toBeTruthy();
    expect(screen.getByText(/Cheras/)).toBeTruthy();
    expect(button("Reschedule")).toBeTruthy();
    expect(button("Cancel Booking")).toBeTruthy();
  });

  it("says Booked when the Member lands here from booking it", async () => {
    renderInApp(<BookingDetailScreen site="club" id={BOOKING} booked />);
    const booked = await screen.findByRole("region", { name: "Booked" });
    expect(within(booked).getByText("It's on Home too, with its check-in QR.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Booking BK7Q2M", level: 1 })).toBeTruthy();
    expect(await screen.findByRole("img", { name: "Check-in QR for BK7Q2M" })).toBeTruthy();
  });

  it("drops the Booked flag from the address once read, so a reload doesn't say it again", async () => {
    const { rerender } = renderInApp(<BookingDetailScreen site="club" id={BOOKING} booked />);
    await screen.findByRole("region", { name: "Booked" });
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(`/bookings/${BOOKING}`));
    // the page renders again without the flag; the Member still sees it this time
    rerender(<BookingDetailScreen site="club" id={BOOKING} booked={false} />);
    expect(screen.getByRole("region", { name: "Booked" })).toBeTruthy();
  });

  it("doesn't say Booked when opened any other way", async () => {
    await open();
    expect(screen.queryByRole("region", { name: "Booked" })).toBeNull();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("moves the Booking to one of the server's starts", async () => {
    backend.on("POST /api/club/bookings/{id}/reschedule", {
      status: 200,
      body: detailBody({ start: myt(DAY, "11:00"), readyAt: myt(DAY, "21:30") }),
    });
    await open();
    fireEvent.click(button("Reschedule"));

    fireEvent.click(await screen.findByRole("radio", { name: "11:00" }));
    expect(backend.callsTo("GET /api/club/bookings/{id}/availability")[0]!.query.get("date")).toBe(DAY);
    expect(screen.getByText("Drop off 11:00 · Ready around 21:30")).toBeTruthy();
    fireEvent.click(button("Move to 11:00"));

    expect(await screen.findByText("Moved to Wed, 16 Dec 2026, 11:00.")).toBeTruthy();
    expect(backend.callsTo("POST /api/club/bookings/{id}/reschedule")[0]!.body).toEqual({
      start: myt(DAY, "11:00"),
    });
    expect(screen.getByText("Drop off Wed, 16 Dec 2026, 11:00 · Ready around 21:30")).toBeTruthy();
    expect(screen.queryByRole("radio", { name: "11:00" })).toBeNull();
  });

  it("says when the time was just taken and offers the server's next times", async () => {
    let tries = 0;
    backend.on("POST /api/club/bookings/{id}/reschedule", () =>
      ++tries === 1
        ? problemReply("just-taken", 409, { nextStarts: [myt("2026-12-17", "14:00")] })
        : { status: 200, body: detailBody({ start: myt("2026-12-17", "14:00"), readyAt: myt("2026-12-18", "12:00") }) },
    );
    backend.on("GET /api/club/bookings/{id}/availability", (call) => {
      const date = call.query.get("date") ?? DAY;
      const starts =
        date === "2026-12-17" ? [{ start: myt(date, "14:00"), readyAt: myt("2026-12-18", "12:00") }] : undefined;
      return { status: 200, body: startsBody(date, starts ? { starts } : {}) };
    });
    await open();
    fireEvent.click(button("Reschedule"));
    fireEvent.click(await screen.findByRole("radio", { name: "11:00" }));
    fireEvent.click(button("Move to 11:00"));

    const taken = await screen.findByRole("alert");
    expect(within(taken).getByText("Someone just took that time.")).toBeTruthy();
    fireEvent.click(within(taken).getByRole("button", { name: "Thu, 17 Dec 2026, 14:00" }));

    await waitFor(() => expect(button("Move to 14:00")).toBeTruthy());
    fireEvent.click(button("Move to 14:00"));
    expect(await screen.findByText("Moved to Thu, 17 Dec 2026, 14:00.")).toBeTruthy();
    expect(backend.callsTo("POST /api/club/bookings/{id}/reschedule")[1]!.body).toEqual({
      start: myt("2026-12-17", "14:00"),
    });
  });

  it("says so when the picked time isn't offered any more once the times refresh", async () => {
    await open();
    fireEvent.click(button("Reschedule"));
    fireEvent.click(await screen.findByRole("radio", { name: "11:00" }));
    expect(button("Move to 11:00")).toBeTruthy();

    // someone else books 11:00 while the Customer looks away
    backend.on("GET /api/club/bookings/{id}/availability", (call) => ({
      status: 200,
      body: startsBody(call.query.get("date") ?? DAY, {
        starts: [{ start: myt(DAY, "10:00"), readyAt: myt(DAY, "20:30") }],
      }),
    }));
    fireEvent(window, new Event("visibilitychange"));

    expect(await screen.findByText("The time you picked isn't free any more. Pick another.")).toBeTruthy();
    expect(button("Move the Booking").hasAttribute("disabled")).toBe(true);
  });

  it("shows what happens to the Deposit before the Customer confirms a cancel", async () => {
    backend.on("POST /api/club/bookings/{id}/cancel", {
      status: 200,
      body: detailBody({
        status: "cancelled",
        canReschedule: false,
        canCancel: false,
        deposit: { requiredSen: 10000, paidSen: 10000, outcome: "refunded", checkoutId: null },
      }),
    });
    await open();
    fireEvent.click(button("Cancel Booking"));

    const confirm = await screen.findByRole("region", { name: "Cancel this Booking?" });
    expect(await within(confirm).findByText("The Deposit of RM 100.00 will be refunded.")).toBeTruthy();
    expect(backend.callsTo("POST /api/club/bookings/{id}/cancel")).toHaveLength(0);
    fireEvent.click(within(confirm).getByRole("button", { name: "Yes, cancel it" }));

    expect(await screen.findByText("This Booking is cancelled.")).toBeTruthy();
    expect(screen.getByText("The Deposit was refunded.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reschedule" })).toBeNull();
    expect(screen.queryByRole("img", { name: /Check-in QR/ })).toBeNull();
  });

  it("keeps the Booking when the Customer backs out of the cancel", async () => {
    backend.on("GET /api/club/bookings/{id}/cancel-preview", {
      status: 200,
      body: previewBody({ depositOutcome: null, depositPaidSen: 0, refundSen: 0 }),
    });
    await open();
    fireEvent.click(button("Cancel Booking"));
    expect(await screen.findByText("No Deposit was paid, so there's nothing to refund.")).toBeTruthy();
    fireEvent.click(button("Keep the Booking"));
    expect(screen.queryByRole("region", { name: "Cancel this Booking?" })).toBeNull();
    expect(backend.callsTo("POST /api/club/bookings/{id}/cancel")).toHaveLength(0);
  });

  it("past the cut-off, sends the Customer to the Branch instead", async () => {
    detail({
      cutoff: { at: myt("2026-12-15", "10:00"), hours: 24, passed: true },
      canReschedule: false,
      canCancel: false,
    });
    await open();
    expect(screen.getByText("Too close to the visit to change here")).toBeTruthy();
    expect(
      screen.getByText(
        "Changes in the app close 24 hours before the visit. Contact the Branch to reschedule or cancel.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reschedule" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel Booking" })).toBeNull();
  });

  it("past the cut-off, offers to call or WhatsApp the Branch", async () => {
    detail({
      cutoff: { at: myt("2026-12-15", "10:00"), hours: 24, passed: true },
      canReschedule: false,
      canCancel: false,
    });
    await open();
    const panel = screen.getByRole("region", { name: "Too close to the visit to change here" });
    expect(within(panel).getByRole("link", { name: "Call 011-0000 9901" }).getAttribute("href")).toBe(
      "tel:+601100009901",
    );
    expect(within(panel).getByRole("link", { name: "WhatsApp 011-0000 9902" }).getAttribute("href")).toBe(
      "https://wa.me/601100009902",
    );
  });

  it("offers the Branch's numbers when the server refuses a cancel past the cut-off", async () => {
    backend.on("GET /api/club/bookings/{id}/cancel-preview", {
      status: 200,
      body: previewBody({ insideCutoff: true, canCancel: false, depositOutcome: "kept", refundSen: 0 }),
    });
    await open();
    fireEvent.click(button("Cancel Booking"));
    const panel = await screen.findByRole("region", { name: "Cancel this Booking?" });
    expect(await within(panel).findByRole("link", { name: "Call 011-0000 9901" })).toBeTruthy();
    expect(within(panel).getByRole("link", { name: "WhatsApp 011-0000 9902" })).toBeTruthy();
  });

  it("has no Branch numbers while the Booking can still be changed here", async () => {
    await open();
    expect(screen.queryByRole("link", { name: /^Call / })).toBeNull();
    expect(screen.queryByRole("link", { name: /^WhatsApp / })).toBeNull();
  });

  it("refuses a cancel that the server says is past the cut-off", async () => {
    backend.on("GET /api/club/bookings/{id}/cancel-preview", {
      status: 200,
      body: previewBody({ insideCutoff: true, canCancel: false, depositOutcome: "kept", refundSen: 0 }),
    });
    await open();
    fireEvent.click(button("Cancel Booking"));
    expect(await screen.findByText(/Contact the Branch to reschedule or cancel/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Yes, cancel it" })).toBeNull();
  });

  it("shows a cancelled Booking and what happened to its Deposit", async () => {
    detail({
      status: "cancelled",
      canReschedule: false,
      canCancel: false,
      deposit: { requiredSen: 10000, paidSen: 10000, outcome: "kept", checkoutId: null },
    });
    await open();
    expect(screen.getByText("This Booking is cancelled.")).toBeTruthy();
    expect(screen.getByText("The Deposit was kept.")).toBeTruthy();
    // the status chip beside the title
    const heading = screen.getByRole("heading", { name: "Booking BK7Q2M", level: 1 });
    expect(within(heading.parentElement!).getByText("Cancelled")).toBeTruthy();
  });

  it("sends a checked-in Booking on to its Job, where the work is followed", async () => {
    const jobId = "0193b6c0-0000-7000-8000-000000001001";
    detail({ status: "checked_in", canReschedule: false, canCancel: false, jobId });
    await open();
    expect(screen.getByText("Your car is checked in. Follow the work step by step on its Job page.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Follow your Job" }).getAttribute("href")).toBe(`/jobs/${jobId}`);
  });

  it("says a visit is completed once its car has been collected", async () => {
    const jobId = "0193b6c0-0000-7000-8000-000000001001";
    detail({ status: "checked_in", canReschedule: false, canCancel: false, jobId, jobStep: "collected" });
    await open();
    expect(screen.getAllByText("Completed").length).toBeGreaterThan(0);
    expect(screen.queryByText("Checked in")).toBeNull();
    expect(screen.getByRole("link", { name: "See the finished Job" }).getAttribute("href")).toBe(`/jobs/${jobId}`);
  });

  it("adds up the server's estimate, the Deposit paid and what's left at collection", async () => {
    await open();
    const total = screen.getByRole("region", { name: "Total" });
    const rows = [...total.querySelectorAll("dl > div")].map((r) => r.textContent!.replaceAll(" ", " "));
    expect(rows).toEqual([
      "ServicesRM 1,050.00",
      "Tier discount (5%)−RM 52.50",
      "Estimated totalRM 997.50",
      "Deposit paid−RM 100.00",
      "Left to pay at collectionRM 897.50",
    ]);
  });

  it("leads a held Booking to the Deposit payment", async () => {
    detail({
      status: "tentative",
      holdExpiresAt: myt("2026-12-12", "08:15"),
      canReschedule: false,
      deposit: { requiredSen: 10000, paidSen: 0, outcome: null, checkoutId: CHECKOUT },
    });
    await open();
    expect(screen.getByRole("link", { name: "Pay the Deposit" }).getAttribute("href")).toBe(`/pay/${CHECKOUT}`);
  });

  it("shows a skeleton while loading, then the server's problem with a retry", async () => {
    backend.on("GET /api/club/bookings/{id}", problemReply("internal", 500));
    renderInApp(<BookingDetailScreen site="club" id={BOOKING} />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText("Trace ID: trace-0000")).toBeTruthy();

    detail();
    fireEvent.click(button("Try again"));
    expect(await screen.findByRole("heading", { name: "Booking BK7Q2M", level: 1 })).toBeTruthy();
  });

  it("says when there is no such Booking", async () => {
    backend.on("GET /api/club/bookings/{id}", problemReply("not-found", 404));
    renderInApp(<BookingDetailScreen site="club" id={BOOKING} />);
    expect(await screen.findByText("We couldn't find this Booking")).toBeTruthy();
  });

  it("reads in Bahasa Melayu", async () => {
    renderInApp(<BookingDetailScreen site="club" id={BOOKING} />, "ms");
    expect(await screen.findByText("Pengilatan Halus")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tukar masa" })).toBeTruthy();
  });
});
