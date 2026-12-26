// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CounterCheckoutScreen } from "@/components/counter/counter-checkout";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { myt } from "./support/club";
import {
  JOB,
  PAYMENT,
  SIEW_LING,
  VOUCHER,
  counterBillBody,
  paymentBody,
  staffJobBody,
  voucherBody,
} from "./support/jobs";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => `/jobs/${JOB}/checkout` }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const READY = {
  step: "ready",
  steps: [...staffJobBody().steps, { step: "ready", at: myt("2026-12-12", "20:30") }],
  amountDueSen: 89750,
};
const BALANCE = paymentBody({
  id: PAYMENT[1],
  kind: "balance",
  channel: "counter",
  method: "credit_card",
  amountSen: 89750,
  paidAt: myt("2026-12-12", "20:40"),
});
const counter = (amountSen: number, over: Record<string, unknown> = {}) =>
  paymentBody({ id: PAYMENT[1], kind: "balance", channel: "counter", amountSen, ...over });

const job = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/admin/jobs/{id}", { status: 200, body: staffJobBody({ ...READY, ...over }) });

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  job();
  backend.on("GET /api/public/clock", { status: 200, body: { now: myt("2026-12-12", "20:50") } });
});

// the fake prices the query the way the server does
const bill = (over: Record<string, unknown> = {}, payments: unknown[] = [paymentBody()]) =>
  backend.on("GET /api/admin/jobs/{id}/bill", (call) => ({
    status: 200,
    body: counterBillBody(call.query, over, payments),
  }));
const open = async (locale: "en" | "ms" | "zh-CN" = "en") => {
  const view = renderInApp(<CounterCheckoutScreen id={JOB} />, locale);
  await screen.findByRole("table");
  return view;
};
const spaces = (text: string) => text.replace(/\s+/g, " ").trim();
const rows = () =>
  within(screen.getByRole("table", { name: "Bill" }))
    .getAllByRole("row")
    .map((r) => spaces([...r.children].map((cell) => cell.textContent).join(" ")));
const payment = (n: number) => screen.getByRole("group", { name: `Payment ${n}` });
const amount = (n: number, value: string) =>
  fireEvent.change(within(payment(n)).getByRole("textbox", { name: "Amount (RM)" }), { target: { value } });
const take = (rm: string) => screen.getByRole("button", { name: new RegExp(`^Take RM\\s${rm}$`) });
const left = (rm: string) => screen.findByText(`Left to pay: RM ${rm}`, { normalizer: spaces });
const toTake = (rm: string) => screen.findByText(`To take: RM ${rm}`, { normalizer: spaces });
const billQueries = () => backend.callsTo("GET /api/admin/jobs/{id}/bill").map((c) => c.query.toString());

describe("Counter checkout", { timeout: 20_000 }, () => {
  it("shows the bill, lets staff type a split payment and takes it once the server says nothing is left", async () => {
    bill();
    backend.on("POST /api/admin/jobs/{id}/counter-checkout", () => {
      bill({ balancePaidSen: 89750, amountDueSen: 0 }, [
        paymentBody(),
        counter(50000),
        counter(39750, { id: PAYMENT[2], method: "credit_card" }),
      ]);
      job({ amountDueSen: 0 });
      return {
        status: 201,
        body: {
          jobId: JOB,
          points: 0,
          pointsValueSen: 0,
          voucher: null,
          payments: [counter(50000), counter(39750, { id: PAYMENT[2], method: "credit_card" })],
        },
      };
    });
    backend.on("POST /api/admin/jobs/{id}/collect", () => {
      job({
        step: "collected",
        steps: [...READY.steps, { step: "collected", at: myt("2026-12-12", "20:45") }],
        amountDueSen: 0,
      });
      return { status: 200, body: {} };
    });
    await open();
    expect(screen.getByRole("heading", { level: 1, name: "Counter checkout" })).toBeTruthy();
    expect(screen.getByText(/Honda Civic FE · Ahmad Rizal/)).toBeTruthy();
    expect(rows()).toEqual([
      "Fine Polish RM 520.00",
      "Ceramic Coating RM 530.00",
      "Gold discount (5%) −RM 52.50",
      "Total after discount RM 997.50",
      "Deposit paid −RM 100.00",
      "To pay RM 897.50",
    ]);
    // the first payment starts as what's left to pay, ready to take
    expect(within(payment(1)).getByRole<HTMLInputElement>("textbox", { name: "Amount (RM)" }).value).toBe("897.50");
    await toTake("897.50");
    await waitFor(() => expect(take("897.50").hasAttribute("disabled")).toBe(false));

    // splitting starts the first payment again, and says why it can't be taken yet
    fireEvent.click(screen.getByRole("button", { name: "Split the payment" }));
    expect(take("897.50").hasAttribute("disabled")).toBe(true);
    expect(within(payment(1)).getByRole<HTMLInputElement>("textbox", { name: "Amount (RM)" }).value).toBe("");
    expect(await screen.findByText(/^Enter an amount for each payment/)).toBeTruthy();
    await left("897.50");
    amount(1, "1000");
    expect(await screen.findByText("The payments come to more than what's due. Lower one of them.")).toBeTruthy();
    amount(1, "500");
    await left("397.50");
    expect(billQueries()).toContain("points=0&paying=50000");
    fireEvent.click(within(payment(2)).getByRole("radio", { name: "Credit card" }));
    fireEvent.click(screen.getByRole("button", { name: /^Use RM\s397\.50$/ }));
    expect(within(payment(2)).getByRole<HTMLInputElement>("textbox", { name: "Amount (RM)" }).value).toBe("397.50");
    await toTake("897.50");
    await waitFor(() => expect(take("897.50").hasAttribute("disabled")).toBe(false));
    fireEvent.click(take("897.50"));

    const receipt = await screen.findByRole("region", { name: "Paid" });
    expect(backend.callsTo("POST /api/admin/jobs/{id}/counter-checkout")[0]?.body).toEqual({
      points: 0,
      payments: [
        { method: "duitnow_qr", amountSen: 50000 },
        { method: "credit_card", amountSen: 39750 },
      ],
    });
    expect(within(receipt).getByText("Job JQ7K2M9X · Honda Civic FE · Ahmad Rizal")).toBeTruthy();
    expect(within(receipt).getByText(/also sees what they paid on the Job in WG Club/)).toBeTruthy();
    // the printout is the receipt alone
    expect(receipt.closest("[data-print-only]")).toBeTruthy();
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    fireEvent.click(within(receipt).getByRole("button", { name: "Print receipt" }));
    expect(print).toHaveBeenCalledOnce();
    expect(rows()).toEqual([
      "Fine Polish RM 520.00",
      "Ceramic Coating RM 530.00",
      "Gold discount (5%) −RM 52.50",
      "Total after discount RM 997.50",
      "Deposit paid −RM 100.00",
      "Paid −RM 897.50",
      "To pay RM 0.00",
    ]);
    expect(within(receipt).getByText("Total").parentElement?.textContent).toMatch(/Total\s*RM\s997\.50/);
    expect(
      within(within(receipt).getByRole("list", { name: "Taken now" }))
        .getAllByRole("listitem")
        .map((li) => spaces(li.textContent ?? "")),
    ).toEqual(["DuitNow QRRM 500.00", "Credit cardRM 397.50"]);
    expect(within(receipt).getByRole("link", { name: "Back to the Job" }).getAttribute("href")).toBe(`/jobs/${JOB}`);

    const collect = await within(receipt).findByRole("button", { name: "Collect" });
    await waitFor(() => expect(collect.hasAttribute("disabled")).toBe(false));
    const backToJob = within(receipt).getByRole("link", { name: "Back to the Job" });
    expect(collect.compareDocumentPosition(backToJob) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(collect);
    await waitFor(() => expect(backend.callsTo("POST /api/admin/jobs/{id}/collect")).toHaveLength(1));

    const handedBack = await screen.findByRole("region", { name: "Car handed back" });
    expect(await within(handedBack).findByText("Ahmad Rizal has the car back. Handed over at 20:45.")).toBeTruthy();
    expect(within(handedBack).getByRole("link", { name: "Back to the Board" }).getAttribute("href")).toBe("/board");
    expect(within(handedBack).getByRole("link", { name: "Check in the next car" }).getAttribute("href")).toBe(
      "/check-in",
    );
    expect(screen.queryByRole("region", { name: "Paid" })).toBeNull();
  });

  it("takes a scanned or typed Voucher and Points, priced by the server", async () => {
    bill({ vouchers: [voucherBody()] });
    backend.on("POST /api/admin/jobs/{id}/voucher-scan", { status: 200, body: voucherBody() });
    backend.on("POST /api/admin/jobs/{id}/counter-checkout", () => {
      bill(
        {
          voucherUsed: { id: VOUCHER, valueSen: 2000 },
          pointsSpent: 2000,
          pointsSpentValueSen: 10000,
          balancePaidSen: 77750,
          amountDueSen: 0,
        },
        [paymentBody(), counter(77750)],
      );
      return {
        status: 201,
        body: {
          jobId: JOB,
          points: 2000,
          pointsValueSen: 10000,
          voucher: { id: VOUCHER, valueSen: 2000 },
          payments: [counter(77750)],
        },
      };
    });
    await open();
    fireEvent.change(screen.getByRole("textbox", { name: "Voucher code" }), { target: { value: "voucher-qr-0000" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(rows()).toContain("RM20 off detailing −RM 20.00"));
    expect(backend.callsTo("POST /api/admin/jobs/{id}/voucher-scan")[0]?.body).toEqual({
      voucherToken: "voucher-qr-0000",
    });
    expect(billQueries()).toContain(`voucherId=${VOUCHER}&points=0`);

    const slider = screen.getByRole("slider", { name: "Points to use" });
    expect(slider.getAttribute("step")).toBe("20");
    expect(slider.getAttribute("max")).toBe("3060");
    expect(screen.getByText("3,460 spendable. Points go in steps of 20, at least 100.")).toBeTruthy();
    fireEvent.change(slider, { target: { value: "2000" } });
    await waitFor(() => expect(rows()).toContain("Points (2,000) −RM 100.00"));
    expect(rows()).toContain("To pay RM 777.50");
    // an untouched first payment keeps up with what's left
    await waitFor(() =>
      expect(within(payment(1)).getByRole<HTMLInputElement>("textbox", { name: "Amount (RM)" }).value).toBe("777.50"),
    );
    await waitFor(() => expect(take("777.50").hasAttribute("disabled")).toBe(false));
    fireEvent.click(take("777.50"));
    await waitFor(() =>
      expect(backend.callsTo("POST /api/admin/jobs/{id}/counter-checkout")[0]?.body).toEqual({
        voucherToken: "voucher-qr-0000",
        points: 2000,
        payments: [{ method: "duitnow_qr", amountSen: 77750 }],
      }),
    );
    const receipt = await screen.findByRole("region", { name: "Paid" });
    expect(rows()).toContain("Voucher −RM 20.00");
    expect(rows()).toContain("Points (2,000) −RM 100.00");
    expect(within(receipt).getByRole("list", { name: "Taken now" }).textContent).toMatch(/RM\s777\.50/);
  });

  it("shows the server's rule when it refuses the Points picked", async () => {
    backend.on("GET /api/admin/jobs/{id}/bill", (call) =>
      call.query.get("points") === "0"
        ? { status: 200, body: counterBillBody(call.query, {}, [paymentBody()]) }
        : problemReply("points-steps", 422),
    );
    await open();
    fireEvent.change(screen.getByRole("slider", { name: "Points to use" }), { target: { value: "2000" } });
    expect(await screen.findByText("Points go in steps of 20, at least 100.")).toBeTruthy();
    expect(take("897.50").hasAttribute("disabled")).toBe(true);
  });

  it("says when a Voucher isn't valid here, and when Points Debt blocks spending", async () => {
    bill({ pointsDebt: true, maxPoints: 0, spendablePoints: 0 });
    backend.on("POST /api/admin/jobs/{id}/voucher-scan", problemReply("voucher-not-usable", 422));
    await open();
    expect(screen.getByText("Ahmad Rizal has Points Debt, so no Points can be spent until it's repaid.")).toBeTruthy();
    expect(screen.queryByRole("slider")).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Voucher code" }), { target: { value: "voucher-qr-0000" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("This Voucher isn't valid here.")).toBeTruthy();
  });

  it("shows the server's refusal when the payments don't add up", async () => {
    bill();
    backend.on("POST /api/admin/jobs/{id}/counter-checkout", problemReply("payments-mismatch", 422));
    await open();
    await waitFor(() => expect(take("897.50").hasAttribute("disabled")).toBe(false));
    fireEvent.click(take("897.50"));
    expect(
      await screen.findByText("The payments don't add up to what's due. Check the bill and try again."),
    ).toBeTruthy();
  });

  it("voids a payment with a manager's PIN, and says when the PIN is wrong or locked", async () => {
    job({ amountDueSen: 0 });
    bill({ balancePaidSen: 89750, amountDueSen: 0 }, [paymentBody(), BALANCE]);
    backend.on("POST /api/admin/payments/{id}/void", problemReply("wrong-pin", 403, { attemptsLeft: 4 }));
    await open();
    const paid = screen.getByRole("region", { name: "Paid in full" });
    expect(within(paid).getByRole("button", { name: "Collect" })).toBeTruthy();
    const payments = screen.getByRole("region", { name: "Payments" });
    expect(within(payments).getAllByRole("button", { name: "Void" })).toHaveLength(1);
    // a quiet button, so it never looks like the next thing to press
    expect(within(payments).getByRole("button", { name: "Void" }).className).not.toMatch(/button--(danger|primary)/);
    fireEvent.click(within(payments).getByRole("button", { name: "Void" }));

    const form = screen.getByRole("form", { name: "Void this payment" });
    fireEvent.click(within(form).getByRole("radio", { name: "Siew Ling" }));
    fireEvent.change(within(form).getByLabelText("Manager PIN"), { target: { value: "111111" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Reason" }), { target: { value: "Wrong card" } });
    fireEvent.click(within(form).getByRole("button", { name: "Void payment" }));
    expect(await within(form).findByText("Wrong PIN. 4 tries left.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/payments/{id}/void")[0]).toMatchObject({
      path: `/api/admin/payments/${PAYMENT[1]}/void`,
      body: { approverLoginId: SIEW_LING, pin: "111111", reason: "Wrong card" },
    });

    backend.on("POST /api/admin/payments/{id}/void", problemReply("pin-locked", 403, { retryAfterSeconds: 600 }));
    fireEvent.click(within(form).getByRole("button", { name: "Void payment" }));
    expect(
      await within(form).findByText("That PIN is locked after too many wrong tries. Try again in 10 minutes."),
    ).toBeTruthy();

    backend.on("POST /api/admin/payments/{id}/void", () => {
      bill({}, [paymentBody(), { ...BALANCE, status: "voided", voidReason: "Wrong card" }]);
      job();
      return { status: 200, body: { ...BALANCE, status: "voided", voidReason: "Wrong card" } };
    });
    fireEvent.click(within(form).getByRole("button", { name: "Void payment" }));
    expect(await within(payments).findByText("Voided: Wrong card")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("form", { name: "Void this payment" })).toBeNull());
    expect(take("897.50")).toBeTruthy();
  });

  it("offers no void to someone who can't, nor once a Voucher is already used", async () => {
    job({ can: { ...staffJobBody().can, voidPayment: false } });
    bill({ voucherUsed: { id: VOUCHER, valueSen: 2000 }, amountDueSen: 87750 }, [paymentBody(), BALANCE]);
    await open();
    expect(screen.queryByRole("button", { name: "Void" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Voucher code" })).toBeNull();
    expect(rows()).toContain("Voucher −RM 20.00");
  });

  it("shows a skeleton, then says when the Job isn't Ready or can't be seen", async () => {
    backend.on("GET /api/admin/jobs/{id}/bill", problemReply("job-not-ready", 409));
    const { unmount } = renderInApp(<CounterCheckoutScreen id={JOB} />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("This Job isn't Ready yet, so there's no bill to take.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to the Job" }).getAttribute("href")).toBe(`/jobs/${JOB}`);
    unmount();

    backend.on("GET /api/admin/jobs/{id}/bill", problemReply("forbidden", 403));
    renderInApp(<CounterCheckoutScreen id={JOB} />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
  });

  it("reads in Bahasa Melayu and Chinese", async () => {
    bill();
    const { unmount } = await open("ms");
    expect(screen.getByRole("heading", { level: 1, name: "Bayaran kaunter" })).toBeTruthy();
    unmount();
    await open("zh-CN");
    expect(screen.getByRole("heading", { level: 1, name: "柜台结账" })).toBeTruthy();
  });
});
