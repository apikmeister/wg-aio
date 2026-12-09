// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RewardsScreen } from "@/components/club/rewards";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { REWARD, redeemedBody, rewardsBody } from "./support/club";
import { startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/rewards" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const rewards = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/club/rewards", { status: 200, body: rewardsBody(over) });

beforeEach(() => {
  backend.reset();
  rewards();
});

const rewardCard = (name: string) => screen.getByRole("article", { name });

describe("the Rewards page", () => {
  it("lists each Company's Rewards with their Points cost and how many more Points each still needs", async () => {
    renderInApp(<RewardsScreen />);
    const detailing = await screen.findByRole("region", { name: "WG Detailing" });
    expect(
      within(detailing)
        .getAllByRole("article")
        .map((a) => within(a).getByRole("heading").textContent),
    ).toEqual(["RM20 off detailing", "Free Premium Car Wash"]);
    const automotives = screen.getByRole("region", { name: "Wheelersgate Automotives" });
    expect(within(automotives).getAllByRole("article")).toHaveLength(2);

    const wash = rewardCard("Free Premium Car Wash");
    expect(within(wash).getByText("800 Points")).toBeTruthy();
    expect(within(wash).getByRole("button", { name: "Get this Reward" })).toBeTruthy();

    const car = rewardCard("RM500 off your next car");
    expect(within(car).getByText("10,000 Points")).toBeTruthy();
    expect(within(car).getByText("9,050 more Points needed")).toBeTruthy();
    expect(within(car).queryByRole("button")).toBeNull();
  });

  it("tells the Member an unused Voucher returns nothing before redeeming, then shows the new Voucher", async () => {
    backend.on("POST /api/club/rewards/{id}/redeem", { status: 201, body: redeemedBody() });
    renderInApp(<RewardsScreen />);
    await screen.findByRole("region", { name: "WG Detailing" });
    fireEvent.click(within(rewardCard("Free Premium Car Wash")).getByRole("button", { name: "Get this Reward" }));

    const before = screen.getByRole("region", { name: "Before you get it" });
    expect(within(before).getByText("An unused Voucher returns nothing when it expires.")).toBeTruthy();
    expect(
      within(before).getByText("800 Points come off your balance now, and the Voucher lasts 6 months."),
    ).toBeTruthy();
    expect(backend.callsTo("POST /api/club/rewards/{id}/redeem")).toHaveLength(0);

    fireEvent.click(within(before).getByRole("button", { name: "Get it for 800 Points" }));
    const done = await screen.findByRole("region", { name: "Your Voucher is ready" });
    expect(backend.callsTo("POST /api/club/rewards/{id}/redeem").map((c) => c.path)).toEqual([
      `/api/club/rewards/${REWARD.wash}/redeem`,
    ]);
    expect(within(done).getByRole("img", { name: "QR for Free Premium Car Wash" })).toBeTruthy();
    expect(within(done).getByText("Use at WG Detailing")).toBeTruthy();
    expect(within(done).getByText("Expires Sat, 12 Jun 2027")).toBeTruthy();
    expect(within(done).getByText("150 Points left to spend")).toBeTruthy();
    expect(within(done).getByRole("link", { name: "See all your Vouchers" }).getAttribute("href")).toBe("/vouchers");
  });
});
