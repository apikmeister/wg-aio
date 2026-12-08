// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CounterCheckoutScreen } from "@/components/counter/counter-checkout";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { myt } from "./support/club";
import { JOB, PAYMENT, SIEW_LING, VOUCHER, clubBillBody, paymentBody, staffJobBody, voucherBody } from "./support/jobs";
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
};
const BALANCE = paymentBody({
  id: PAYMENT[1],
  kind: "balance",
  channel: "counter",
  method: "credit_card",
  amountSen: 89750,
  paidAt: myt("2026-12-12", "20:40"),
});

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  backend.on("GET /api/admin/jobs/{id}", { status: 200, body: staffJobBody(READY) });
});

const bill = (over: Record<string, unknown> = {}, payments: unknown[] = [paymentBody()]) =>
  backend.on("GET /api/admin/jobs/{id}/bill", { status: 200, body: { bill: clubBillBody(over), payments } });
const open = async (locale: "en" | "ms" | "zh-CN" = "en") => {
  const view = renderInApp(<CounterCheckoutScreen id={JOB} />, locale);
  await screen.findByRole("table");
  return view;
};
const rows = () =>
  within(screen.getByRole("table", { name: "Bill" }))
    .getAllByRole("row")
    .map((r) =>
      [...r.children]
        .map((cell) => cell.textContent)
        .join(" ")
        .replace(/\s+/g, " "),
    );
const payment = (n: number) => screen.getByRole("group", { name: `Payment ${n}` });
const take = (amount: string) => screen.getByRole("button", { name: new RegExp(`^Take RM\\s${amount}$`) });

describe("Counter checkout", { timeout: 20_000 }, () => {
  it("shows the bill in order and takes a split payment that adds up to what's due", async () => {
    bill();
    backend.on("POST /api/admin/jobs/{id}/counter-checkout", () => {
      bill({ balancePaidSen: 89750, amountDueSen: 0 }, [
        paymentBody(),
        paymentBody({ id: PAYMENT[1], kind: "balance", channel: "counter", amountSen: 50000 }),
        paymentBody({ id: PAYMENT[2], kind: "balance", channel: "counter", method: "credit_card", amountSen: 39750 }),
      ]);
      return {
        status: 201,
        body: {
          jobId: JOB,
          points: 0,
          pointsValueSen: 0,
          voucher: null,
          payments: [
            paymentBody({ id: PAYMENT[1], kind: "balance", channel: "counter", amountSen: 50000 }),
            paymentBody({
              id: PAYMENT[2],
              kind: "balance",
              channel: "counter",
              method: "credit_card",
              amountSen: 39750,
            }),
          ],
        },
      };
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
    expect(within(payment(1)).getByText("RM 897.50")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Split the payment" }));
    expect(take("897.50").hasAttribute("disabled")).toBe(true);
    fireEvent.change(within(payment(1)).getByRole("textbox", { name: "Amount (RM)" }), {
      target: { value: "500" },
    });
    fireEvent.click(within(payment(2)).getByRole("radio", { name: "Credit card" }));
    expect(within(payment(2)).getByText("RM 397.50")).toBeTruthy();
    fireEvent.click(take("897.50"));

    const receipt = await screen.findByRole("region", { name: "Paid" });
    expect(backend.callsTo("POST /api/admin/jobs/{id}/counter-checkout")[0]?.body).toEqual({
      points: 0,
      payments: [
        { method: "duitnow_qr", amountSen: 50000 },
        { method: "credit_card", amountSen: 39750 },
      ],
    });
    expect(within(receipt).getByText(/DuitNow QR/)).toBeTruthy();
    expect(within(receipt).getByText("RM 397.50")).toBeTruthy();
    expect(within(receipt).getByRole("link", { name: "Back to the Job" }).getAttribute("href")).toBe(`/jobs/${JOB}`);
  });

  it("takes a scanned or typed Voucher and Points in steps the server sets", async () => {
    bill();
    backend.on("POST /api/admin/jobs/{id}/voucher-scan", { status: 200, body: voucherBody() });
    backend.on("POST /api/admin/jobs/{id}/counter-checkout", {
      status: 201,
      body: {
        jobId: JOB,
        points: 2000,
        pointsValueSen: 10000,
        voucher: { id: VOUCHER, valueSen: 2000 },
        payments: [paymentBody({ id: PAYMENT[1], kind: "balance", channel: "counter", amountSen: 77750 })],
      },
    });
    await open();
    fireEvent.change(screen.getByRole("textbox", { name: "Voucher code" }), { target: { value: "voucher-qr-0000" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(rows()).toContain("RM20 off detailing −RM 20.00"));
    expect(backend.callsTo("POST /api/admin/jobs/{id}/voucher-scan")[0]?.body).toEqual({
      voucherToken: "voucher-qr-0000",
    });

    const slider = screen.getByRole("slider", { name: "Points to use" });
    expect(slider.getAttribute("step")).toBe("20");
    expect(slider.getAttribute("max")).toBe("3060");
    fireEvent.change(slider, { target: { value: "2000" } });
    expect(rows()).toContain("Points (2,000) −RM 100.00");
    fireEvent.click(take("777.50"));
    await waitFor(() =>
      expect(backend.callsTo("POST /api/admin/jobs/{id}/counter-checkout")[0]?.body).toEqual({
        voucherToken: "voucher-qr-0000",
        points: 2000,
        payments: [{ method: "duitnow_qr", amountSen: 77750 }],
      }),
    );
    const receipt = await screen.findByRole("region", { name: "Paid" });
    expect(within(receipt).getByText("Points (2,000)")).toBeTruthy();
    expect(within(receipt).getByText("RM 777.50")).toBeTruthy();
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
    fireEvent.click(take("897.50"));
    expect(
      await screen.findByText("The payments don't add up to what's due. Check the bill and try again."),
    ).toBeTruthy();
  });

  it("voids a payment with a manager's PIN, and says when the PIN is wrong or locked", async () => {
    bill({ balancePaidSen: 89750, amountDueSen: 0 }, [paymentBody(), BALANCE]);
    backend.on("POST /api/admin/payments/{id}/void", problemReply("wrong-pin", 403, { attemptsLeft: 4 }));
    await open();
    expect(screen.getByText("Paid in full")).toBeTruthy();
    const payments = screen.getByRole("region", { name: "Payments" });
    expect(within(payments).getAllByRole("button", { name: "Void" })).toHaveLength(1);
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
      return { status: 200, body: { ...BALANCE, status: "voided", voidReason: "Wrong card" } };
    });
    fireEvent.click(within(form).getByRole("button", { name: "Void payment" }));
    expect(await within(payments).findByText("Voided: Wrong card")).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Void this payment" })).toBeNull();
    expect(take("897.50")).toBeTruthy();
  });

  it("offers no void to someone who can't, nor once a Voucher is already used", async () => {
    backend.on("GET /api/admin/jobs/{id}", {
      status: 200,
      body: staffJobBody({ ...READY, can: { ...staffJobBody().can, voidPayment: false } }),
    });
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
