// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RecordSaleScreen } from "@/components/showroom/record-sale";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import {
  ACCORD,
  BUYER,
  C200,
  accordListing,
  buyerBody,
  civicListing,
  listingBody,
  previewBody,
  VOUCHER,
  myt,
  recordedBody,
} from "./support/showroom";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/showroom/sell" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const found = (over: Record<string, unknown> = {}) =>
  backend.on("POST /api/admin/showroom/buyer-lookup", {
    status: 200,
    body: { status: "found", customer: buyerBody(over) },
  });

// the server filters by status, as the screen asks it to
const listingsOf = (listings: ReturnType<typeof listingBody>[]) =>
  backend.on("GET /api/admin/showroom/listings", (call) => {
    const status = call.query.get("status");
    return { status: 200, body: { listings: listings.filter((l) => !status || l.status === status) } };
  });

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  listingsOf([civicListing(), accordListing(), listingBody()]);
  backend.on("POST /api/admin/showroom/sales/preview", (call) => ({
    status: 200,
    body: previewBody({ points: (call.body as { points: number }).points }),
  }));
  backend.on("POST /api/admin/showroom/sales", { status: 201, body: recordedBody() });
});

const C200_NAME = /2021 Mercedes-Benz C200 Avantgarde/;

async function pickCar() {
  const cars = await screen.findByRole("radiogroup", { name: "Car" });
  fireEvent.click(within(cars).getByRole("radio", { name: C200_NAME }));
}

async function findBuyer(phone = "011-0000 1077") {
  fireEvent.change(screen.getByRole("textbox", { name: "Buyer's phone" }), { target: { value: phone } });
  fireEvent.click(screen.getByRole("button", { name: "Find buyer" }));
}

const summary = () => screen.getByRole("region", { name: "The sale" });
// the figure beside a line of the sale, e.g. "Net amount"
const line = (term: string) => within(summary()).getByText(term).nextElementSibling?.textContent;

describe("Record a sale", () => {
  it("sells a car to a buyer found by phone, at the net amount the server prices", async () => {
    found();
    renderInApp(<RecordSaleScreen />);
    await pickCar();
    await findBuyer();

    expect(await screen.findByRole("heading", { name: "Chong Wai Mun (demo)" })).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/showroom/buyer-lookup").map((c) => c.body)).toEqual([
      { phone: "+601100001077" },
    ]);
    await waitFor(() => expect(line("Net amount")).toMatch(/^RM\s168,800\.00$/));
    expect(line("Points the buyer earns")).toBe("1,688 Points");

    const payment = screen.getByRole("group", { name: "Payment 1" });
    fireEvent.click(within(payment).getByRole("button", { name: /^Use RM\s168,800\.00$/ }));
    fireEvent.change(within(payment).getByRole("textbox", { name: "Reference" }), { target: { value: "TT-0001" } });
    fireEvent.click(screen.getByRole("button", { name: "Record sale" }));

    const sold = await screen.findByRole("status", { name: "Sold to Chong Wai Mun (demo)" });
    expect(within(sold).getByText(/1,688 Points, Pending until .*26 Dec 2026/)).toBeTruthy();
    expect(within(sold).getByText(/welcome Ceramic Coating Voucher, valid until .*12 Jun 2027/)).toBeTruthy();
    expect(within(sold).getByRole("link", { name: "See the Listings" }).getAttribute("href")).toBe(
      "/showroom/listings",
    );
    expect(within(sold).getByRole("link", { name: "My sales" }).getAttribute("href")).toBe("/showroom/my-sales");
    // so the Listings page shows the car as sold straight away
    await waitFor(() => expect(backend.callsTo("GET /api/admin/showroom/listings")).toHaveLength(2));
    expect(backend.callsTo("POST /api/admin/showroom/sales").map((c) => c.body)).toEqual([
      {
        listingId: C200,
        buyerCustomerId: BUYER,
        points: 0,
        payments: [{ method: "bank_transfer", amountSen: 16880000, reference: "TT-0001" }],
      },
    ]);
  });

  it("adds a buyer with no record as a new Customer, then sells to them", async () => {
    backend.on("POST /api/admin/showroom/buyer-lookup", { status: 200, body: { status: "not_found" } });
    backend.on("POST /api/admin/customers", () => {
      found({ name: "Ng Siew Pheng (demo)" });
      return {
        status: 201,
        body: {
          id: BUYER,
          name: "Ng Siew Pheng (demo)",
          phone: "+601100001077",
          messageLanguage: "zh-CN",
          tier: "silver",
        },
      };
    });
    renderInApp(<RecordSaleScreen />);
    await pickCar();
    await findBuyer();

    const form = await screen.findByRole("form", { name: "New buyer" });
    expect(within(form).getByText("No Customer has 011-0000 1077 yet. Add them to sell them the car.")).toBeTruthy();
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), {
      target: { value: "Ng Siew Pheng (demo)" },
    });
    fireEvent.click(within(form).getByRole("radio", { name: "中文" }));
    fireEvent.click(within(form).getByRole("button", { name: "Add buyer" }));

    expect(await screen.findByRole("heading", { name: "Ng Siew Pheng (demo)" })).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/customers").map((c) => c.body)).toEqual([
      { phone: "+601100001077", name: "Ng Siew Pheng (demo)", messageLanguage: "zh-CN" },
    ]);
    await waitFor(() => expect(line("Net amount")).toMatch(/^RM\s168,800\.00$/));
  });

  it("takes a Points discount in the server's steps up to what it allows, priced by the server", async () => {
    found({ spendablePoints: 3460 });
    // a rule the browser can't know, so the slider must take it from the preview
    const rule = { step: 50, min: 200, senPerPoint: 5 };
    backend.on("POST /api/admin/showroom/sales/preview", (call) => {
      const { points } = call.body as { points: number };
      const spent = points === 2000 ? { pointsValueSen: 10000, netSen: 16870000, pointsToEarn: 1687 } : {};
      return {
        status: 200,
        body: previewBody({ points, spendablePoints: 3460, maxPoints: 3450, pointsRule: rule, ...spent }),
      };
    });
    renderInApp(<RecordSaleScreen />);
    await pickCar();
    await findBuyer();

    const slider = await screen.findByRole("slider", { name: "Points discount" });
    expect(slider.getAttribute("step")).toBe("50");
    expect(slider.getAttribute("max")).toBe("3450");
    expect(screen.getByText(/Points go in steps of 50, at least 200\.$/)).toBeTruthy();
    fireEvent.change(slider, { target: { value: "2000" } });

    await waitFor(() => expect(line("Net amount")).toMatch(/^RM\s168,700\.00$/));
    expect(line("Points discount")).toMatch(/^−RM\s100\.00$/);
    expect(line("Points the buyer earns")).toBe("1,687 Points");
    const payment = screen.getByRole("group", { name: "Payment 1" });
    fireEvent.click(within(payment).getByRole("button", { name: /^Use RM\s168,700\.00$/ }));
    fireEvent.change(within(payment).getByRole("textbox", { name: "Reference" }), { target: { value: "TT-0002" } });
    fireEvent.click(screen.getByRole("button", { name: "Record sale" }));

    await screen.findByRole("status", { name: "Sold to Chong Wai Mun (demo)" });
    expect(backend.callsTo("POST /api/admin/showroom/sales")[0]?.body).toMatchObject({
      points: 2000,
      payments: [{ method: "bank_transfer", amountSen: 16870000, reference: "TT-0002" }],
    });
  });

  it("splits the money across bank transfer, financing and card, each with its reference", async () => {
    found();
    backend.on("POST /api/admin/showroom/sales", (call) =>
      (call.body as { payments: unknown[] }).payments.length === 3
        ? { status: 201, body: recordedBody() }
        : problemReply("payments-mismatch", 422),
    );
    renderInApp(<RecordSaleScreen />);
    await pickCar();
    await findBuyer();
    await waitFor(() => expect(line("Net amount")).toMatch(/^RM\s168,800\.00$/));

    const pay = (n: number, method: string, amount: string, reference: string) => {
      const group = screen.getByRole("group", { name: `Payment ${n}` });
      fireEvent.click(within(group).getByRole("radio", { name: method }));
      fireEvent.change(within(group).getByRole("textbox", { name: "Amount (RM)" }), { target: { value: amount } });
      fireEvent.change(within(group).getByRole("textbox", { name: "Reference" }), { target: { value: reference } });
    };
    pay(1, "Bank transfer", "20000", "TT-0005");
    fireEvent.click(screen.getByRole("button", { name: "Split the payment" }));
    pay(2, "Financing", "140000", "LOAN-0005");
    fireEvent.click(screen.getByRole("button", { name: "Record sale" }));
    expect(
      await screen.findByText("The payments don't add up to the net amount. Check them and try again."),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Split the payment" }));
    pay(3, "Card", "8800", "CARD-0005");
    fireEvent.click(screen.getByRole("button", { name: "Record sale" }));
    await screen.findByRole("status", { name: "Sold to Chong Wai Mun (demo)" });
    expect(backend.callsTo("POST /api/admin/showroom/sales").at(-1)?.body).toMatchObject({
      payments: [
        { method: "bank_transfer", amountSen: 2000000, reference: "TT-0005" },
        { method: "financing", amountSen: 14000000, reference: "LOAN-0005" },
        { method: "card", amountSen: 880000, reference: "CARD-0005" },
      ],
    });
  });

  it("takes off one of the buyer's car Vouchers, at the value the server gives", async () => {
    found({
      spendablePoints: 1240,
      vouchers: [
        {
          id: VOUCHER,
          name: { en: "Trade-in bonus", ms: "Bonus tukar beli", "zh-CN": "以旧换新奖励" },
          valueSen: 50000,
          expiresAt: myt("2027-03-01", "00:00"),
        },
      ],
    });
    backend.on("POST /api/admin/showroom/sales/preview", (call) => {
      const { points, voucherId } = call.body as { points: number; voucherId?: string };
      const used = voucherId ? { voucher: { id: VOUCHER, valueSen: 50000 }, netSen: 16830000, pointsToEarn: 1683 } : {};
      return { status: 200, body: previewBody({ points, spendablePoints: 1240, maxPoints: 1240, ...used }) };
    });
    renderInApp(<RecordSaleScreen />);
    await pickCar();
    await findBuyer();

    expect(await screen.findByText("1,240 spendable Points")).toBeTruthy();
    const vouchers = screen.getByRole("radiogroup", { name: "Voucher" });
    fireEvent.click(within(vouchers).getByRole("radio", { name: /^Trade-in bonus · RM\s500\.00/ }));
    await waitFor(() => expect(line("Voucher")).toMatch(/^−RM\s500\.00$/));
    expect(line("Net amount")).toMatch(/^RM\s168,300\.00$/);

    const payment = screen.getByRole("group", { name: "Payment 1" });
    fireEvent.click(within(payment).getByRole("button", { name: /^Use RM\s168,300\.00$/ }));
    fireEvent.change(within(payment).getByRole("textbox", { name: "Reference" }), { target: { value: "TT-0006" } });
    fireEvent.click(screen.getByRole("button", { name: "Record sale" }));
    await screen.findByRole("status", { name: "Sold to Chong Wai Mun (demo)" });
    expect(backend.callsTo("POST /api/admin/showroom/sales")[0]?.body).toMatchObject({
      voucherId: VOUCHER,
      payments: [{ amountSen: 16830000 }],
    });
  });

  it("shows the buyer's Automotives Vouchers, and Call and WhatsApp for their full phone", async () => {
    found({
      vouchers: [
        {
          id: VOUCHER,
          name: null,
          valueSen: 100000,
          expiresAt: myt("2027-03-01", "00:00"),
        },
      ],
    });
    renderInApp(<RecordSaleScreen />);
    await pickCar();
    await findBuyer();

    const buyer = await screen.findByRole("region", { name: "Chong Wai Mun (demo)" });
    const vouchers = within(buyer).getByRole("list", { name: "Vouchers at Wheelersgate Automotives" });
    expect(within(vouchers).getByRole("listitem").textContent).toMatch(
      /^Voucher · RM\s1,000\.00 · until .*1 Mar 2027$/,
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
  });

  it("says when the buyer has no Vouchers to use here", async () => {
    found();
    renderInApp(<RecordSaleScreen />);
    await pickCar();
    await findBuyer();
    const buyer = await screen.findByRole("region", { name: "Chong Wai Mun (demo)" });
    expect(within(buyer).getByText("No Vouchers to use at Wheelersgate Automotives.")).toBeTruthy();
  });

  it("offers no discount to a buyer in Points Debt", async () => {
    found({ pointsDebt: true });
    renderInApp(<RecordSaleScreen />);
    await pickCar();
    await findBuyer();

    expect(
      await screen.findByText("Chong Wai Mun (demo) has Points Debt, so there's no Points discount on this car."),
    ).toBeTruthy();
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("says how many Points a discount needs, by the server's rule", async () => {
    found({ spendablePoints: 180 });
    backend.on("POST /api/admin/showroom/sales/preview", {
      status: 200,
      body: previewBody({ spendablePoints: 180, pointsRule: { step: 50, min: 200, senPerPoint: 5 } }),
    });
    backend.on("POST /api/admin/showroom/sales", problemReply("points-steps", 422));
    renderInApp(<RecordSaleScreen />);
    await pickCar();
    await findBuyer();

    expect(
      await screen.findByText("Chong Wai Mun (demo) needs at least 200 spendable Points for a discount on this car."),
    ).toBeTruthy();
    expect(screen.queryByRole("slider")).toBeNull();

    const payment = screen.getByRole("group", { name: "Payment 1" });
    fireEvent.click(within(payment).getByRole("button", { name: /^Use RM\s168,800\.00$/ }));
    fireEvent.change(within(payment).getByRole("textbox", { name: "Reference" }), { target: { value: "TT-0004" } });
    fireEvent.click(screen.getByRole("button", { name: "Record sale" }));
    // a refusal over the steps is phrased with the server's numbers too
    expect(await screen.findByText("Points go in steps of 50, at least 200.")).toBeTruthy();
  });

  it("stops the slider at the cap and phrases a sale the server finds over it", async () => {
    found({ spendablePoints: 52000 });
    backend.on("POST /api/admin/showroom/sales/preview", (call) => ({
      status: 200,
      body: previewBody({
        points: (call.body as { points: number }).points,
        spendablePoints: 52000,
        maxPoints: 40000,
      }),
    }));
    backend.on("POST /api/admin/showroom/sales", problemReply("points-over-cap", 422));
    renderInApp(<RecordSaleScreen />);
    await pickCar();
    await findBuyer();

    const slider = await screen.findByRole("slider", { name: "Points discount" });
    expect(slider.getAttribute("max")).toBe("40000");
    expect(
      screen.getByText(
        "Up to 40,000 of Chong Wai Mun (demo)'s 52,000 spendable Points can go on this car. Points go in steps of 20, at least 100.",
      ),
    ).toBeTruthy();

    const payment = screen.getByRole("group", { name: "Payment 1" });
    fireEvent.change(within(payment).getByRole("textbox", { name: "Amount (RM)" }), {
      target: { value: "168800" },
    });
    fireEvent.change(within(payment).getByRole("textbox", { name: "Reference" }), { target: { value: "TT-0003" } });
    fireEvent.click(screen.getByRole("button", { name: "Record sale" }));
    expect(await screen.findByText("That's more Points than the car discount cap allows.")).toBeTruthy();
    expect(screen.queryByText(/trace-0000/)).toBeNull();
  });

  it("starts from the car picked on the Listings page", async () => {
    found();
    renderInApp(<RecordSaleScreen listingId={C200} />);
    const cars = await screen.findByRole("radiogroup", { name: "Car" });
    expect((within(cars).getByRole("radio", { name: C200_NAME }) as HTMLInputElement).checked).toBe(true);
  });

  it("offers the cars on sale and the reserved ones, marked so", async () => {
    listingsOf([civicListing({ status: "reserved" }), listingBody(), accordListing()]);
    renderInApp(<RecordSaleScreen />);
    const cars = await screen.findByRole("radiogroup", { name: "Car" });
    expect(within(cars).getAllByRole("radio")).toHaveLength(2);
    expect(within(cars).getByRole("radio", { name: C200_NAME })).toBeTruthy();
    const note = "This car is reserved. Check that it's reserved for this buyer.";
    expect(screen.queryByText(note)).toBeNull();
    fireEvent.click(within(cars).getByRole("radio", { name: /Civic.*Reserved/ }));
    expect(screen.getByText(note)).toBeTruthy();
  });

  it("says so when the car asked for isn't for sale any more", async () => {
    renderInApp(<RecordSaleScreen listingId={ACCORD} />);
    expect(await screen.findByText("The car you picked isn't for sale any more. Pick another car.")).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /Accord/ })).toBeNull();
  });

  it("drops a car someone else sold first, once the server refuses the sale", async () => {
    found();
    backend.on("POST /api/admin/showroom/sales", () => {
      listingsOf([civicListing(), listingBody({ status: "sold" })]);
      return problemReply("listing-not-available", 422);
    });
    renderInApp(<RecordSaleScreen />);
    await pickCar();
    await findBuyer();
    const payment = await screen.findByRole("group", { name: "Payment 1" });
    fireEvent.click(await within(payment).findByRole("button", { name: /^Use RM/ }));
    fireEvent.change(within(payment).getByRole("textbox", { name: "Reference" }), { target: { value: "TT-0004" } });
    fireEvent.click(screen.getByRole("button", { name: "Record sale" }));

    expect(
      await screen.findByText("The 2021 Mercedes-Benz C200 Avantgarde isn't for sale any more. Pick another car."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Record sale" })).toBeNull();
  });

  it("shows a skeleton while loading, and a retry with the trace id when loading fails", async () => {
    backend.on("GET /api/admin/showroom/listings", problemReply("internal", 500));
    renderInApp(<RecordSaleScreen />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText("Trace ID: trace-0000")).toBeTruthy();
    listingsOf([listingBody()]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("radiogroup", { name: "Car" })).toBeTruthy();
  });

  it("says when the role can't record sales", async () => {
    backend.on("GET /api/admin/showroom/listings", problemReply("forbidden", 403));
    renderInApp(<RecordSaleScreen />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
  });

  it("says when there's no car for sale", async () => {
    listingsOf([accordListing()]);
    renderInApp(<RecordSaleScreen />);
    expect(await screen.findByText(/^No car is for sale right now\. Put one up on the/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Listings" }).getAttribute("href")).toBe("/showroom/listings");
  });

  it("reads in Chinese too", async () => {
    found();
    renderInApp(<RecordSaleScreen />, "zh-CN");
    expect(await screen.findByRole("heading", { level: 1, name: "记录销售" })).toBeTruthy();
    expect(await screen.findByRole("radiogroup", { name: "车辆" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "查找买家" })).toBeTruthy();
  });
});
