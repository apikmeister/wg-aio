// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MySalesScreen } from "@/components/showroom/my-sales";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import { ACCORD, SALE, VOUCHER, buyerBody, myt, mySaleBody } from "./support/showroom";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/showroom/my-sales" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const sales = (rows: Record<string, unknown>[]) =>
  backend.on("GET /api/admin/showroom/my-sales", { status: 200, body: { sales: rows } });

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  sales([mySaleBody()]);
});

const card = async () => (await screen.findAllByRole("article"))[0]!;
// the figure beside a term on a sale, e.g. "Net amount"
const term = (scope: HTMLElement, name: string) => within(scope).getByText(name).nextElementSibling?.textContent;

describe("My sales", () => {
  it("shows each own sale with its date, car, buyer, net amount and the Points given", async () => {
    renderInApp(<MySalesScreen />);
    const sale = await card();
    expect(within(sale).getByRole("heading", { name: "2021 Honda Accord 1.5 TC-P" })).toBeTruthy();
    expect(term(sale, "Sold")).toMatch(/10 Oct 2026.*16:00/);
    expect(term(sale, "Buyer")).toBe("Chong Wai Mun (demo) · 011-0000 1077");
    expect(term(sale, "Net amount")).toMatch(/^RM\s133,777\.77$/);
    expect(term(sale, "Points given")).toBe("1,337");
  });

  it("opens the limited buyer view, found by the buyer's phone", async () => {
    backend.on("POST /api/admin/showroom/buyer-lookup", {
      status: 200,
      body: {
        status: "found",
        customer: buyerBody({
          spendablePoints: 1337,
          vouchers: [
            {
              id: VOUCHER,
              name: { en: "Trade-in bonus", ms: "Bonus tukar beli", "zh-CN": "以旧换新奖励" },
              valueSen: 50000,
              expiresAt: myt("2027-03-01", "00:00"),
            },
          ],
          carsBought: [
            {
              carSaleId: SALE,
              listingId: ACCORD,
              title: "2021 Honda Accord 1.5 TC-P",
              priceSen: 13500000,
              soldAt: myt("2026-10-10", "16:00"),
            },
          ],
        }),
      },
    });
    renderInApp(<MySalesScreen />);
    fireEvent.click(within(await card()).getByRole("button", { name: "View buyer" }));

    const buyer = await screen.findByRole("region", { name: "Chong Wai Mun (demo)" });
    expect(within(buyer).getByText("1,337 spendable Points")).toBeTruthy();
    expect(within(buyer).getByText("Bought here before: 2021 Honda Accord 1.5 TC-P")).toBeTruthy();
    const vouchers = within(buyer).getByRole("list", { name: "Vouchers at Wheelersgate Automotives" });
    expect(within(vouchers).getByRole("listitem").textContent).toMatch(
      /^Trade-in bonus · RM\s500\.00 · until .*1 Mar 2027$/,
    );
    expect(within(buyer).getAllByText("011-0000 1077")).toHaveLength(1);
    expect(within(buyer).getByRole("link", { name: "Call 011-0000 1077" }).textContent).toBe("Call");
    expect(within(buyer).getByRole("link", { name: "WhatsApp 011-0000 1077" }).textContent).toBe("WhatsApp");
    expect(within(buyer).getByRole("link", { name: "Call 011-0000 1077" }).getAttribute("href")).toBe(
      "tel:+601100001077",
    );
    expect(within(buyer).getByRole("link", { name: "WhatsApp 011-0000 1077" }).getAttribute("href")).toBe(
      "https://wa.me/601100001077",
    );
    expect(backend.callsTo("POST /api/admin/showroom/buyer-lookup").map((c) => c.body)).toEqual([
      { phone: "+601100001077" },
    ]);
  });

  it("says when there are no sales yet", async () => {
    sales([]);
    renderInApp(<MySalesScreen />);
    expect(await screen.findByText("No sales yet")).toBeTruthy();
  });

  it("shows a skeleton while loading, and a retry with the trace id when loading fails", async () => {
    backend.on("GET /api/admin/showroom/my-sales", problemReply("internal", 500));
    renderInApp(<MySalesScreen />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText("Trace ID: trace-0000")).toBeTruthy();
    sales([mySaleBody()]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await card()).toBeTruthy();
  });

  it("says when the role can't see sales", async () => {
    backend.on("GET /api/admin/showroom/my-sales", problemReply("forbidden", 403));
    renderInApp(<MySalesScreen />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
  });

  it("reads in Chinese too", async () => {
    renderInApp(<MySalesScreen />, "zh-CN");
    expect(await screen.findByRole("heading", { level: 1, name: "我的销售" })).toBeTruthy();
    expect(term(await card(), "赠送积分")).toBe("1,337");
  });
});
