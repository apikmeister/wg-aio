// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AdjustmentsScreen } from "@/components/admin/adjustments/adjustments-screen";
import { ADJUSTMENT, OTHER_ADJUSTMENT, OWNER, WONG, adjustmentBody, myt } from "./support/accountability";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/adjustments",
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

const PASSWORD = "owner-pass-owner-pass";

const queue = (adjustments: Record<string, unknown>[], nextCursor: string | null = null) =>
  backend.on("GET /api/admin/adjustments", { status: 200, body: { adjustments, nextCursor } });

beforeEach(() => {
  backend.reset();
  queue([adjustmentBody()]);
});

const waiting = () => screen.findByRole("region", { name: "Waiting for the Owner" });

describe("Adjustment Requests", () => {
  it("shows a waiting request with the Customer, amount, category, reason, requester and Branch", async () => {
    renderInApp(<AdjustmentsScreen owner={false} />);
    const [request] = within(await waiting()).getAllByRole("article");
    expect(within(request!).getByRole("heading", { name: "Wong Kar Mun" })).toBeTruthy();
    expect(within(request!).getByRole("link", { name: "Wong Kar Mun" }).getAttribute("href")).toBe(
      `/customers/${WONG}`,
    );
    expect(within(request!).getByText("Gold · 4 visits · no earlier refunds")).toBeTruthy();
    expect(within(request!).getByText("+800 Points")).toBeTruthy();
    expect(within(request!).getByText("Compensation")).toBeTruthy();
    expect(
      within(request!).getByText("Car came back with the rear left door panel missed. Customer had to return."),
    ).toBeTruthy();
    expect(within(request!).getByText("Asked by Siew Ling, Cheras · Fri, 11 Dec 2026, 17:20")).toBeTruthy();
    expect(within(request!).getByText("Waiting")).toBeTruthy();
  });

  it("approves with the Owner's password, and the request moves to the decided ones", async () => {
    backend.on("POST /api/admin/adjustments/{id}/decide", () => {
      const approved = adjustmentBody({
        status: "applied",
        decidedBy: { id: OWNER, name: "Owner (demo)" },
        decidedAt: myt("2026-12-12", "09:05"),
        canApprove: false,
        canReject: false,
      });
      queue([approved]);
      return { status: 200, body: approved };
    });
    renderInApp(<AdjustmentsScreen owner={false} />);
    const [request] = within(await waiting()).getAllByRole("article");
    const form = within(request!).getByRole("form", { name: "Decide on Wong Kar Mun's request" });
    fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: PASSWORD } });
    fireEvent.click(within(form).getByRole("button", { name: "Approve" }));

    const box = await screen.findByRole("status", { name: "Approved" });
    expect(within(box).getByText("Approved +800 Points for Wong Kar Mun.")).toBeTruthy();
    const [call] = backend.callsTo("POST /api/admin/adjustments/{id}/decide");
    expect(call?.path).toBe(`/api/admin/adjustments/${ADJUSTMENT}/decide`);
    expect(call?.body).toEqual({ decision: "approve", password: PASSWORD, qualifying: false });

    const decided = await screen.findByRole("region", { name: "Decided" });
    const [done] = within(decided).getAllByRole("article");
    expect(within(done!).getByText("Approved")).toBeTruthy();
    expect(within(done!).getByText("Approved by Owner (demo) · Sat, 12 Dec 2026, 09:05")).toBeTruthy();
    expect(within(done!).queryByRole("form")).toBeNull();
    expect(
      within(screen.getByRole("region", { name: "Waiting for the Owner" })).getByText("Nothing is waiting"),
    ).toBeTruthy();
  });

  it("says above the buttons that deciding needs the password, until it's typed", async () => {
    renderInApp(<AdjustmentsScreen owner={false} />);
    const [request] = within(await waiting()).getAllByRole("article");
    const form = within(request!).getByRole("form", { name: "Decide on Wong Kar Mun's request" });
    const approve = within(form).getByRole("button", { name: "Approve" });
    const needPassword = within(form).getByText("Type your password to decide.");
    expect(needPassword.compareDocumentPosition(approve) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: PASSWORD } });
    expect(within(form).queryByText("Type your password to decide.")).toBeNull();
  });

  it("keeps the request waiting when the password is wrong", async () => {
    backend.on("POST /api/admin/adjustments/{id}/decide", problemReply("wrong-password", 403));
    renderInApp(<AdjustmentsScreen owner={false} />);
    const [request] = within(await waiting()).getAllByRole("article");
    const form = within(request!).getByRole("form", { name: "Decide on Wong Kar Mun's request" });
    fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: "wrong-wrong-wrong" } });
    fireEvent.click(within(form).getByRole("button", { name: "Approve" }));

    expect(await within(form).findByText("That isn't your password. Nothing changed.")).toBeTruthy();
    expect(within(form).queryByText("Trace ID: trace-0000")).toBeNull();
    expect(within(request!).getByText("Waiting")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Decided" })).toBeNull();
  });

  it("rejects with the password, and the rejected request stays in the list", async () => {
    backend.on("POST /api/admin/adjustments/{id}/decide", () => {
      const rejected = adjustmentBody({
        status: "rejected",
        decidedBy: { id: OWNER, name: "Owner (demo)" },
        decidedAt: myt("2026-12-12", "09:06"),
        canApprove: false,
        canReject: false,
      });
      queue([rejected]);
      return { status: 200, body: rejected };
    });
    renderInApp(<AdjustmentsScreen owner={false} />);
    const [request] = within(await waiting()).getAllByRole("article");
    fireEvent.change(within(request!).getByLabelText("Your password"), { target: { value: PASSWORD } });
    fireEvent.click(within(request!).getByRole("button", { name: "Reject" }));

    const rejectedBox = await screen.findByRole("status", { name: "Rejected" });
    expect(within(rejectedBox).getByText("Rejected +800 Points for Wong Kar Mun.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/adjustments/{id}/decide").map((c) => c.body)).toEqual([
      { decision: "reject", password: PASSWORD },
    ]);
    const [done] = within(await screen.findByRole("region", { name: "Decided" })).getAllByRole("article");
    expect(within(done!).getByText("Rejected")).toBeTruthy();
    expect(within(done!).getByText("Rejected by Owner (demo) · Sat, 12 Dec 2026, 09:06")).toBeTruthy();
  });

  it("can count the Points toward Tier when the Owner approves", async () => {
    backend.on("POST /api/admin/adjustments/{id}/decide", { status: 200, body: adjustmentBody({ status: "applied" }) });
    renderInApp(<AdjustmentsScreen owner={false} />);
    const [request] = within(await waiting()).getAllByRole("article");
    fireEvent.click(within(request!).getByRole("checkbox", { name: "Counts toward Tier" }));
    fireEvent.change(within(request!).getByLabelText("Your password"), { target: { value: PASSWORD } });
    fireEvent.click(within(request!).getByRole("button", { name: "Approve" }));
    await screen.findByText("Approved +800 Points for Wong Kar Mun.");
    expect(backend.callsTo("POST /api/admin/adjustments/{id}/decide")[0]?.body).toEqual({
      decision: "approve",
      password: PASSWORD,
      qualifying: true,
    });
  });

  it("offers only what the server allows: Reject alone for the Owner's own Customer, nothing to a Branch Manager", async () => {
    queue([
      adjustmentBody({ canApprove: false }),
      adjustmentBody({
        id: OTHER_ADJUSTMENT,
        points: -600,
        category: "correction",
        canApprove: false,
        canReject: false,
      }),
    ]);
    renderInApp(<AdjustmentsScreen owner={false} />);
    const [own, raised] = within(await waiting()).getAllByRole("article");
    expect(
      within(own!)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Reject"]);
    expect(within(own!).queryByRole("checkbox")).toBeNull();
    expect(within(raised!).getByText("−600 Points")).toBeTruthy();
    expect(within(raised!).getByText("Correction")).toBeTruthy();
    expect(within(raised!).queryByRole("form")).toBeNull();
  });

  it("says when nothing is waiting or has been asked for", async () => {
    queue([]);
    renderInApp(<AdjustmentsScreen owner={false} />);
    expect(await screen.findByText("No Adjustment Requests yet")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Waiting for the Owner" })).toBeNull();
  });

  it("loads older requests a page at a time", async () => {
    backend.on("GET /api/admin/adjustments", (call) =>
      call.query.get("cursor") === "page-2"
        ? {
            status: 200,
            body: {
              adjustments: [
                adjustmentBody({ id: OTHER_ADJUSTMENT, status: "rejected", canApprove: false, canReject: false }),
              ],
              nextCursor: null,
            },
          }
        : { status: 200, body: { adjustments: [adjustmentBody()], nextCursor: "page-2" } },
    );
    renderInApp(<AdjustmentsScreen owner={false} />);
    await waiting();
    fireEvent.click(screen.getByRole("button", { name: "Load older requests" }));
    const decided = await screen.findByRole("region", { name: "Decided" });
    expect(within(decided).getAllByRole("article")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Load older requests" })).toBeNull();
  });

  it("shows a skeleton while loading, and a retry when loading fails", async () => {
    backend.on("GET /api/admin/adjustments", problemReply("internal", 500));
    renderInApp(<AdjustmentsScreen owner={false} />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText("Trace ID: trace-0000")).toBeTruthy();
    queue([adjustmentBody()]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await waiting()).toBeTruthy();
  });

  it("refuses a role that never sees Adjustment Requests", async () => {
    backend.on("GET /api/admin/adjustments", problemReply("forbidden", 403));
    renderInApp(<AdjustmentsScreen owner={false} />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
  });

  it.each([
    ["ms", "Menunggu Pemilik", "Pampasan", "Luluskan"],
    ["zh-CN", "等待老板处理", "补偿", "批准"],
  ] as const)("reads in %s too", async (locale, region, category, approve) => {
    renderInApp(<AdjustmentsScreen owner={false} />, locale);
    const [request] = within(await screen.findByRole("region", { name: region })).getAllByRole("article");
    expect(within(request!).getByText(category)).toBeTruthy();
    expect(within(request!).getByRole("button", { name: approve })).toBeTruthy();
  });
});
