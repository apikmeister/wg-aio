// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CustomerProfileScreen } from "@/components/admin/customers/profile-screen";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { adjustmentBody } from "./support/accountability";
import {
  MANAGER_CAN,
  NURUL,
  OWNER_CAN,
  RAJESH,
  RETURNED_LOT,
  SIEW_LING,
  VOUCHER,
  mergePreviewBody,
  myt,
  profileBody,
  searchItem,
} from "./support/customers";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => `/customers/${RAJESH}`,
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

const PASSWORD = "owner-pass-owner-pass";

const profile = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/admin/customers/{id}", { status: 200, body: profileBody(over) });
// opens the profile with the folded actions showing
const open = async (over: Record<string, unknown> = { can: OWNER_CAN }) => {
  profile(over);
  renderInApp(<CustomerProfileScreen id={RAJESH} />);
  await screen.findByRole("heading", { level: 1, name: "Rajesh Kumar" });
  const more = screen.queryByRole("button", { name: "More actions" });
  if (more) fireEvent.click(more);
};
const region = (name: string) => screen.getByRole("region", { name });

describe("Customer profile actions", { timeout: 20_000 }, () => {
  it("offers only what the server's can allows", async () => {
    await open({ can: { adjust: false, merge: false, inviteBlack: false, cancelVoucher: false } });
    for (const name of ["Adjustment Request", "Customer Merge", "Black Tier invite"]) {
      expect(screen.queryByRole("region", { name })).toBeNull();
    }
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel RM20 off a wash" })).toBeNull();
  });

  it("folds Adjustment, Black invite and Merge under More actions", async () => {
    profile({ can: OWNER_CAN });
    renderInApp(<CustomerProfileScreen id={RAJESH} />);
    const more = await screen.findByRole("button", { name: "More actions" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    for (const name of ["Adjustment Request", "Customer Merge", "Black Tier invite"]) {
      expect(screen.queryByRole("region", { name })).toBeNull();
    }
    fireEvent.click(more);
    for (const name of ["Adjustment Request", "Customer Merge", "Black Tier invite"]) {
      expect(region(name)).toBeTruthy();
    }
  });

  it("offers every action when the server allows them, and cancelling only an active Voucher", async () => {
    await open();
    for (const name of ["Adjustment Request", "Customer Merge", "Black Tier invite"]) {
      expect(region(name)).toBeTruthy();
    }
    expect(
      within(region("Vouchers"))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Cancel RM20 off a wash"]);
  });

  describe("Customer Merge", () => {
    const pickNurul = async () => {
      backend.on("GET /api/admin/customers", {
        status: 200,
        body: { customers: [searchItem(), searchItem({ id: NURUL, name: "Nurul Huda", phone: "+60 11-•••• 1003" })] },
      });
      const merge = region("Customer Merge");
      fireEvent.change(within(merge).getByRole("searchbox", { name: "Find the other record" }), {
        target: { value: "Nurul" },
      });
      fireEvent.click(within(merge).getByRole("button", { name: "Search" }));
      fireEvent.click(await within(merge).findByRole("button", { name: "Merge Nurul Huda into this one" }));
      return merge;
    };

    it("previews what moves, warns, takes the password, then shows what was merged", async () => {
      await open();
      backend.on("GET /api/admin/customers/merge-preview", {
        status: 200,
        body: mergePreviewBody({ moves: { ...mergePreviewBody().moves, login: "move_other", emailMoves: true } }),
      });
      backend.on("POST /api/admin/customers/merge", {
        status: 200,
        body: { survivorId: RAJESH, otherId: NURUL, moved: mergePreviewBody().moves },
      });
      const merge = await pickNurul();

      const preview = await within(merge).findByRole("region", { name: "What moves to Rajesh Kumar" });
      const [asked] = backend.callsTo("GET /api/admin/customers/merge-preview");
      expect(Object.fromEntries(asked!.query)).toEqual({ survivorId: RAJESH, otherId: NURUL });
      expect(within(preview).getByText("Rajesh Kumar · +60 11-•••• 1004 · Silver")).toBeTruthy();
      expect(within(preview).getByText("Nurul Huda · +60 11-•••• 1003 · Silver")).toBeTruthy();
      const facts = Object.fromEntries(
        within(preview)
          .getAllByRole("term")
          .map((term) => [term.textContent, term.nextElementSibling?.textContent]),
      );
      expect(facts).toMatchObject({ Vehicles: "1", Jobs: "1", "Open Points Lots": "1", "Spendable Points": "350" });
      expect(
        within(preview).getByText("Nurul Huda's Login moves to Rajesh Kumar, so they can still sign in."),
      ).toBeTruthy();
      expect(within(preview).getByText("Its email moves to Rajesh Kumar's Login.")).toBeTruthy();

      expect(within(merge).getByText("This can't be undone")).toBeTruthy();
      expect(
        within(merge).getByText(
          "Nurul Huda is merged into Rajesh Kumar for good. Its Points, Vehicles and history move across, and Nurul Huda points to Rajesh Kumar from then on.",
        ),
      ).toBeTruthy();
      fireEvent.change(within(merge).getByLabelText("Your password"), { target: { value: PASSWORD } });
      profile({ can: OWNER_CAN, garage: [...profileBody().garage, { ...profileBody().garage[0], id: NURUL }] });
      fireEvent.click(within(merge).getByRole("button", { name: "Merge the records" }));

      const done = await screen.findByRole("status", { name: "Records merged" });
      expect(within(done).getByText("Nurul Huda is now part of Rajesh Kumar.")).toBeTruthy();
      expect(backend.callsTo("POST /api/admin/customers/merge")[0]?.body).toEqual({
        survivorId: RAJESH,
        otherId: NURUL,
        password: PASSWORD,
        confirmed: true,
      });
      await waitFor(() => expect(within(region("Garage")).getAllByRole("listitem")).toHaveLength(2));
    });

    it("lists what blocks a merge in the preview, with no way to confirm it", async () => {
      await open();
      backend.on("GET /api/admin/customers/merge-preview", {
        status: 200,
        body: mergePreviewBody({
          blockers: [
            { reason: "points_on_hold", customerId: NURUL },
            { reason: "refund_open", customerId: RAJESH },
          ],
        }),
      });
      const merge = await pickNurul();
      expect(await within(merge).findByText("This merge is blocked")).toBeTruthy();
      expect(within(merge).getByText("Nurul Huda has Points on hold for a payment in progress.")).toBeTruthy();
      expect(within(merge).getByText("Rajesh Kumar has an open Refund Request.")).toBeTruthy();
      expect(within(merge).queryByLabelText("Your password")).toBeNull();
      expect(within(merge).queryByRole("button", { name: "Merge the records" })).toBeNull();
    });

    it("keeps both records when the password is wrong", async () => {
      await open();
      backend.on("GET /api/admin/customers/merge-preview", { status: 200, body: mergePreviewBody() });
      backend.on("POST /api/admin/customers/merge", problemReply("wrong-password", 403));
      const merge = await pickNurul();
      fireEvent.change(await within(merge).findByLabelText("Your password"), { target: { value: "wrong-wrong" } });
      fireEvent.click(within(merge).getByRole("button", { name: "Merge the records" }));
      expect(await within(merge).findByText("That isn't your password. Nothing changed.")).toBeTruthy();
      expect(within(merge).getByText("Trace ID: trace-0000")).toBeTruthy();
      expect(screen.queryByRole("status", { name: "Records merged" })).toBeNull();
    });

    it("shows the blockers the server names when the merge is refused", async () => {
      await open();
      backend.on("GET /api/admin/customers/merge-preview", { status: 200, body: mergePreviewBody() });
      backend.on(
        "POST /api/admin/customers/merge",
        problemReply("merge-blocked", 409, { blockers: [{ reason: "already_merged", customerId: NURUL }] }),
      );
      const merge = await pickNurul();
      fireEvent.change(await within(merge).findByLabelText("Your password"), { target: { value: PASSWORD } });
      fireEvent.click(within(merge).getByRole("button", { name: "Merge the records" }));
      expect(await within(merge).findByText("This merge is blocked")).toBeTruthy();
      expect(within(merge).getByText("Nurul Huda was already merged into another record.")).toBeTruthy();
      expect(within(merge).queryByRole("button", { name: "Merge the records" })).toBeNull();
    });
  });

  it("invites to Black and shows how long it's held, as the server says", async () => {
    await open();
    backend.on("POST /api/admin/customers/{id}/black-invite", {
      status: 200,
      body: { tier: "black", heldUntil: myt("2027-12-12", "10:00") },
    });
    fireEvent.click(within(region("Black Tier invite")).getByRole("button", { name: "Invite to Black" }));
    const done = await screen.findByRole("status", { name: "Invited to Black" });
    expect(within(done).getByText("Black until Sun, 12 Dec 2027.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/customers/{id}/black-invite")[0]?.path).toBe(
      `/api/admin/customers/${RAJESH}/black-invite`,
    );
  });

  describe("cancelling a Voucher", () => {
    const fillPin = (pin: string) => {
      const vouchers = region("Vouchers");
      fireEvent.click(within(vouchers).getByRole("button", { name: "Cancel RM20 off a wash" }));
      const form = within(vouchers).getByRole("form", { name: "Cancel this Voucher" });
      fireEvent.click(within(form).getByRole("radio", { name: "Siew Ling" }));
      fireEvent.change(within(form).getByLabelText("Manager PIN"), { target: { value: pin } });
      fireEvent.change(within(form).getByLabelText("Reason"), { target: { value: "Customer changed their mind" } });
      fireEvent.click(within(form).getByRole("button", { name: "Cancel the Voucher" }));
      return form;
    };

    it("takes the manager, PIN and reason, then shows the Points returned and any Debt repaid", async () => {
      await open();
      backend.on("POST /api/admin/vouchers/{id}/cancel", {
        status: 200,
        body: {
          voucher: { id: VOUCHER, status: "cancelled" },
          returnedLot: {
            id: RETURNED_LOT,
            points: 380,
            debtRepaid: 120,
            expiresAt: myt("2027-03-12", "10:00"),
            qualifying: false,
          },
        },
      });
      fillPin("111111");

      const done = await screen.findByRole("status", { name: "Voucher cancelled" });
      expect(
        within(done).getByText("380 Points came back as a new Points Lot, expiring Fri, 12 Mar 2027."),
      ).toBeTruthy();
      expect(within(done).getByText("They don't count toward Tier.")).toBeTruthy();
      expect(within(done).getByText("120 Points went to paying off Points Debt.")).toBeTruthy();
      const [call] = backend.callsTo("POST /api/admin/vouchers/{id}/cancel");
      expect(call?.path).toBe(`/api/admin/vouchers/${VOUCHER}/cancel`);
      expect(call?.body).toEqual({ approverLoginId: SIEW_LING, pin: "111111", reason: "Customer changed their mind" });
    });

    it("says how many tries are left after a wrong PIN", async () => {
      await open();
      backend.on("POST /api/admin/vouchers/{id}/cancel", problemReply("wrong-pin", 403, { attemptsLeft: 4 }));
      const form = fillPin("222222");
      expect(await within(form).findByText("Wrong PIN. 4 tries left.")).toBeTruthy();
      expect(screen.queryByRole("status", { name: "Voucher cancelled" })).toBeNull();
    });
  });

  describe("Adjustment Request", () => {
    const raise = (points: string, category: string) => {
      const panel = region("Adjustment Request");
      fireEvent.change(within(panel).getByLabelText("Points"), { target: { value: points } });
      fireEvent.click(within(panel).getByRole("radio", { name: category }));
      fireEvent.change(within(panel).getByLabelText("Reason"), { target: { value: "Missed the panel" } });
      fireEvent.click(within(panel).getByRole("button", { name: "Send" }));
      return panel;
    };
    const view = (over: Record<string, unknown>) => ({
      status: 201,
      body: adjustmentBody({ customer: { id: RAJESH, name: "Rajesh Kumar" }, ...over }),
    });

    it("applies a Branch Manager's small one now, with no say over Tier", async () => {
      await open({ can: MANAGER_CAN });
      backend.on("POST /api/admin/adjustments", view({ points: -200, category: "correction", status: "applied" }));
      expect(within(region("Adjustment Request")).queryByRole("checkbox")).toBeNull();
      raise("-200", "Correction");
      const done = await screen.findByRole("status", { name: "Points adjusted" });
      expect(within(done).getByText("−200 Points applied.")).toBeTruthy();
      expect(backend.callsTo("POST /api/admin/adjustments")[0]?.body).toEqual({
        customerId: RAJESH,
        points: -200,
        category: "correction",
        reason: "Missed the panel",
      });
    });

    it("sends a Branch Manager's larger one to the Owner", async () => {
      await open({ can: MANAGER_CAN });
      backend.on("POST /api/admin/adjustments", view({ points: 800, status: "pending" }));
      raise("800", "Compensation");
      const done = await screen.findByRole("status", { name: "Sent to the Owner" });
      expect(within(done).getByText("+800 Points waits for the Owner's approval.")).toBeTruthy();
    });

    it("asks for the password when the server wants it, and sends it with the request", async () => {
      await open();
      backend.on("POST /api/admin/adjustments", (call) =>
        (call.body as { password?: string }).password === PASSWORD
          ? view({ points: 800, status: "applied" })
          : problemReply("reauth-required", 403),
      );
      const panel = raise("800", "Goodwill");
      fireEvent.change(await within(panel).findByLabelText("Your password"), { target: { value: PASSWORD } });
      fireEvent.click(within(panel).getByRole("button", { name: "Send" }));
      expect(await screen.findByRole("status", { name: "Points adjusted" })).toBeTruthy();
      expect(backend.callsTo("POST /api/admin/adjustments").map((c) => c.body)).toEqual([
        { customerId: RAJESH, points: 800, category: "goodwill", reason: "Missed the panel", qualifying: false },
        {
          customerId: RAJESH,
          points: 800,
          category: "goodwill",
          reason: "Missed the panel",
          qualifying: false,
          password: PASSWORD,
        },
      ]);
    });

    it("lets the Owner count it toward Tier when the server allows it", async () => {
      await open();
      backend.on("POST /api/admin/adjustments", view({ points: 300, category: "goodwill", status: "applied" }));
      fireEvent.click(within(region("Adjustment Request")).getByRole("checkbox", { name: "Counts toward Tier" }));
      raise("300", "Goodwill");
      expect(await screen.findByRole("status", { name: "Points adjusted" })).toBeTruthy();
      expect(backend.callsTo("POST /api/admin/adjustments")[0]?.body).toEqual({
        customerId: RAJESH,
        points: 300,
        category: "goodwill",
        reason: "Missed the panel",
        qualifying: true,
      });
    });
  });
});
