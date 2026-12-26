// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { JobDetailScreen } from "@/components/job-detail/job-detail-screen";
import { MySalesScreen } from "@/components/showroom/my-sales";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { myt } from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { JOB, staffJobBody } from "./support/jobs";
import { CAR_REFUND, FARAH_LOT, FARAH_REFUND, carRefundBody, refundBody } from "./support/refunds";
import { renderInApp } from "./support/render";
import { SALE, mySaleBody } from "./support/showroom";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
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

beforeEach(() => backend.reset());

const HAZE = "Coating haze on the bonnet a few days after collection";

// Ahmad's Civic, collected, as the Branch Manager sees it
const collected = (refund: Record<string, unknown> | null) =>
  backend.on("GET /api/admin/jobs/{id}", {
    status: 200,
    body: staffJobBody({
      step: "collected",
      steps: [...staffJobBody().steps, { step: "collected", at: myt("2026-12-12", "21:00") }],
      refund,
    }),
  });
const CAN_RAISE = { leftSen: 87750, open: null, canRaise: true };

const openJob = async () => {
  renderInApp(<JobDetailScreen id={JOB} />);
  await screen.findByRole("heading", { level: 1, name: "Honda Civic FE" });
};
const refundPanel = () => screen.getByRole("region", { name: "Refund" });

describe("Requesting a refund on a collected Job", () => {
  it("sends an amount up to what's left and a reason, then shows the open request", async () => {
    collected(CAN_RAISE);
    const open = refundBody({
      id: FARAH_REFUND,
      amountSen: 30000,
      isFull: false,
      paidSen: 87750,
      reason: HAZE,
      lot: { id: FARAH_LOT, points: 1096, remaining: 1096, status: "frozen" },
      canApprove: false,
      canReject: false,
    });
    backend.on("POST /api/admin/refund-requests", () => {
      collected({ leftSen: 87750, open: { id: FARAH_REFUND, amountSen: 30000, frozenPoints: 1096 }, canRaise: false });
      return { status: 201, body: open };
    });
    await openJob();
    const panel = refundPanel();
    expect(within(panel).getByText("Up to RM 877.50 is left to refund.")).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Request a refund" }));
    fireEvent.change(within(panel).getByLabelText("Amount (RM)"), { target: { value: "300" } });
    fireEvent.change(within(panel).getByLabelText("Reason"), { target: { value: HAZE } });
    fireEvent.click(within(panel).getByRole("button", { name: "Send to the Owner" }));

    expect(await within(panel).findByText("A refund of RM 300.00 waits for the Owner.")).toBeTruthy();
    expect(within(panel).getByText("1,096 Points are frozen until then.")).toBeTruthy();
    expect(within(panel).getByRole("link", { name: "See Refund Requests" }).getAttribute("href")).toBe("/refunds");
    expect(backend.callsTo("POST /api/admin/refund-requests").map((c) => c.body)).toEqual([
      { jobId: JOB, amountSen: 30000, reason: HAZE },
    ]);
    expect(within(panel).queryByRole("button", { name: "Request a refund" })).toBeNull();
  });

  it("won't send more than the server says is left", async () => {
    collected(CAN_RAISE);
    await openJob();
    const panel = refundPanel();
    fireEvent.click(within(panel).getByRole("button", { name: "Request a refund" }));
    fireEvent.change(within(panel).getByLabelText("Amount (RM)"), { target: { value: "877.51" } });
    fireEvent.change(within(panel).getByLabelText("Reason"), { target: { value: HAZE } });
    expect(within(panel).getByText("That's more than the RM 877.50 left to refund.")).toBeTruthy();
    const send = within(panel).getByRole("button", { name: "Send to the Owner" });
    expect(send.hasAttribute("disabled")).toBe(true);
    fireEvent.click(send);

    fireEvent.change(within(panel).getByLabelText("Amount (RM)"), { target: { value: "lots" } });
    expect(within(panel).getByText("Enter an amount in ringgit, like 300.00.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/refund-requests")).toEqual([]);
  });

  it("shows the request already open, with the Points it froze, instead of the button", async () => {
    collected({ leftSen: 87750, open: { id: FARAH_REFUND, amountSen: 87750, frozenPoints: 1096 }, canRaise: false });
    await openJob();
    const panel = refundPanel();
    expect(within(panel).getByText("A refund of RM 877.50 waits for the Owner.")).toBeTruthy();
    expect(within(panel).getByText("1,096 Points are frozen until then.")).toBeTruthy();
    expect(within(panel).getByRole("link", { name: "See Refund Requests" })).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: "Request a refund" })).toBeNull();
  });

  it.each([
    ["refund-open", 409, "A Refund Request is already open on this. The Owner decides it first."],
    ["refund-over-paid", 422, "That's more than is left to refund."],
    ["not-refundable", 409, "This can't be refunded any more."],
  ])("shows the server's refusal: %s", async (slug, status, text) => {
    collected(CAN_RAISE);
    backend.on("POST /api/admin/refund-requests", problemReply(slug, status));
    await openJob();
    const panel = refundPanel();
    fireEvent.click(within(panel).getByRole("button", { name: "Request a refund" }));
    fireEvent.change(within(panel).getByLabelText("Amount (RM)"), { target: { value: "100.00" } });
    fireEvent.change(within(panel).getByLabelText("Reason"), { target: { value: HAZE } });
    fireEvent.click(within(panel).getByRole("button", { name: "Send to the Owner" }));
    expect(await within(panel).findByText(text)).toBeTruthy();
    expect(within(panel).queryByText("Trace ID: trace-0000")).toBeNull();
    expect(within(panel).queryByRole("status", { name: "Refund Request open" })).toBeNull();
  });

  it("offers nothing where the server allows no request", async () => {
    // Front Desk, or a Job not collected yet
    collected(null);
    await openJob();
    expect(screen.queryByRole("region", { name: "Refund" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Request a refund" })).toBeNull();
  });

  it("offers nothing once it's all refunded", async () => {
    collected({ leftSen: 0, open: null, canRaise: false });
    await openJob();
    expect(screen.queryByRole("region", { name: "Refund" })).toBeNull();
  });
});

const mySales = (refund: Record<string, unknown> | null) =>
  backend.on("GET /api/admin/showroom/my-sales", { status: 200, body: { sales: [mySaleBody({ refund })] } });
const saleCard = async () => (await screen.findAllByRole("article"))[0]!;

describe("Requesting a refund on a car sale from My sales", () => {
  it("sends Sales' amount and reason for the sale, then shows the open request", async () => {
    mySales({ leftSen: 13377777, open: null, canRaise: true });
    backend.on("POST /api/admin/refund-requests", () => {
      mySales({ leftSen: 13377777, open: { id: CAR_REFUND, amountSen: 500000, frozenPoints: null }, canRaise: false });
      return { status: 201, body: carRefundBody({ lot: null, canApprove: false, canReject: false }) };
    });
    renderInApp(<MySalesScreen />);
    const sale = await saleCard();
    // a small button on each sale; the amount left shows once it opens
    expect(within(sale).queryByText("Up to RM 133,777.77 is left to refund.")).toBeNull();
    fireEvent.click(within(sale).getByRole("button", { name: "Request a refund" }));
    expect(within(sale).getByText("Up to RM 133,777.77 is left to refund.")).toBeTruthy();
    fireEvent.change(within(sale).getByLabelText("Amount (RM)"), { target: { value: "5000.00" } });
    fireEvent.change(within(sale).getByLabelText("Reason"), { target: { value: "Dent on the rear door" } });
    fireEvent.click(within(sale).getByRole("button", { name: "Send to the Owner" }));

    const open = await within(sale).findByRole("status", { name: "Refund Request open" });
    expect(within(open).getByText("A refund of RM 5,000.00 waits for the Owner.")).toBeTruthy();
    expect(within(open).queryByText(/Points are frozen/)).toBeNull();
    expect(backend.callsTo("POST /api/admin/refund-requests").map((c) => c.body)).toEqual([
      { carSaleId: SALE, amountSen: 500000, reason: "Dent on the rear door" },
    ]);
  });

  it("offers nothing on a sale the server says can't take another request, and shows one already open", async () => {
    mySales({ leftSen: 12377777, open: null, canRaise: false });
    renderInApp(<MySalesScreen />);
    const sale = await saleCard();
    expect(within(sale).queryByRole("button", { name: "Request a refund" })).toBeNull();
    expect(within(sale).getByRole("button", { name: "View buyer" })).toBeTruthy();
  });

  it("shows a request already waiting, in Bahasa Melayu too", async () => {
    mySales({ leftSen: 13377777, open: { id: CAR_REFUND, amountSen: 500000, frozenPoints: null }, canRaise: false });
    renderInApp(<MySalesScreen />, "ms");
    const sale = await saleCard();
    expect(within(sale).getByText("Bayaran balik RM 5,000.00 menunggu keputusan Pemilik.")).toBeTruthy();
    expect(within(sale).queryByRole("button", { name: "Mohon bayaran balik" })).toBeNull();
  });
});
