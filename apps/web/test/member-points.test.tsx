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
  it("leads back to Rewards, the tab it sits under", () => {
    renderInApp(<ClubBackLink />);
    expect(screen.getByRole("link", { name: /Back to Rewards/ }).getAttribute("href")).toBe("/rewards");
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
    const comingUp = await screen.findByRole("list", { name: "Coming up" });
    const lines = within(comingUp).getAllByRole("listitem");
    expect(lines.map((l) => l.textContent)).toEqual([
      "1,121 Points pending, available Sat, 19 Dec 2026",
      "688 Points pending, available Sat, 26 Dec 2026",
    ]);
  });

  it("says why Pending Points can't be spent yet", async () => {
    renderInApp(<PointsScreen />);
    const history = await screen.findByRole("region", { name: "History" });
    expect(within(history).getByText(/can be spent once the sale can no longer be refunded/)).toBeTruthy();
  });

  it("leaves Coming up out when nothing is pending or expiring", async () => {
    points({ pendingTotal: 0, pending: [] });
    renderInApp(<PointsScreen />);
    await screen.findByRole("list", { name: "December 2026" });
    expect(screen.queryByRole("list", { name: "Coming up" })).toBeNull();
    expect(screen.queryByText("Coming up")).toBeNull();
    expect(screen.queryByText(/bpending/i)).toBeNull();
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

  it.each([
    { kind: "a payment", held: { onHold: 400, frozen: 0 }, chip: "400 on hold" },
    { kind: "a refund", held: { onHold: 0, frozen: 1050 }, chip: "1,050 held for a refund" },
  ])("shows only Points held for $kind when that's all there is", async ({ held, chip }) => {
    points({ balance: 1461, spendable: 1461, pendingTotal: 0, pending: [], ...held });
    renderInApp(<PointsScreen />);
    const balance = await screen.findByRole("region", { name: "Ready to spend" });
    const chips = within(balance).getAllByRole("listitem");
    expect(chips.map((c) => c.textContent)).toEqual([chip]);
  });

  it("lists every batch expiring soon among the Pending ones, soonest first", async () => {
    points({
      pending: [{ points: 1121, availableAt: "2026-12-28T12:30:00.000Z" }],
      expiringSoon: [
        { points: 400, expiresAt: "2026-12-20T15:59:59.000Z" },
        { points: 75, expiresAt: "2027-01-03T15:59:59.000Z" },
      ],
    });
    renderInApp(<PointsScreen />);
    const comingUp = await screen.findByRole("list", { name: "Coming up" });
    const [first, second, third] = within(comingUp).getAllByRole("listitem");
    expect(within(first!).getByText("400 Points expire on Sun, 20 Dec 2026")).toBeTruthy();
    expect(within(first!).getByRole("link", { name: "Spend them" }).getAttribute("href")).toBe("/rewards");
    expect(second!.textContent).toBe("1,121 Points pending, available Mon, 28 Dec 2026");
    expect(within(third!).getByText("75 Points expire on Sun, 3 Jan 2027")).toBeTruthy();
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

  it("says when the Tier can't be loaded, still opens /tier, and loads it on a retry", async () => {
    backend.on("GET /api/club/tier", problemReply("internal", 500));
    renderInApp(<PointsScreen />);
    const card = await screen.findByRole("region", { name: "Your Tier" });
    expect(await within(card).findByText("Something went wrong on our side.")).toBeTruthy();
    expect(within(card).getByRole("link", { name: "Tier and benefits" }).getAttribute("href")).toBe("/tier");
    expect(within(card).queryByRole("progressbar")).toBeNull();
    expect(screen.getByRole("region", { name: "Ready to spend" })).toBeTruthy();

    tier();
    fireEvent.click(within(card).getByRole("button", { name: "Try again" }));
    expect(await within(card).findByText("Platinum")).toBeTruthy();
    expect(within(card).queryByText("Something went wrong on our side.")).toBeNull();
    expect(backend.callsTo("GET /api/club/tier")).toHaveLength(2);
  });

  it("lists the movements newest first, signed, with the server's wording and the issuing Company, and no running balance", async () => {
    const [earn, spend] = pointsBody().movements;
    points({
      movements: [
        { ...earn, balanceAfter: 2594 },
        { ...spend, balanceAfter: -137 },
      ],
    });
    renderInApp(<PointsScreen />);
    const month = await screen.findByRole("list", { name: "December 2026" });
    const [earned, spent] = within(month).getAllByRole("listitem");
    expect(within(earned!).getByText("Points from a Job")).toBeTruthy();
    expect(within(earned!).getByText("+1,121")).toBeTruthy();
    expect(within(earned!).getByText(/WG Detailing · Sat, 12 Dec 2026/)).toBeTruthy();
    expect(within(spent!).getByText("Paid toward a Job")).toBeTruthy();
    expect(within(spent!).getByText("−2,000")).toBeTruthy();
    expect(within(spent!).getByText(/WG Detailing · Sat, 12 Dec 2026/)).toBeTruthy();
    expect(within(month).queryByText(/Balance|2,594|137/)).toBeNull();
  });

  it("groups the movements by month in Malaysian time", async () => {
    const [earn] = pointsBody().movements;
    const at = (id: string, label: string, time: string) => ({ ...earn, id, label, at: time });
    points({
      pendingTotal: 0,
      pending: [],
      movements: [
        // 00:30 on 1 January in Malaysia, still December in UTC
        at("0193b6c0-0000-7000-8000-000000002001", "Just after midnight", "2026-12-31T16:30:00.000Z"),
        at("0193b6c0-0000-7000-8000-000000002002", "Just before midnight", "2026-12-31T15:30:00.000Z"),
        at("0193b6c0-0000-7000-8000-000000002003", "A year before", "2025-12-12T04:00:00.000Z"),
      ],
    });
    renderInApp(<PointsScreen />);
    const history = await screen.findByRole("region", { name: "History" });
    expect(
      within(history)
        .getAllByRole("heading", { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(["January 2027", "December 2026", "December 2025"]);
    const inMonth = (name: string) => within(within(history).getByRole("list", { name }));
    expect(inMonth("January 2027").getByText("Just after midnight")).toBeTruthy();
    expect(inMonth("January 2027").getByText(/Fri, 1 Jan 2027/)).toBeTruthy();
    expect(inMonth("December 2026").getByText("Just before midnight")).toBeTruthy();
    expect(inMonth("December 2026").getAllByRole("listitem")).toHaveLength(1);
    expect(inMonth("December 2025").getByText("A year before")).toBeTruthy();
  });

  it("keeps How Points work closed until it's asked for", async () => {
    renderInApp(<PointsScreen />);
    const how = await screen.findByRole("button", { name: "How Points work" });
    expect(how.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("list", { name: "How Points work" })).toBeNull();
    fireEvent.click(how);
    expect(how.getAttribute("aria-expanded")).toBe("true");
    const steps = within(screen.getByRole("list", { name: "How Points work" })).getAllByRole("listitem");
    expect(steps).toHaveLength(3);
    expect(within(steps[0]!).getByText("Earn")).toBeTruthy();
    expect(within(steps[1]!).getByText("Spend")).toBeTruthy();
    expect(within(steps[2]!).getByText("Redeem")).toBeTruthy();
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
    expect(
      within(balance).getByText(
        "You owe 137 Points, paid off from your next Points. You can spend Points again once it's cleared.",
      ),
    ).toBeTruthy();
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
    const comingUp = screen.getByRole("list", { name: "即将到来" });
    expect(within(comingUp).getByRole("listitem").textContent).toMatch(/^1,121 积分待生效，.*2026.*起可用$/);
    const history = screen.getByRole("region", { name: "积分记录" });
    expect(within(history).getByRole("list", { name: "2026年12月" })).toBeTruthy();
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
