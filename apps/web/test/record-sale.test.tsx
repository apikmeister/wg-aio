// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RecordSaleScreen } from "@/components/showroom/record-sale";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import {
  BUYER,
  C200,
  accordListing,
  buyerBody,
  civicListing,
  listingBody,
  previewBody,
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

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  backend.on("GET /api/admin/showroom/listings", {
    status: 200,
    body: { listings: [civicListing(), accordListing(), listingBody()] },
  });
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
    expect(within(form).getByText("No Customer has +601100001077 yet. Add them to sell them the car.")).toBeTruthy();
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

  it("takes a Points discount in steps of 20 up to what the server allows, priced by the server", async () => {
    found({ spendablePoints: 3460 });
    backend.on("POST /api/admin/showroom/sales/preview", (call) => {
      const { points } = call.body as { points: number };
      const spent = points === 2000 ? { pointsValueSen: 10000, netSen: 16870000, pointsToEarn: 1687 } : {};
      return { status: 200, body: previewBody({ points, spendablePoints: 3460, maxPoints: 3460, ...spent }) };
    });
    renderInApp(<RecordSaleScreen />);
    await pickCar();
    await findBuyer();

    const slider = await screen.findByRole("slider", { name: "Points discount" });
    expect(slider.getAttribute("step")).toBe("20");
    expect(slider.getAttribute("max")).toBe("3460");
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
});
