// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RefundsScreen } from "@/components/admin/refunds/refunds-screen";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import {
  CAR_REFUND,
  FARAH,
  FARAH_JOB,
  FARAH_LOT,
  FARAH_REFUND,
  OWNER,
  approvedRefundBody,
  carRefundBody,
  myt,
  refundBody,
} from "./support/refunds";
import { renderInApp } from "./support/render";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/refunds",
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

const queue = (refunds: Record<string, unknown>[], nextCursor: string | null = null) =>
  backend.on("GET /api/admin/refund-requests", { status: 200, body: { refunds, nextCursor } });

beforeEach(() => {
  backend.reset();
  queue([refundBody()]);
});

const PASSWORD = "owner-pass-owner-pass";

const waiting = () => screen.findByRole("region", { name: "Waiting for the Owner" });
const lines = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((i) => i.textContent?.replace(/\s+/g, " "));

describe("Refund Requests", () => {
  it("shows an open request with the Customer, amount, reason, who raised it and the frozen Lot", async () => {
    renderInApp(<RefundsScreen owner={false} />);
    const [request] = within(await waiting()).getAllByRole("article");
    expect(within(request!).getByRole("heading", { name: "Farah Aziz" })).toBeTruthy();
    expect(within(request!).getByText("Waiting")).toBeTruthy();
    expect(within(request!).getByText("RM 1,050.00")).toBeTruthy();
    expect(within(request!).getByText("Full refund of RM 1,050.00 paid")).toBeTruthy();
    expect(within(request!).getByRole("link", { name: "Job JF4R4H01" }).getAttribute("href")).toBe(
      `/jobs/${FARAH_JOB}`,
    );
    expect(within(request!).getByText("Coating haze on the bonnet and roof a few days after collection.")).toBeTruthy();
    expect(within(request!).getByText("Raised by Siew Ling, Cheras · Thu, 3 Dec 2026, 15:40")).toBeTruthy();
    expect(within(request!).getByText("1,050 Points frozen until it's decided")).toBeTruthy();
    expect(within(request!).getByText("· Ceramic Coating")).toBeTruthy();
    expect(within(request!).getByRole("link", { name: "Farah Aziz" }).getAttribute("href")).toBe(`/customers/${FARAH}`);
    expect(within(request!).getByText("Gold · 4 visits · 1 earlier refund, RM 98.00")).toBeTruthy();
  });

  it("speaks to the Owner as the one who decides", async () => {
    renderInApp(<RefundsScreen owner />);
    expect(await screen.findByRole("region", { name: "Waiting for you" })).toBeTruthy();
    expect(screen.getByText(/Approve or reject each one with your password/)).toBeTruthy();
  });

  it("gives a role without the full profile the name alone", async () => {
    queue([refundBody({ facts: null })]);
    renderInApp(<RefundsScreen owner={false} />);
    const [request] = within(await waiting()).getAllByRole("article");
    expect(within(request!).getByRole("heading", { name: "Farah Aziz" })).toBeTruthy();
    expect(within(request!).queryByRole("link", { name: "Farah Aziz" })).toBeNull();
  });

  it("approves with the Owner's password and shows the money back and the Points the server moved", async () => {
    backend.on("POST /api/admin/refund-requests/{id}/approve", () => {
      queue([approvedRefundBody()]);
      return { status: 200, body: approvedRefundBody() };
    });
    renderInApp(<RefundsScreen owner={false} />);
    const [request] = within(await waiting()).getAllByRole("article");
    const form = within(request!).getByRole("form", { name: "Decide on Farah Aziz's refund" });
    expect(within(form).getByRole("button", { name: "Approve refund" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: PASSWORD } });
    fireEvent.click(within(form).getByRole("button", { name: "Approve refund" }));

    const box = await screen.findByRole("status", { name: "Refund approved" });
    expect(within(box).getByText("RM 1,050.00 goes back to Farah Aziz.")).toBeTruthy();
    expect(lines(within(box).getByRole("list", { name: "What happened" }))).toEqual([
      "RM 950.00 back by Credit card",
      "RM 100.00 back by DuitNow QR",
      "1,050 Points taken back",
      "400 spent Points returned",
    ]);
    const [call] = backend.callsTo("POST /api/admin/refund-requests/{id}/approve");
    expect(call?.path).toBe(`/api/admin/refund-requests/${FARAH_REFUND}/approve`);
    expect(call?.body).toEqual({ password: PASSWORD });

    const [done] = within(await screen.findByRole("region", { name: "Decided" })).getAllByRole("article");
    expect(within(done!).getByText("Approved")).toBeTruthy();
    expect(within(done!).getByText("Approved by Owner (demo) · Sat, 12 Dec 2026, 09:10")).toBeTruthy();
    expect(lines(within(done!).getByRole("list", { name: "What happened" }))).toHaveLength(4);
    expect(within(done!).queryByRole("form")).toBeNull();
    expect(within(await waiting()).getByText("Nothing is waiting")).toBeTruthy();
  });

  it("says above the buttons what a decision still needs, until it's typed", async () => {
    renderInApp(<RefundsScreen owner={false} />);
    const [request] = within(await waiting()).getAllByRole("article");
    const form = within(request!).getByRole("form", { name: "Decide on Farah Aziz's refund" });
    const approve = within(form).getByRole("button", { name: "Approve refund" });
    const needPassword = within(form).getByText("Type your password to decide.");
    expect(needPassword.compareDocumentPosition(approve) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(form).getByText("Rejecting also needs a reason.")).toBeTruthy();

    fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: PASSWORD } });
    expect(within(form).queryByText("Type your password to decide.")).toBeNull();
    expect(within(form).getByText("Rejecting also needs a reason.")).toBeTruthy();

    fireEvent.change(within(form).getByLabelText("Reason for rejecting"), { target: { value: "Polished out" } });
    expect(within(form).queryByText("Rejecting also needs a reason.")).toBeNull();
  });

  it("rejects with the password and a reason, and says the Points are no longer frozen", async () => {
    const rejected = refundBody({
      status: "rejected",
      decidedBy: { id: OWNER, name: "Owner (demo)" },
      decidedAt: myt("2026-12-12", "09:12"),
      lot: { id: FARAH_LOT, points: 1050, remaining: 1050, status: "available" },
      canApprove: false,
      canReject: false,
    });
    backend.on("POST /api/admin/refund-requests/{id}/reject", () => {
      queue([rejected]);
      return { status: 200, body: rejected };
    });
    renderInApp(<RefundsScreen owner={false} />);
    const [request] = within(await waiting()).getAllByRole("article");
    const reject = within(request!).getByRole("button", { name: "Reject" });
    fireEvent.change(within(request!).getByLabelText("Your password"), { target: { value: PASSWORD } });
    expect(reject.hasAttribute("disabled")).toBe(true);
    fireEvent.change(within(request!).getByLabelText("Reason for rejecting"), {
      target: { value: "Haze polished out under warranty" },
    });
    fireEvent.click(reject);

    const box = await screen.findByRole("status", { name: "Refund rejected" });
    expect(within(box).getByText("Farah Aziz's request for RM 1,050.00 was rejected.")).toBeTruthy();
    expect(within(box).getByText("The Points are no longer frozen.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/refund-requests/{id}/reject").map((c) => c.body)).toEqual([
      { password: PASSWORD, reason: "Haze polished out under warranty" },
    ]);
    expect(backend.callsTo("POST /api/admin/refund-requests/{id}/approve")).toEqual([]);
    const [done] = within(await screen.findByRole("region", { name: "Decided" })).getAllByRole("article");
    expect(within(done!).getByText("Rejected")).toBeTruthy();
    expect(within(done!).getByText("Rejected by Owner (demo) · Sat, 12 Dec 2026, 09:12")).toBeTruthy();
    expect(within(done!).queryByText(/frozen until/)).toBeNull();
  });

  it("keeps the request open when the password is wrong or someone decided it first", async () => {
    backend.on("POST /api/admin/refund-requests/{id}/approve", problemReply("wrong-password", 403));
    renderInApp(<RefundsScreen owner={false} />);
    const [request] = within(await waiting()).getAllByRole("article");
    const form = within(request!).getByRole("form", { name: "Decide on Farah Aziz's refund" });
    fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: "wrong-wrong-wrong" } });
    fireEvent.click(within(form).getByRole("button", { name: "Approve refund" }));
    expect(await within(form).findByText("That isn't your password. Nothing changed.")).toBeTruthy();
    expect(within(form).queryByText("Trace ID: trace-0000")).toBeNull();
    expect(within(request!).getByText("Waiting")).toBeTruthy();

    backend.on("POST /api/admin/refund-requests/{id}/approve", problemReply("request-closed", 409));
    fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: PASSWORD } });
    fireEvent.click(within(form).getByRole("button", { name: "Approve refund" }));
    expect(
      await within(form).findByText("This request was already decided. The list shows what happened."),
    ).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Refund approved" })).toBeNull();
  });

  it("reads an old rejected request as decided while a newer one on the same Job freezes the Lot again", async () => {
    const frozenAgain = { id: FARAH_LOT, points: 1050, remaining: 1050, status: "frozen" };
    queue([
      refundBody({ id: CAR_REFUND, amountSen: 20000, isFull: false, lot: frozenAgain }),
      refundBody({
        status: "rejected",
        decidedBy: { id: OWNER, name: "Owner (demo)" },
        decidedAt: myt("2026-12-05", "10:00"),
        lot: frozenAgain,
        canApprove: false,
        canReject: false,
      }),
    ]);
    renderInApp(<RefundsScreen owner={false} />);
    const [open] = within(await waiting()).getAllByRole("article");
    expect(within(open!).getByText("1,050 Points frozen until it's decided")).toBeTruthy();
    const [old] = within(screen.getByRole("region", { name: "Decided" })).getAllByRole("article");
    expect(within(old!).getByText("Rejected")).toBeTruthy();
    expect(within(old!).queryByText(/frozen until/)).toBeNull();
    expect(within(old!).getByText("The Points are no longer frozen.")).toBeTruthy();
  });

  it("shows a Branch Manager or Sales the requests the server lets them see, with nothing to decide", async () => {
    queue([
      refundBody({ canApprove: false, canReject: false }),
      carRefundBody({ canApprove: false, canReject: false }),
    ]);
    renderInApp(<RefundsScreen owner={false} />);
    const [onJob, onCar] = within(await waiting()).getAllByRole("article");
    expect(within(onJob!).queryByRole("form")).toBeNull();
    expect(within(onJob!).queryByLabelText("Your password")).toBeNull();

    expect(within(onCar!).getByRole("heading", { name: "Tan Mei Ling" })).toBeTruthy();
    expect(within(onCar!).getByText("RM 5,000.00")).toBeTruthy();
    expect(within(onCar!).getByText("Partial refund of RM 168,800.00 paid")).toBeTruthy();
    expect(within(onCar!).getByText("2021 Mercedes-Benz C200 Avantgarde")).toBeTruthy();
    expect(within(onCar!).queryByRole("link", { name: /^Job/ })).toBeNull();
    expect(within(onCar!).getByText("Raised by Marcus · Thu, 10 Dec 2026, 11:00")).toBeTruthy();
    expect(within(onCar!).queryByText(/frozen/)).toBeNull();
    expect(within(onCar!).queryByRole("form")).toBeNull();
  });

  it("offers only Reject when the server allows only that", async () => {
    queue([refundBody({ canApprove: false })]);
    renderInApp(<RefundsScreen owner={false} />);
    const [request] = within(await waiting()).getAllByRole("article");
    expect(
      within(request!)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Reject"]);
  });

  it("says when there are no Refund Requests", async () => {
    queue([]);
    renderInApp(<RefundsScreen owner={false} />);
    expect(await screen.findByText("No Refund Requests yet")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Waiting for the Owner" })).toBeNull();
  });

  it("loads older requests a page at a time", async () => {
    backend.on("GET /api/admin/refund-requests", (call) =>
      call.query.get("cursor") === "page-2"
        ? { status: 200, body: { refunds: [approvedRefundBody({ id: CAR_REFUND })], nextCursor: null } }
        : { status: 200, body: { refunds: [refundBody()], nextCursor: "page-2" } },
    );
    renderInApp(<RefundsScreen owner={false} />);
    await waiting();
    fireEvent.click(screen.getByRole("button", { name: "Load older requests" }));
    const decided = await screen.findByRole("region", { name: "Decided" });
    expect(within(decided).getAllByRole("article")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Load older requests" })).toBeNull();
  });

  it("shows a skeleton while loading, and a retry with the trace id when loading fails", async () => {
    backend.on("GET /api/admin/refund-requests", problemReply("internal", 500));
    renderInApp(<RefundsScreen owner={false} />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText("Trace ID: trace-0000")).toBeTruthy();
    queue([refundBody()]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await waiting()).toBeTruthy();
  });

  it("refuses a role that never sees Refund Requests", async () => {
    backend.on("GET /api/admin/refund-requests", problemReply("forbidden", 403));
    renderInApp(<RefundsScreen owner={false} />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
  });

  it("reads in Chinese too", async () => {
    queue([refundBody(), approvedRefundBody({ id: CAR_REFUND })]);
    renderInApp(<RefundsScreen owner={false} />, "zh-CN");
    const [request] = within(await screen.findByRole("region", { name: "等待老板处理" })).getAllByRole("article");
    expect(within(request!).getByText("全额退款，已付 RM 1,050.00")).toBeTruthy();
    expect(within(request!).getByText("1,050 积分已冻结，等待决定")).toBeTruthy();
    expect(within(request!).getByRole("button", { name: "批准退款" })).toBeTruthy();
    const [done] = within(screen.getByRole("region", { name: "已决定" })).getAllByRole("article");
    expect(lines(within(done!).getByRole("list", { name: "处理结果" }))).toEqual([
      "RM 950.00 退回至信用卡",
      "RM 100.00 退回至DuitNow QR",
      "扣回 1,050 积分",
      "退还已使用的 400 积分",
    ]);
  });
});
