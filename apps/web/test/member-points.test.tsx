// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ClubBackLink } from "@/components/club/nav";
import { PointsScreen } from "@/components/club/points";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { pointsBody } from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  usePathname: () => "/points",
  useSearchParams: () => new URLSearchParams(),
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

const points = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/club/points", { status: 200, body: pointsBody(over) });

beforeEach(() => {
  backend.reset();
  points();
});

describe("the Points page", () => {
  it("leads back Home", () => {
    renderInApp(<ClubBackLink />);
    expect(screen.getByRole("link", { name: /Back to Home/ }).getAttribute("href")).toBe("/");
  });

  it("shows what can be spent now and the balance, both from the server", async () => {
    renderInApp(<PointsScreen />);
    const balance = await screen.findByRole("region", { name: "Ready to spend" });
    expect(within(balance).getByText("1,461")).toBeTruthy();
    expect(within(balance).getByText("Balance: 1,473 Points")).toBeTruthy();
  });

  it("says when each batch of Pending Points becomes available, soonest first", async () => {
    points({
      pendingTotal: 1809,
      pending: [
        { points: 1121, availableAt: "2026-12-19T12:30:00.000Z" },
        { points: 688, availableAt: "2026-12-26T04:00:00.000Z" },
      ],
    });
    renderInApp(<PointsScreen />);
    const pending = await screen.findByRole("region", { name: "Pending" });
    const lines = within(pending).getAllByRole("listitem");
    expect(lines.map((l) => l.textContent)).toEqual([
      "1,121 Points pending, available Sat, 19 Dec 2026",
      "688 Points pending, available Sat, 26 Dec 2026",
    ]);
  });

  it("leaves Pending out when nothing is pending", async () => {
    points({ pendingTotal: 0, pending: [] });
    renderInApp(<PointsScreen />);
    await screen.findByRole("region", { name: "Ready to spend" });
    expect(screen.queryByRole("region", { name: "Pending" })).toBeNull();
  });

  it("shows Points held for a payment and Points frozen by a refund as on hold", async () => {
    points({ onHold: 400, frozen: 1050 });
    renderInApp(<PointsScreen />);
    const held = await screen.findByRole("region", { name: "On hold" });
    expect(within(held).getByText("400 Points on hold for a payment in progress")).toBeTruthy();
    expect(within(held).getByText("1,050 Points on hold while a refund is reviewed")).toBeTruthy();
  });

  it("leaves on hold out when nothing is held or frozen", async () => {
    renderInApp(<PointsScreen />);
    await screen.findByRole("region", { name: "Ready to spend" });
    expect(screen.queryByRole("region", { name: "On hold" })).toBeNull();
  });

  it("warns about Points expiring soon, soonest first", async () => {
    points({
      expiringSoon: [
        { points: 400, expiresAt: "2026-12-20T15:59:59.000Z" },
        { points: 75, expiresAt: "2027-01-03T15:59:59.000Z" },
      ],
    });
    renderInApp(<PointsScreen />);
    const expiring = await screen.findByRole("region", { name: "Expiring soon" });
    expect(
      within(expiring)
        .getAllByRole("listitem")
        .map((l) => l.textContent),
    ).toEqual(["400 Points expire on Sun, 20 Dec 2026", "75 Points expire on Sun, 3 Jan 2027"]);
    expect(within(expiring).getByRole("link", { name: "Spend them" }).getAttribute("href")).toBe("/rewards");
  });

  it("lists the movements newest first, signed, with the server's wording and the issuing Company", async () => {
    renderInApp(<PointsScreen />);
    const history = await screen.findByRole("region", { name: "History" });
    const [earned, spent] = within(history).getAllByRole("listitem");
    expect(within(earned!).getByText("Points from a Job")).toBeTruthy();
    expect(within(earned!).getByText("+1,121")).toBeTruthy();
    expect(within(earned!).getByText(/WG Detailing · Sat, 12 Dec 2026/)).toBeTruthy();
    expect(within(spent!).getByText("Paid toward a Job")).toBeTruthy();
    expect(within(spent!).getByText("−2,000")).toBeTruthy();
  });

  it("marks the movement wording with the Customer's message language", async () => {
    points({
      language: "ms",
      movements: [{ ...pointsBody().movements[0], label: "Mata daripada Job" }],
    });
    renderInApp(<PointsScreen />);
    const label = await screen.findByText("Mata daripada Job");
    expect(label.getAttribute("lang")).toBe("ms");
  });

  it("explains Points Debt and shows the balance below zero", async () => {
    points({ balance: -137, spendable: 0, debt: 137 });
    renderInApp(<PointsScreen />);
    const debt = await screen.findByRole("region", { name: "Points Debt" });
    expect(within(debt).getByText(/^You owe 137 Points\./)).toBeTruthy();
    const balance = screen.getByRole("region", { name: "Ready to spend" });
    expect(within(balance).getByText("0")).toBeTruthy();
    expect(within(balance).getByText("Balance: −137 Points")).toBeTruthy();
  });

  it("leaves Points Debt out when there is none", async () => {
    renderInApp(<PointsScreen />);
    await screen.findByRole("region", { name: "Ready to spend" });
    expect(screen.queryByRole("region", { name: "Points Debt" })).toBeNull();
  });

  it("says when there are no Points yet", async () => {
    points({ balance: 0, spendable: 0, pendingTotal: 0, pending: [], movements: [] });
    renderInApp(<PointsScreen />);
    const history = await screen.findByRole("region", { name: "History" });
    expect(within(history).getByText("No Points yet")).toBeTruthy();
    expect(within(history).queryByRole("list")).toBeNull();
  });

  it("shows a skeleton shaped like the page while loading", async () => {
    let release = () => {};
    backend.on(
      "GET /api/club/points",
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 200, body: pointsBody() });
        }),
    );
    renderInApp(<PointsScreen />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/club/points")).toHaveLength(1));
    release();
    expect(await screen.findByRole("region", { name: "Ready to spend" })).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Loading" })).toBeNull();
  });

  it("reads in 中文", async () => {
    renderInApp(<PointsScreen />, "zh-CN");
    expect(screen.getByRole("heading", { level: 1, name: "积分" })).toBeTruthy();
    const balance = await screen.findByRole("region", { name: "可用积分" });
    expect(within(balance).getByText("余额：1,473 积分")).toBeTruthy();
    const pending = screen.getByRole("region", { name: "待生效" });
    expect(within(pending).getByRole("listitem").textContent).toMatch(/^1,121 积分待生效，.*2026.*起可用$/);
    expect(screen.getByRole("region", { name: "积分记录" })).toBeTruthy();
  });

  it("says the Member can't see this when the server refuses, with nothing to retry", async () => {
    backend.on("GET /api/club/points", problemReply("forbidden", 403));
    renderInApp(<PointsScreen />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("shows the problem in the Member's language with its trace id, and a retry that loads the page", async () => {
    backend.on("GET /api/club/points", problemReply("internal", 500));
    renderInApp(<PointsScreen />, "ms");
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Ada masalah di pihak kami.")).toBeTruthy();
    expect(within(alert).getByText(/trace-0000/)).toBeTruthy();
    points();
    fireEvent.click(within(alert).getByRole("button", { name: "Cuba lagi" }));
    expect(await screen.findByRole("region", { name: "Sedia dibelanjakan" })).toBeTruthy();
  });
});
