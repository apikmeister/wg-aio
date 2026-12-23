// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ClubBackLink } from "@/components/club/nav";
import { PointsScreen } from "@/components/club/points";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { pointsBody, tierBody } from "./support/club";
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

const tier = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/club/tier", { status: 200, body: tierBody({ moment: null, ...over }) });

beforeEach(() => {
  backend.reset();
  points();
  tier();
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

  it("says when the soonest Points expire, with a way to spend them", async () => {
    points({
      expiringSoon: [
        { points: 400, expiresAt: "2026-12-20T15:59:59.000Z" },
        { points: 75, expiresAt: "2027-01-03T15:59:59.000Z" },
      ],
    });
    renderInApp(<PointsScreen />);
    const balance = await screen.findByRole("region", { name: "Ready to spend" });
    expect(within(balance).getByText(/400 Points expire on Sun, 20 Dec 2026/)).toBeTruthy();
    expect(within(balance).queryByText(/75 Points/)).toBeNull();
    expect(within(balance).getByRole("link", { name: "Spend them" }).getAttribute("href")).toBe("/rewards");
  });

  it("has no expiry line when nothing expires soon", async () => {
    renderInApp(<PointsScreen />);
    const balance = await screen.findByRole("region", { name: "Ready to spend" });
    expect(within(balance).queryByText(/expire/)).toBeNull();
    expect(within(balance).queryByRole("link", { name: "Spend them" })).toBeNull();
  });

  it("has one main action on the whole page: spending on Rewards", async () => {
    points({ expiringSoon: [{ points: 400, expiresAt: "2026-12-20T15:59:59.000Z" }] });
    const { container } = renderInApp(<PointsScreen />);
    const balance = await screen.findByRole("region", { name: "Ready to spend" });
    const main = within(balance).getByRole("link", { name: "Spend on Rewards" });
    expect(main.getAttribute("href")).toBe("/rewards");
    expect([...container.querySelectorAll(".button--primary")]).toEqual([main]);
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

  it("shows the full balance only when it differs from what can be spent", async () => {
    points({ balance: 1240, spendable: 1240, pendingTotal: 0, pending: [] });
    renderInApp(<PointsScreen />);
    const balance = await screen.findByRole("region", { name: "Ready to spend" });
    expect(within(balance).getByText("1,240")).toBeTruthy();
    expect(within(balance).queryByText(/^Balance/)).toBeNull();
    expect(within(balance).queryByRole("list")).toBeNull();
  });

  it("shows the Pending total the server sends, on its own", async () => {
    points({ balance: 1461, spendable: 1461, pendingTotal: 1809 });
    renderInApp(<PointsScreen />);
    const balance = await screen.findByRole("region", { name: "Ready to spend" });
    const chips = within(balance).getAllByRole("listitem");
    expect(chips.map((c) => c.textContent)).toEqual(["1,809 pending"]);
  });

  it("shows Points held for a payment apart from Points held for a refund", async () => {
    points({ balance: 1461, spendable: 1461, pendingTotal: 0, pending: [], onHold: 400, frozen: 1050 });
    renderInApp(<PointsScreen />);
    const balance = await screen.findByRole("region", { name: "Ready to spend" });
    const chips = within(balance).getAllByRole("listitem");
    expect(chips.map((c) => c.textContent)).toEqual(["400 on hold", "1,050 held for a refund"]);
  });

  it("shows only the kind of hold that applies", async () => {
    points({ balance: 1461, spendable: 1461, pendingTotal: 0, pending: [], onHold: 0, frozen: 1050 });
    renderInApp(<PointsScreen />);
    const balance = await screen.findByRole("region", { name: "Ready to spend" });
    const chips = within(balance).getAllByRole("listitem");
    expect(chips.map((c) => c.textContent)).toEqual(["1,050 held for a refund"]);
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

  it("shows the Tier and the progress to the next one as the server counts them, in a card that opens /tier", async () => {
    renderInApp(<PointsScreen />);
    const card = await screen.findByRole("region", { name: "Your Tier" });
    expect(await within(card).findByText("Platinum")).toBeTruthy();
    expect(within(card).getByText("10,261 Qualifying Points in the last 12 months")).toBeTruthy();
    const progress = within(card).getByRole("progressbar", { name: "Progress to Black" });
    expect(progress.getAttribute("aria-valuenow")).toBe("10261");
    expect(progress.getAttribute("aria-valuemax")).toBe("25000");
    expect(within(card).getByText("14,733 more Qualifying Points to Black")).toBeTruthy();
    expect(within(card).queryByText(/Held by invitation/)).toBeNull();
    const links = within(card).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/tier"]);
    expect(links[0]!.getAttribute("aria-label")).toBe("Tier and benefits");
  });

  it("says when the Member is at the top Tier, and until when it's held", async () => {
    tier({ tier: "black", qualifying: 24113, next: null, heldUntil: "2027-02-28T16:00:00.000Z" });
    renderInApp(<PointsScreen />);
    const card = await screen.findByRole("region", { name: "Your Tier" });
    expect(await within(card).findByText("Black")).toBeTruthy();
    expect(within(card).getByText("Held by invitation until Mon, 1 Mar 2027")).toBeTruthy();
    expect(within(card).getByText("You're at the top Tier.")).toBeTruthy();
    expect(within(card).queryByRole("progressbar")).toBeNull();
  });

  it("still opens /tier when the Tier can't be loaded", async () => {
    backend.on("GET /api/club/tier", problemReply("internal", 500));
    renderInApp(<PointsScreen />);
    const card = await screen.findByRole("region", { name: "Your Tier" });
    await waitFor(() => expect(backend.callsTo("GET /api/club/tier")).toHaveLength(1));
    expect(within(card).getByRole("link", { name: "Tier and benefits" }).getAttribute("href")).toBe("/tier");
    expect(within(card).queryByRole("progressbar")).toBeNull();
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

  it("says what is owed on a line of its own, and shows the balance below zero", async () => {
    points({ balance: -137, spendable: 0, pendingTotal: 0, pending: [], debt: 137 });
    renderInApp(<PointsScreen />);
    const balance = await screen.findByRole("region", { name: "Ready to spend" });
    expect(within(balance).getByText("You owe 137 Points, paid off from your next Points")).toBeTruthy();
    expect(within(balance).getByText("0")).toBeTruthy();
    const chips = within(balance).getAllByRole("listitem");
    expect(chips.map((c) => c.textContent)).toEqual(["Balance: −137 Points"]);
  });

  it("leaves Points Debt out when there is none", async () => {
    renderInApp(<PointsScreen />);
    await screen.findByRole("region", { name: "Ready to spend" });
    expect(screen.queryByText(/You owe/)).toBeNull();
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
