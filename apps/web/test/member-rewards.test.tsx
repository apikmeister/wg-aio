// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RewardsScreen } from "@/components/club/rewards";
import { VouchersScreen } from "@/components/club/vouchers";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { REWARD, homeBody, redeemedBody, rewardsBody } from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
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
  it("says under the balance when the soonest Points expire", async () => {
    backend.on("GET /api/club/home", {
      status: 200,
      body: homeBody({
        points: { ...homeBody().points, soonestExpiry: { points: 400, expiresAt: "2026-12-20T15:59:59.000Z" } },
      }),
    });
    renderInApp(<RewardsScreen />);
    const balance = await screen.findByRole("region", { name: "Ready to spend" });
    expect(await within(balance).findByText("400 Points expire on Sun, 20 Dec 2026")).toBeTruthy();
  });

  it("leaves the expiry out when no Points are due to expire", async () => {
    backend.on("GET /api/club/home", { status: 200, body: homeBody() });
    renderInApp(<RewardsScreen />);
    const balance = await screen.findByRole("region", { name: "Ready to spend" });
    await waitFor(() => expect(backend.callsTo("GET /api/club/home")).toHaveLength(1));
    expect(within(balance).queryByText(/expire/)).toBeNull();
  });

  it("explains Points on hold under the balance, as the server counts them", async () => {
    rewards({
      held: [
        { points: 1050, reason: "refund_request", until: null },
        { points: 120, reason: "payment", until: "2026-12-12T00:15:00.000Z" },
      ],
    });
    renderInApp(<RewardsScreen />);
    const balance = await screen.findByRole("region", { name: "Ready to spend" });
    expect(within(balance).getByText("950")).toBeTruthy();
    expect(within(balance).getByText("1,050 Points on hold while a refund is reviewed")).toBeTruthy();
    expect(within(balance).getByText("120 Points on hold for a payment in progress")).toBeTruthy();
  });

  it("says a Reward's shortfall leaves out the Points on hold, using the server's numbers", async () => {
    rewards({ held: [{ points: 1050, reason: "refund_request", until: null }] });
    renderInApp(<RewardsScreen />);
    const car = await screen.findByRole("article", { name: "RM500 off your next car" });
    expect(within(car).getByText("9,050 more Points needed, not counting Points on hold")).toBeTruthy();
    expect(within(car).queryByRole("button")).toBeNull();
    // the server's canGet still decides, whatever is held
    expect(within(rewardCard("Free Premium Car Wash")).getByRole("button", { name: "Get this Reward" })).toBeTruthy();
  });

  it("says nothing about holds when nothing is held", async () => {
    renderInApp(<RewardsScreen />);
    const balance = await screen.findByRole("region", { name: "Ready to spend" });
    expect(within(balance).queryByText(/on hold/)).toBeNull();
    expect(within(rewardCard("RM500 off your next car")).getByText("9,050 more Points needed")).toBeTruthy();
  });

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
    expect(within(done).getByText("Show this at the counter when you pay")).toBeTruthy();
    expect(within(done).getByText("Use at WG Detailing")).toBeTruthy();
    expect(within(done).getByText("Expires Sat, 12 Jun 2027")).toBeTruthy();
    expect(within(done).getByText("150 Points left to spend")).toBeTruthy();
    expect(within(done).getByRole("link", { name: "See all your Vouchers" }).getAttribute("href")).toBe("/vouchers");
  });

  it("says when the server finds too few Points at redeem time, and shows how many more it now needs", async () => {
    backend.on("POST /api/club/rewards/{id}/redeem", problemReply("not-enough-points", 422));
    renderInApp(<RewardsScreen />);
    await screen.findByRole("region", { name: "WG Detailing" });
    fireEvent.click(within(rewardCard("Free Premium Car Wash")).getByRole("button", { name: "Get this Reward" }));
    // Points spent at the counter meanwhile
    const [rm20, wash, ...cars] = rewardsBody().rewards;
    rewards({ spendable: 450, rewards: [rm20, { ...wash!, pointsShort: 350, canGet: false }, ...cars] });
    fireEvent.click(screen.getByRole("button", { name: "Get it for 800 Points" }));

    const before = screen.getByRole("region", { name: "Before you get it" });
    expect(await within(before).findByText("You don't have enough spendable Points for this Reward now.")).toBeTruthy();
    expect(await within(rewardCard("Free Premium Car Wash")).findByText("350 more Points needed")).toBeTruthy();
    expect(within(before).queryByRole("button", { name: "Get it for 800 Points" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Your Voucher is ready" })).toBeNull();
  });

  it("offers a Reward only when the server says it can be got", async () => {
    const [rm20, wash, ...cars] = rewardsBody().rewards;
    rewards({ rewards: [rm20, { ...wash!, pointsShort: 0, canGet: false }, ...cars] });
    renderInApp(<RewardsScreen />);
    expect(
      await within(await screen.findByRole("article", { name: "RM20 off detailing" })).findByRole("button"),
    ).toBeTruthy();
    expect(within(rewardCard("Free Premium Car Wash")).queryByRole("button")).toBeNull();
  });

  it("names a new Voucher without a Reward name by what it covers", async () => {
    const redeemed = redeemedBody();
    backend.on("POST /api/club/rewards/{id}/redeem", {
      status: 201,
      body: { ...redeemed, voucher: { ...redeemed.voucher, name: null } },
    });
    renderInApp(<RewardsScreen />);
    await screen.findByRole("region", { name: "WG Detailing" });
    fireEvent.click(within(rewardCard("Free Premium Car Wash")).getByRole("button", { name: "Get this Reward" }));
    fireEvent.click(screen.getByRole("button", { name: "Get it for 800 Points" }));
    const done = await screen.findByRole("region", { name: "Your Voucher is ready" });
    expect(within(done).getByRole("article", { name: "Premium Car Wash" })).toBeTruthy();
    expect(within(done).queryByText("Ceramic Coating Voucher")).toBeNull();
  });

  it("explains that Points Debt blocks every Reward", async () => {
    rewards({
      spendable: 0,
      debt: 137,
      rewards: rewardsBody().rewards.map((r) => ({ ...r, pointsShort: r.pointsCost, canGet: false })),
    });
    renderInApp(<RewardsScreen />);
    const balance = await screen.findByRole("region", { name: "Ready to spend" });
    expect(within(balance).getByText(/You owe 137 Points/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Get this Reward" })).toBeNull();
  });

  it("is the way in to Vouchers, Points, Tier and Referrals", async () => {
    const held = redeemedBody().voucher;
    backend.on("GET /api/club/vouchers", {
      status: 200,
      body: { vouchers: [held, { ...held, id: REWARD.wash, status: "used", qrSvg: null }] },
    });
    renderInApp(<RewardsScreen />);
    const more = await screen.findByRole("navigation", { name: "More in Rewards" });
    const links = within(more).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/vouchers", "/points", "/tier", "/referral"]);
    expect(await within(more).findByText("1 ready to use")).toBeTruthy();
  });

  it("keeps Get as a quiet button on each card, so the page has no wall of main actions", async () => {
    renderInApp(<RewardsScreen />);
    await screen.findByRole("region", { name: "Ready to spend" });
    const gets = screen.getAllByRole("button", { name: "Get this Reward" });
    expect(gets.length).toBeGreaterThan(0);
    expect(gets.every((b) => !b.className.includes("button--primary"))).toBe(true);
  });

  it("says when no Rewards are offered", async () => {
    rewards({ rewards: [] });
    renderInApp(<RewardsScreen />);
    expect(await screen.findByRole("heading", { name: "No Rewards right now" })).toBeTruthy();
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("shows a skeleton while loading", async () => {
    let release = () => {};
    backend.on(
      "GET /api/club/rewards",
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 200, body: rewardsBody() });
        }),
    );
    renderInApp(<RewardsScreen />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/club/rewards")).toHaveLength(1));
    release();
    expect(await screen.findByRole("region", { name: "WG Detailing" })).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Loading" })).toBeNull();
  });

  it("shows the problem in the Member's language with its trace id, and a retry that loads the page", async () => {
    backend.on("GET /api/club/rewards", problemReply("internal", 500));
    renderInApp(<RewardsScreen />, "ms");
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Ada masalah di pihak kami.")).toBeTruthy();
    expect(within(alert).getByText(/trace-0000/)).toBeTruthy();
    rewards();
    fireEvent.click(within(alert).getByRole("button", { name: "Cuba lagi" }));
    expect(await screen.findByRole("region", { name: "Sedia dibelanjakan" })).toBeTruthy();
  });

  it("reads in 中文, with the notice in 中文 too", async () => {
    renderInApp(<RewardsScreen />, "zh-CN");
    expect(screen.getByRole("heading", { level: 1, name: "奖励" })).toBeTruthy();
    const car = await screen.findByRole("article", { name: "购车立减 RM500" });
    expect(within(car).getByText("10,000 积分")).toBeTruthy();
    expect(within(car).getByText("还需 9,050 积分")).toBeTruthy();
    fireEvent.click(
      within(screen.getByRole("article", { name: "免费高级洗车" })).getByRole("button", { name: "兑换此奖励" }),
    );
    const before = screen.getByRole("region", { name: "兑换前请注意" });
    expect(within(before).getByText("优惠券过期未使用将不予退还。")).toBeTruthy();
    expect(within(before).getByText("现在将扣除 800 积分，优惠券有效期为 6 个月。")).toBeTruthy();
    expect(within(before).getByRole("button", { name: "用 800 积分兑换" })).toBeTruthy();
  });
});

describe("the Vouchers page", () => {
  it("says when nothing is ready to use, with a way to Rewards, above the used ones", async () => {
    const held = redeemedBody().voucher;
    backend.on("GET /api/club/vouchers", {
      status: 200,
      body: { vouchers: [{ ...held, status: "used", qrSvg: null }] },
    });
    renderInApp(<VouchersScreen />);
    const ready = await screen.findByRole("region", { name: "Ready to use" });
    expect(within(ready).getByText("Nothing ready to use")).toBeTruthy();
    expect(within(ready).getByRole("link", { name: "See Rewards" }).getAttribute("href")).toBe("/rewards");
    expect(screen.getByRole("region", { name: "Used, expired and cancelled" })).toBeTruthy();
  });
});
