// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CustomersScreen } from "@/components/admin/customers/customers-screen";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { NURUL, RAJESH, ROSNAH, ROSNAH_KEPT, searchItem } from "./support/customers";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/customers" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
});

const found = (customers: Record<string, unknown>[]) =>
  backend.on("GET /api/admin/customers", { status: 200, body: { customers } });

const search = (q: string) => {
  fireEvent.change(screen.getByRole("searchbox", { name: "Name, phone or plate" }), { target: { value: q } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
};

describe("Customer search", () => {
  it("finds Customers by name, phone or plate, with masked phones", async () => {
    found([searchItem(), searchItem({ id: NURUL, name: "Nurul Huda", phone: "+60 11-•••• 1003", plates: [] })]);
    renderInApp(<CustomersScreen />);
    search("011-0000 100");

    const results = await screen.findByRole("list", { name: "Customers found" });
    const [rajesh, nurul] = within(results).getAllByRole("listitem");
    expect(within(rajesh!).getByRole("link", { name: "Rajesh Kumar" }).getAttribute("href")).toBe(
      `/customers/${RAJESH}`,
    );
    expect(within(rajesh!).getByText("+60 11-•••• 1004")).toBeTruthy();
    expect(within(rajesh!).getByText("Silver")).toBeTruthy();
    expect(within(rajesh!).getByText("VBN 1234")).toBeTruthy();
    expect(within(nurul!).getByText("+60 11-•••• 1003")).toBeTruthy();
    expect(backend.callsTo("GET /api/admin/customers")[0]?.query.get("q")).toBe("011-0000 100");
    expect(router.replace).toHaveBeenCalledWith("/customers?q=011-0000+100");
  });

  it("says when nothing matches", async () => {
    found([]);
    renderInApp(<CustomersScreen />);
    search("Zzz");
    expect(await screen.findByText("No Customers found")).toBeTruthy();
    expect(screen.getByText("Nothing matches “Zzz”. Check the spelling, or try the phone or the plate.")).toBeTruthy();
  });

  it("links a merged record to the record kept", async () => {
    found([searchItem({ id: ROSNAH, name: "Rosnah", mergedInto: { id: ROSNAH_KEPT, name: "Rosnah binti Ali" } })]);
    renderInApp(<CustomersScreen initialQuery="Rosnah" />);
    const [row] = within(await screen.findByRole("list", { name: "Customers found" })).getAllByRole("listitem");
    expect(within(row!).getByText(/Merged into/)).toBeTruthy();
    expect(within(row!).getByRole("link", { name: "Rosnah binti Ali" }).getAttribute("href")).toBe(
      `/customers/${ROSNAH_KEPT}`,
    );
  });

  it("shows a skeleton while searching, and the problem with a retry and trace ID when it fails", async () => {
    backend.on("GET /api/admin/customers", problemReply("internal", 500));
    renderInApp(<CustomersScreen />);
    search("Rajesh");
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText("Trace ID: trace-0000")).toBeTruthy();
    found([searchItem()]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Rajesh Kumar" })).toBeTruthy();
  });

  it("refuses a role without the full Customer view", async () => {
    backend.on("GET /api/admin/customers", problemReply("forbidden", 403));
    renderInApp(<CustomersScreen initialQuery="Rajesh" />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
  });

  it("reads in 中文", async () => {
    found([searchItem({ tier: "gold" })]);
    renderInApp(<CustomersScreen />, "zh-CN");
    fireEvent.change(screen.getByRole("searchbox", { name: "姓名、电话或车牌" }), { target: { value: "Rajesh" } });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    const [row] = within(await screen.findByRole("list", { name: "找到的顾客" })).getAllByRole("listitem");
    expect(within(row!).getByText("金卡")).toBeTruthy();
  });
});
