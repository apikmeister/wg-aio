// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { focusManager } from "@tanstack/react-query";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { JobBillPanel } from "@/components/club/jobs/job-bill";
import { MockPayment, PaymentNotFound } from "@/components/club/mock-payment";
import { detailBody } from "./support/bookings";
import { sendBrowserCallsTo } from "./support/browser-setup";
import {
  BOOKING,
  BRANCHES,
  CHECKOUT,
  CHERAS,
  CIVIC,
  SERVICE,
  bookingBody,
  checkoutBody,
  myt,
  optionsBody,
} from "./support/club";
import { clubBillBody } from "./support/jobs";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => `/pay/${CHECKOUT}` }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const checkout = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/club/checkouts/{id}", { status: 200, body: checkoutBody(over) });

const settled = (outcome: "succeeded" | "failed") => ({
  status: 200,
  body: {
    outcome,
    checkout: checkoutBody({
      status: outcome,
      secondsLeft: 0,
      booking: { ...checkoutBody().booking, status: outcome === "succeeded" ? "confirmed" : "released" },
    }),
  },
});

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  checkout();
  backend.on("GET /api/club/bookings/{id}", { status: 200, body: detailBody() });
  backend.on("GET /api/club/booking/options", { status: 200, body: optionsBody() });
  backend.on("GET /api/club/branches", { status: 200, body: BRANCHES });
});

// New Booking with the failed Booking's car, Branch, Services and day already picked
const PICK_AGAIN = `/book?vehicle=${CIVIC}&branch=${CHERAS}&day=2026-12-16&services=fine_polish%2Cceramic_coating`;
const RELEASED =
  "No money was taken, and Wed, 16 Dec 2026, 10:00 at Cheras was released. Book it again while it's still free.";

describe("the mock payment page", () => {
  it("shows the server's amount, the hold countdown from its secondsLeft, and the methods", async () => {
    renderInApp(<MockPayment id={CHECKOUT} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Pay the Deposit" })).toBeTruthy();
    expect(screen.getByText("Demo")).toBeTruthy();
    expect(await screen.findByText("Booking BK7Q2M")).toBeTruthy();
    expect(screen.getByText("RM 100.00")).toBeTruthy();
    // what the Deposit is for, from the Booking itself
    expect(screen.getByText("Honda Civic FE · WXY 8812")).toBeTruthy();
    expect(screen.getByText("Cheras")).toBeTruthy();
    expect(screen.getByText("Drop off Wed, 16 Dec 2026, 10:00 · Ready around 20:30")).toBeTruthy();
    expect(screen.getByText("Fine Polish and Ceramic Coating")).toBeTruthy();
    expect(screen.getByText("The rest is paid when you collect your car.")).toBeTruthy();
    expect(backend.callsTo("GET /api/club/bookings/{id}")[0]?.path).toBe(`/api/club/bookings/${BOOKING}`);
    expect(screen.getByRole("timer", { name: "Time held for" }).textContent).toMatch(/^14:3[12]$/);
    const methods = screen.getByRole("radiogroup", { name: "Pay with" });
    expect(
      within(methods)
        .getAllByRole("radio")
        .map((r) => r.closest("label")?.textContent),
    ).toEqual(["DuitNow QR", "FPX online banking", "Card"]);
    expect((within(methods).getByRole("radio", { name: "DuitNow QR" }) as HTMLInputElement).checked).toBe(true);
    expect(backend.callsTo("GET /api/club/checkouts/{id}")[0]?.path).toBe(`/api/club/checkouts/${CHECKOUT}`);
  });

  it("simulates a success with the picked method, confirms, then opens the Booking", async () => {
    backend.on("POST /api/club/checkouts/{id}/simulate", settled("succeeded"));
    renderInApp(<MockPayment id={CHECKOUT} />);
    fireEvent.click(await screen.findByRole("radio", { name: "FPX online banking" }));
    fireEvent.click(screen.getByRole("button", { name: "Simulate success" }));

    expect(await screen.findByRole("heading", { name: "Booking confirmed" })).toBeTruthy();
    expect(backend.callsTo("POST /api/club/checkouts/{id}/simulate").map((c) => c.body)).toEqual([
      { method: "fpx", outcome: "success" },
    ]);
    const booking = `/bookings/${BOOKING}?booked=1`;
    expect(screen.getByRole("link", { name: "See your Booking" }).getAttribute("href")).toBe(booking);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(booking), { timeout: 4000 });
  });

  it("reads the Booking again once paid, so its page doesn't still ask for the Deposit", async () => {
    backend.on("POST /api/club/checkouts/{id}/simulate", {
      status: 200,
      body: { outcome: "succeeded", checkout: checkoutBody({ status: "succeeded" }) },
    });
    renderInApp(<MockPayment id={CHECKOUT} />);
    await waitFor(() => expect(backend.callsTo("GET /api/club/bookings/{id}")).toHaveLength(1));
    fireEvent.click(await screen.findByRole("button", { name: "Simulate success" }));
    await waitFor(() => expect(backend.callsTo("GET /api/club/bookings/{id}")).toHaveLength(2));
  });

  it("keeps the form after a declined payment while the server still holds the time, so another way can be tried", async () => {
    backend.on("POST /api/club/checkouts/{id}/simulate", (call) =>
      (call.body as { outcome: string }).outcome === "failure"
        ? { status: 200, body: { outcome: "failed", checkout: checkoutBody() } }
        : settled("succeeded"),
    );
    renderInApp(<MockPayment id={CHECKOUT} />);
    fireEvent.click(await screen.findByRole("button", { name: "Simulate failure" }));

    const declined = await screen.findByRole("alert");
    expect(within(declined).getByText("That payment didn't go through")).toBeTruthy();
    expect(within(declined).getByText(/Nothing was taken. Your time is still held/)).toBeTruthy();
    expect(document.activeElement?.contains(declined)).toBe(true);
    const ways = screen.getByRole("radiogroup");
    expect(declined.compareDocumentPosition(ways) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "FPX online banking" }));
    fireEvent.click(screen.getByRole("button", { name: "Simulate success" }));
    expect(await screen.findByRole("link", { name: "See your Booking" })).toBeTruthy();
    expect(backend.callsTo("POST /api/club/checkouts/{id}/simulate").map((c) => c.body)).toEqual([
      { method: "duitnow_qr", outcome: "failure" },
      { method: "fpx", outcome: "success" },
    ]);
  });

  it("simulates a failure, says no money was taken, and books the same time again in one tap", async () => {
    const next = { booking: "0193b6c0-0000-7000-8000-000000000611", checkout: "0193b6c0-0000-7000-8000-000000000612" };
    backend.on("POST /api/club/checkouts/{id}/simulate", settled("failed"));
    backend.on("POST /api/club/bookings", {
      status: 201,
      body: bookingBody({ id: next.booking, checkoutId: next.checkout, start: myt("2026-12-16", "10:00") }),
    });
    renderInApp(<MockPayment id={CHECKOUT} />);
    fireEvent.click(await screen.findByRole("button", { name: "Simulate failure" }));

    expect(await screen.findByRole("heading", { level: 1, name: "The payment didn't go through" })).toBeTruthy();
    expect(backend.callsTo("POST /api/club/checkouts/{id}/simulate")[0]?.body).toEqual({
      method: "duitnow_qr",
      outcome: "failure",
    });
    expect(await screen.findByText(RELEASED)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Simulate success" })).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Pick another time" }).getAttribute("href")).toBe(PICK_AGAIN),
    );

    fireEvent.click(screen.getByRole("button", { name: "Try this time again" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/pay/${next.checkout}`));
    expect(backend.callsTo("POST /api/club/bookings").map((c) => c.body)).toEqual([
      {
        branchId: CHERAS,
        vehicleId: CIVIC,
        serviceIds: [SERVICE.finePolish, SERVICE.ceramic],
        start: myt("2026-12-16", "10:00"),
      },
    ]);
  });

  it("says plainly when the time has gone, and sends them to pick another with their choices kept", async () => {
    checkout({ status: "expired", secondsLeft: 0 });
    backend.on("POST /api/club/bookings", problemReply("just-taken", 409, { nextStarts: [] }));
    renderInApp(<MockPayment id={CHECKOUT} />);
    expect(await screen.findByRole("heading", { level: 1, name: "The hold ran out" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Simulate success" })).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: "Try this time again" }));
    expect(
      await screen.findByText(
        "That time isn't free any more. Pick another one: your car, Branch and Services stay picked.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try this time again" })).toBeNull();
    expect(screen.getByRole("link", { name: "Pick another time" }).getAttribute("href")).toBe(PICK_AGAIN);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("sends them to New Booking when the Booking Terms changed, rather than accepting for them", async () => {
    checkout({ status: "failed", secondsLeft: 0 });
    backend.on("POST /api/club/bookings", problemReply("terms-not-accepted", 422));
    renderInApp(<MockPayment id={CHECKOUT} />);
    fireEvent.click(await screen.findByRole("button", { name: "Try this time again" }));
    expect(await screen.findByText(/The Booking Terms have changed/)).toBeTruthy();
    expect(backend.callsTo("POST /api/club/bookings")[0]?.body).not.toHaveProperty("acceptTermsVersion");
    expect(screen.getByRole("link", { name: "Pick another time" }).getAttribute("href")).toBe(PICK_AGAIN);
  });

  it("leads a Quotation's Deposit back to the Quotation, not to New Booking", async () => {
    const request = "0193b6c0-0000-7000-8000-000000001101";
    checkout({ quotationRequestId: request });
    backend.on("POST /api/club/checkouts/{id}/simulate", {
      ...settled("failed"),
      body: {
        ...settled("failed").body,
        checkout: { ...settled("failed").body.checkout, quotationRequestId: request },
      },
    });
    renderInApp(<MockPayment id={CHECKOUT} />);
    fireEvent.click(await screen.findByRole("button", { name: "Simulate failure" }));
    expect(await screen.findByRole("heading", { name: "The payment didn't go through" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Try again" }).getAttribute("href")).toBe(`/quotes/${request}`);
  });

  it("leads an expired Quotation Deposit back to the Quotation too", async () => {
    const request = "0193b6c0-0000-7000-8000-000000001101";
    checkout({ status: "expired", secondsLeft: 0, quotationRequestId: request });
    renderInApp(<MockPayment id={CHECKOUT} />);
    expect(await screen.findByRole("heading", { name: "The hold ran out" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Try again" }).getAttribute("href")).toBe(`/quotes/${request}`);
  });

  it("says the hold ran out once the countdown reaches zero, and checks with the server", async () => {
    checkout({ secondsLeft: 1 });
    renderInApp(<MockPayment id={CHECKOUT} />);
    await screen.findByRole("button", { name: "Simulate success" });
    checkout({ status: "expired", secondsLeft: 0 });
    expect(await screen.findByRole("heading", { name: "The hold ran out" }, { timeout: 4000 })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/club/checkouts/{id}").length).toBeGreaterThan(1));
  });

  it("checks the hold with the server every 10 seconds, so a Demo Clock jump shows", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      renderInApp(<MockPayment id={CHECKOUT} />);
      await screen.findByRole("button", { name: "Simulate success" });
      checkout({ secondsLeft: 300 });
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      await waitFor(() => expect(screen.getByRole("timer").textContent).toMatch(/^(5:00|4:59)$/));
    } finally {
      vi.useRealTimers();
    }
  });

  it("checks the hold again on coming back to the tab", async () => {
    renderInApp(<MockPayment id={CHECKOUT} />);
    await screen.findByRole("button", { name: "Simulate success" });
    checkout({ status: "expired", secondsLeft: 0 });
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    expect(await screen.findByRole("heading", { name: "The hold ran out" })).toBeTruthy();
    focusManager.setFocused(undefined);
  });

  it("says the hold ran out when the server refuses a late simulate", async () => {
    backend.on("POST /api/club/checkouts/{id}/simulate", problemReply("checkout-expired", 409));
    renderInApp(<MockPayment id={CHECKOUT} />);
    fireEvent.click(await screen.findByRole("button", { name: "Simulate success" }));
    expect(await screen.findByRole("heading", { name: "The hold ran out" })).toBeTruthy();
  });

  it("shows a paid checkout as confirmed", async () => {
    checkout({ status: "succeeded", secondsLeft: 0, booking: { ...checkoutBody().booking, status: "confirmed" } });
    renderInApp(<MockPayment id={CHECKOUT} />);
    expect(await screen.findByRole("heading", { name: "Booking confirmed" })).toBeTruthy();
  });

  it("says when there's no such payment, that nothing was charged, and where to go instead", async () => {
    backend.on("GET /api/club/checkouts/{id}", problemReply("not-found", 404));
    renderInApp(<MockPayment id={CHECKOUT} />);
    expect(await screen.findByRole("heading", { level: 1, name: "We couldn't find this payment" })).toBeTruthy();
    expect(screen.getByText("The link may be mistyped, or it may belong to another account.")).toBeTruthy();
    expect(screen.getByText("Nothing was charged.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See your Bookings" }).getAttribute("href")).toBe("/");
    const whatsApp = await screen.findByRole("link", { name: "WhatsApp Cheras" });
    expect(whatsApp.getAttribute("href")).toMatch(/^https:\/\/wa\.me\/601100009902\?text=/);
    expect(screen.getByRole("link", { name: "WhatsApp Kota Damansara" })).toBeTruthy();
  });

  it("gives a mangled payment link the same answer, without asking the server", async () => {
    renderInApp(<PaymentNotFound />);
    expect(screen.getByRole("heading", { level: 1, name: "We couldn't find this payment" })).toBeTruthy();
    expect(backend.callsTo("GET /api/club/checkouts/{id}")).toHaveLength(0);
  });

  it("shows a skeleton while loading, and a retry when it fails", async () => {
    backend.on("GET /api/club/checkouts/{id}", problemReply("internal", 500));
    renderInApp(<MockPayment id={CHECKOUT} />, "zh-CN");
    expect(screen.getByRole("status")).toBeTruthy();
    expect(await screen.findByRole("alert")).toBeTruthy();
    checkout();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByRole("heading", { level: 1, name: "支付订金" })).toBeTruthy();
  });
});

describe("paying a Job's bill on the mock page", () => {
  const JOB_ID = "0193b6c0-0000-7000-8000-000000001001";
  const jobBalance = (over: Record<string, unknown> = {}) =>
    checkoutBody({
      purpose: "job_balance",
      amountSen: 79750,
      booking: null,
      job: { id: JOB_ID, code: "JQ7K2M9X", step: "ready" },
      ...over,
    });

  it("names the Job, and goes back to it once paid", async () => {
    checkout(jobBalance());
    backend.on("POST /api/club/checkouts/{id}/simulate", {
      status: 200,
      body: { outcome: "succeeded", checkout: jobBalance({ status: "succeeded", secondsLeft: 0 }) },
    });
    renderInApp(<MockPayment id={CHECKOUT} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Pay the bill" })).toBeTruthy();
    expect(screen.getByText("Job JQ7K2M9X")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Simulate success" }));

    expect(await screen.findByRole("heading", { name: "Bill paid" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to your Job" }).getAttribute("href")).toBe(`/jobs/${JOB_ID}`);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(`/jobs/${JOB_ID}`), { timeout: 4000 });
  });

  it("reads the Job's bill again once paid, so the Job doesn't show the old amount", async () => {
    checkout(jobBalance());
    backend.on("GET /api/club/jobs/{id}/bill", { status: 200, body: clubBillBody() });
    backend.on("POST /api/club/checkouts/{id}/simulate", {
      status: 200,
      body: { outcome: "succeeded", checkout: jobBalance({ status: "succeeded", secondsLeft: 0 }) },
    });
    renderInApp(
      <>
        <MockPayment id={CHECKOUT} />
        <JobBillPanel jobId={JOB_ID} />
      </>,
    );
    await screen.findByRole("table", { name: "Your bill" });
    expect(backend.callsTo("GET /api/club/jobs/{id}/bill")).toHaveLength(1);
    fireEvent.click(await screen.findByRole("button", { name: "Simulate success" }));
    await waitFor(() => expect(backend.callsTo("GET /api/club/jobs/{id}/bill")).toHaveLength(2));
  });

  it("keeps the bill form after a declined payment, saying the Points stay held", async () => {
    checkout(jobBalance());
    backend.on("POST /api/club/checkouts/{id}/simulate", {
      status: 200,
      body: { outcome: "failed", checkout: jobBalance() },
    });
    renderInApp(<MockPayment id={CHECKOUT} />);
    fireEvent.click(await screen.findByRole("button", { name: "Simulate failure" }));

    const declined = await screen.findByRole("alert");
    expect(within(declined).getByText(/Your Points stay held until the timer runs out/)).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Pay the bill" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Simulate success" })).toBeTruthy();
  });

  it("leads back to the Job to try again after a failure", async () => {
    checkout(jobBalance());
    backend.on("POST /api/club/checkouts/{id}/simulate", {
      status: 200,
      body: { outcome: "failed", checkout: jobBalance({ status: "failed", secondsLeft: 0 }) },
    });
    renderInApp(<MockPayment id={CHECKOUT} />);
    fireEvent.click(await screen.findByRole("button", { name: "Simulate failure" }));
    expect(await screen.findByText("Your Points were released. Go back to your Job to pay again.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Try again" }).getAttribute("href")).toBe(`/jobs/${JOB_ID}`);
  });
});
