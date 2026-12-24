// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { focusManager } from "@tanstack/react-query";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { JobBillPanel } from "@/components/club/jobs/job-bill";
import { MockPayment } from "@/components/club/mock-payment";
import { detailBody } from "./support/bookings";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { BOOKING, CHECKOUT, checkoutBody } from "./support/club";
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
});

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

  it("simulates a failure and offers to try again", async () => {
    backend.on("POST /api/club/checkouts/{id}/simulate", settled("failed"));
    renderInApp(<MockPayment id={CHECKOUT} />);
    fireEvent.click(await screen.findByRole("button", { name: "Simulate failure" }));

    expect(await screen.findByRole("heading", { name: "The payment didn't go through" })).toBeTruthy();
    expect(backend.callsTo("POST /api/club/checkouts/{id}/simulate")[0]?.body).toEqual({
      method: "duitnow_qr",
      outcome: "failure",
    });
    expect(screen.getByRole("link", { name: "Try again" }).getAttribute("href")).toBe("/book");
    expect(screen.queryByRole("button", { name: "Simulate success" })).toBeNull();
  });

  it("says the hold ran out when the server says so", async () => {
    checkout({ status: "expired", secondsLeft: 0 });
    renderInApp(<MockPayment id={CHECKOUT} />);
    expect(await screen.findByRole("heading", { name: "The hold ran out" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Simulate success" })).toBeNull();
    expect(screen.getByRole("link", { name: "Try again" }).getAttribute("href")).toBe("/book");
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

  it("says when there's no such payment", async () => {
    backend.on("GET /api/club/checkouts/{id}", problemReply("not-found", 404));
    renderInApp(<MockPayment id={CHECKOUT} />);
    expect(await screen.findByText("We couldn't find that payment.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to Home" })).toBeTruthy();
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
