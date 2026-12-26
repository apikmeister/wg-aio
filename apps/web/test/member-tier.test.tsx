// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ClubBackLink } from "@/components/club/nav";
import { TierScreen } from "@/components/club/tier";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { tierBody } from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  usePathname: () => "/tier",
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

const tier = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/club/tier", { status: 200, body: tierBody(over) });

beforeEach(() => {
  backend.reset();
  tier({ moment: null });
  backend.on("POST /api/club/tier/seen", { status: 200, body: tierBody({ moment: null }) });
});

describe("the Tier page", () => {
  it("leads back to Rewards, the tab it sits under", () => {
    renderInApp(<ClubBackLink />);
    expect(screen.getByRole("link", { name: /Back to Rewards/ }).getAttribute("href")).toBe("/rewards");
  });

  it("shows the Tier and the progress on Qualifying Points to the next one, as the server counts them", async () => {
    renderInApp(<TierScreen />);
    const mine = await screen.findByRole("region", { name: "Your Tier" });
    expect(within(mine).getByText("Platinum")).toBeTruthy();
    expect(within(mine).getByText("10,261 Qualifying Points in the last 12 months")).toBeTruthy();
    const progress = within(mine).getByRole("progressbar", { name: "Progress to Black" });
    expect(progress.getAttribute("aria-valuenow")).toBe("10261");
    expect(progress.getAttribute("aria-valuemax")).toBe("25000");
    expect(within(mine).getByText("14,733 more Qualifying Points to Black")).toBeTruthy();
  });

  it("says when the Member is at the top Tier, and until when an invited Black is held", async () => {
    tier({ tier: "black", qualifying: 24113, next: null, heldUntil: "2027-02-28T16:00:00.000Z", moment: null });
    renderInApp(<TierScreen />);
    const mine = await screen.findByRole("region", { name: "Your Tier" });
    expect(within(mine).getByText("Black")).toBeTruthy();
    expect(within(mine).queryByRole("progressbar")).toBeNull();
    expect(within(mine).getByText("You're at the top Tier.")).toBeTruthy();
    expect(within(mine).getByText("Held by invitation until Mon, 1 Mar 2027")).toBeTruthy();
  });

  it("lists every Tier's threshold, detailing discount and Points rate, marking the Member's own", async () => {
    renderInApp(<TierScreen />);
    const benefits = await screen.findByRole("region", { name: "Benefits" });
    const [, silver, gold, platinum, black] = within(benefits).getAllByRole("row");
    expect(
      within(benefits)
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual(["Tier", "Qualifying Points", "Off detailing", "Points earned"]);
    const cells = (row: HTMLElement) =>
      within(row)
        .getAllByRole("cell")
        .map((c) => c.textContent);
    expect(cells(silver!).slice(1)).toEqual(["None", "×1"]);
    expect(within(gold!).getByRole("rowheader", { name: "Gold" })).toBeTruthy();
    expect(cells(gold!)).toEqual(["3,000", "5%", "×1.25"]);
    expect(platinum!.getAttribute("aria-current")).toBe("true");
    expect(within(platinum!).getByText("Your Tier")).toBeTruthy();
    expect(black!.getAttribute("aria-current")).toBeNull();
    expect(cells(black!)[0]).toBe("25,000");
  });

  it("celebrates a move up with the new benefits, and marks it seen only once the Member closes it", async () => {
    tier();
    renderInApp(<TierScreen />);
    const moment = await screen.findByRole("region", { name: "You're Platinum" });
    expect(
      within(moment).getByText(
        "Your Qualifying Points took you from Gold to Platinum. From now on you get 10% off detailing and earn Points ×1.5.",
      ),
    ).toBeTruthy();
    // leaving now would keep it for next time
    await new Promise((r) => setTimeout(r, 100));
    expect(backend.callsTo("POST /api/club/tier/seen")).toHaveLength(0);

    fireEvent.click(within(moment).getByRole("button", { name: "Got it" }));
    expect(screen.queryByRole("region", { name: "You're Platinum" })).toBeNull();
    await waitFor(() => expect(backend.callsTo("POST /api/club/tier/seen")).toHaveLength(1));
    expect(backend.callsTo("POST /api/club/tier/seen")[0]?.headers["x-requested-with"]).toBe("wg-web");
  });

  it("has no moment and marks nothing seen when there was no move up", async () => {
    renderInApp(<TierScreen />);
    await screen.findByRole("region", { name: "Your Tier" });
    expect(screen.queryByRole("region", { name: /^You're/ })).toBeNull();
    expect(backend.callsTo("POST /api/club/tier/seen")).toHaveLength(0);
  });

  it("lists past Tier changes with why each happened", async () => {
    renderInApp(<TierScreen />);
    const history = await screen.findByRole("region", { name: "Tier history" });
    const [latest, first] = within(history).getAllByRole("listitem");
    expect(within(latest!).getByText("Gold → Platinum")).toBeTruthy();
    expect(within(latest!).getByText("Qualifying Points reached it · Sat, 12 Dec 2026")).toBeTruthy();
    expect(within(first!).getByText("Silver → Gold")).toBeTruthy();
  });

  it("leaves the history out when the Tier never changed", async () => {
    tier({ tier: "silver", moment: null, history: [] });
    renderInApp(<TierScreen />);
    await screen.findByRole("region", { name: "Your Tier" });
    expect(screen.queryByRole("region", { name: "Tier history" })).toBeNull();
  });

  it("shows a skeleton while loading", async () => {
    let release = () => {};
    backend.on(
      "GET /api/club/tier",
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 200, body: tierBody({ moment: null }) });
        }),
    );
    renderInApp(<TierScreen />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/club/tier")).toHaveLength(1));
    release();
    expect(await screen.findByRole("region", { name: "Your Tier" })).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Loading" })).toBeNull();
  });

  it("reads in 中文, the moment included", async () => {
    tier();
    renderInApp(<TierScreen />, "zh-CN");
    expect(await screen.findByRole("region", { name: "恭喜升级为白金卡" })).toBeTruthy();
    const mine = screen.getByRole("region", { name: "您的等级" });
    expect(within(mine).getByText("白金卡")).toBeTruthy();
    expect(within(mine).getByText("再获得 14,733 定级积分即可升级至黑卡")).toBeTruthy();
    const benefits = screen.getByRole("region", { name: "各等级权益" });
    expect(within(benefits).getByRole("cell", { name: "5%" })).toBeTruthy();
    expect(within(benefits).getByRole("columnheader", { name: "美容服务优惠" })).toBeTruthy();
  });

  it("says the Member can't see this when the server refuses, with nothing to retry", async () => {
    backend.on("GET /api/club/tier", problemReply("forbidden", 403));
    renderInApp(<TierScreen />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("shows the problem in the Member's language with its trace id, and a retry that loads the page", async () => {
    backend.on("GET /api/club/tier", problemReply("internal", 500));
    renderInApp(<TierScreen />, "zh-CN");
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("我们这边出了问题。")).toBeTruthy();
    expect(within(alert).getByText(/trace-0000/)).toBeTruthy();
    tier({ moment: null });
    fireEvent.click(within(alert).getByRole("button", { name: "重试" }));
    expect(await screen.findByRole("region", { name: "您的等级" })).toBeTruthy();
  });
});
