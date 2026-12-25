// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CustomerProfileScreen } from "@/components/admin/customers/profile-screen";
import { CustomersScreen } from "@/components/admin/customers/customers-screen";
import { dropHandedPhone, handedPhone } from "@/lib/hand-over";
import { sendBrowserCallsTo } from "./support/browser-setup";
import {
  BOOKING_HERE,
  JOB_HERE,
  JOB_OLD,
  NURUL,
  RAJESH,
  ROSNAH,
  ROSNAH_KEPT,
  VOUCHER_OLD,
  profileBody,
  myt,
  searchItem,
} from "./support/customers";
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
    found([searchItem(), searchItem({ id: NURUL, name: "Nurul Huda", phone: "011-•••• 1003", plates: [] })]);
    renderInApp(<CustomersScreen />);
    search("011-0000 100");

    const results = await screen.findByRole("list", { name: "Customers found" });
    const [rajesh, nurul] = within(results).getAllByRole("listitem");
    expect(within(rajesh!).getByRole("link", { name: "Rajesh Kumar" }).getAttribute("href")).toBe(
      `/customers/${RAJESH}`,
    );
    expect(within(rajesh!).getByText("011-•••• 1004")).toBeTruthy();
    expect(within(rajesh!).getByText("Silver")).toBeTruthy();
    expect(within(rajesh!).getByText("VBN 1234")).toBeTruthy();
    expect(within(nurul!).getByText("011-•••• 1003")).toBeTruthy();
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

const profile = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/admin/customers/{id}", { status: 200, body: profileBody(over) });
const openProfile = async (id = RAJESH, locale: "en" | "ms" | "zh-CN" = "en") => {
  renderInApp(<CustomerProfileScreen id={id} />, locale);
  return screen.findByRole("heading", { level: 1 });
};
const region = (name: string) => screen.getByRole("region", { name });
const items = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((i) => i.textContent?.replace(/\s+/g, " ").trim());

describe("Customer profile", () => {
  it("starts a New Booking with the Customer's phone handed over, not put in the address", async () => {
    profile();
    await openProfile();
    const book = screen.getByRole("link", { name: "New Booking" });
    expect(book.getAttribute("href")).toBe("/bookings/new");
    expect(handedPhone()).toBeUndefined();
    fireEvent.click(book);
    expect(handedPhone()).toBe("+601100001004");
    dropHandedPhone();
  });

  it("shows the full phone with Call and WhatsApp, the Login, Garage and Jobs at every Branch", async () => {
    profile();
    expect((await openProfile()).textContent).toBe("Rajesh Kumar");
    expect(backend.callsTo("GET /api/admin/customers/{id}")[0]?.path).toBe(`/api/admin/customers/${RAJESH}`);

    const contact = region("Contact");
    expect(within(contact).getByText("011-0000 1004")).toBeTruthy();
    expect(within(contact).getByRole("link", { name: "Call 011-0000 1004" }).textContent).toBe("Call");
    expect(within(contact).getByRole("link", { name: "WhatsApp 011-0000 1004" }).textContent).toBe("WhatsApp");
    expect(within(contact).getByRole("link", { name: "Call 011-0000 1004" }).getAttribute("href")).toBe(
      "tel:+601100001004",
    );
    expect(within(contact).getByRole("link", { name: "WhatsApp 011-0000 1004" }).getAttribute("href")).toBe(
      "https://wa.me/601100001004",
    );
    expect(within(contact).getByText("Active")).toBeTruthy();
    expect(within(contact).getByText("rajesh@example.test, verified")).toBeTruthy();
    expect(within(contact).getByText("English")).toBeTruthy();

    expect(items(within(region("Garage")).getByRole("list"))).toEqual(["Perodua Myvi · VBN 1234 · Small"]);

    const [here, there] = within(region("Jobs")).getAllByRole("listitem");
    expect(within(here!).getByRole("link", { name: "Job JR4P7Q2M" }).getAttribute("href")).toBe(`/jobs/${JOB_HERE}`);
    expect(here!.textContent).toContain("Cheras");
    expect(here!.textContent).toContain("Collected");
    expect(within(there!).queryByRole("link")).toBeNull();
    expect(within(there!).getByText("Job JK9W3X5T")).toBeTruthy();
    expect(within(there!).getByText("Read-only")).toBeTruthy();
    expect(there!.textContent).toContain("Kota Damansara");
  });

  it("lists the upcoming Bookings first, each linking to its Booking, read-only at another Branch", async () => {
    profile();
    await openProfile();
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(titles.slice(0, 2)).toEqual(["Contact", "Upcoming Bookings"]);

    const [here, there] = within(region("Upcoming Bookings")).getAllByRole("listitem");
    expect(within(here!).getByRole("link", { name: "Booking BK7M2Q4N" }).getAttribute("href")).toBe(
      `/bookings/${BOOKING_HERE}`,
    );
    expect(here!.textContent).toContain("Confirmed");
    expect(here!.textContent).toContain("Perodua Myvi");
    expect(here!.textContent).toContain("Cheras · Sat, 12 Dec 2026, 10:00");
    expect(within(there!).queryByRole("link")).toBeNull();
    expect(within(there!).getByText("Booking BK3T8V6W")).toBeTruthy();
    expect(within(there!).getByText("Read-only")).toBeTruthy();
    expect(there!.textContent).toContain("Waiting for the Deposit");
    expect(there!.textContent).toContain("Kota Damansara · Tue, 15 Dec 2026, 14:00");
  });

  it("shows the Points with the open Points Lots and movements, the Tier with its history, and the Vouchers", async () => {
    profile({
      points: { ...profileBody().points, pending: 120, onHold: 200, debt: 0 },
      tier: { ...profileBody().tier, tier: "black", heldUntil: myt("2027-03-01", "00:00") },
    });
    await openProfile();

    const points = region("Points");
    const facts = Object.fromEntries(
      within(points)
        .getAllByRole("term")
        .map((term) => [term.textContent, term.nextElementSibling?.textContent]),
    );
    expect(facts).toEqual({ Balance: "1,240", Pending: "120", "On hold": "200", "Points Debt": "0" });
    expect(items(within(points).getByRole("list", { name: "Open Points Lots" }))).toEqual([
      "Job · WG Detailing400 of 400 leftAvailableQualifyingEarned Fri, 20 Dec 2024 · expires Sun, 20 Dec 2026",
      "Goodwill · WG Detailing100 of 100 leftFrozenNot QualifyingEarned Sun, 5 Jan 2025 · expires Tue, 5 Jan 2027",
    ]);
    expect(items(within(points).getByRole("list", { name: "Movements" }))).toEqual([
      "Job · WG Detailing+660Tue, 9 Jun 2026, 16:30 · Balance after: 1,240",
    ]);

    const tier = region("Tier");
    expect(within(tier).getByText("660 Qualifying Points in the last 12 months")).toBeTruthy();
    expect(within(tier).getByText("Black by invitation until Mon, 1 Mar 2027")).toBeTruthy();
    expect(items(within(tier).getByRole("list", { name: "Tier history" }))).toEqual([
      "Gold to Silver · Monthly Tier check · Sun, 1 Mar 2026",
    ]);

    const vouchers = within(region("Vouchers")).getAllByRole("listitem");
    expect(vouchers.map((v) => v.textContent)).toEqual([
      "RM20 off a washActiveWG Detailing · until Mon, 1 Mar 2027",
      "Welcome Ceramic Coating VoucherUsedWG Detailing · until Sat, 1 Aug 2026",
    ]);
  });

  it("shows the latest Jobs and past Vouchers, fetching older ones only when asked", async () => {
    const body = profileBody();
    profile({ jobsNextCursor: "jobs-2", pastVouchersNextCursor: "vouchers-2" });
    const olderJob = { ...body.jobs[0]!, id: JOB_OLD, code: "JOLD0001" };
    const olderVoucher = {
      ...body.vouchers[1]!,
      id: VOUCHER_OLD,
      status: "expired",
      expiresAt: myt("2025-02-01", "12:00"),
    };
    backend.on("GET /api/admin/customers/{id}/jobs", { status: 200, body: { jobs: [olderJob], nextCursor: null } });
    backend.on("GET /api/admin/customers/{id}/vouchers/past", {
      status: 200,
      body: { vouchers: [olderVoucher], nextCursor: null },
    });
    await openProfile();

    const jobs = region("Jobs");
    expect(within(jobs).getByText("Showing the latest 2")).toBeTruthy();
    fireEvent.click(within(jobs).getByRole("button", { name: "Show older Jobs" }));
    expect(await within(jobs).findByText("Job JOLD0001")).toBeTruthy();
    expect(backend.callsTo("GET /api/admin/customers/{id}/jobs")[0]?.query.get("cursor")).toBe("jobs-2");
    expect(within(jobs).queryByRole("button", { name: "Show older Jobs" })).toBeNull();

    const vouchers = region("Vouchers");
    expect(within(vouchers).getByText("Showing the latest 1")).toBeTruthy();
    fireEvent.click(within(vouchers).getByRole("button", { name: "Show older Vouchers" }));
    await within(vouchers).findByText(/Sat, 1 Feb 2025/);
    expect(backend.callsTo("GET /api/admin/customers/{id}/vouchers/past")[0]?.query.get("cursor")).toBe("vouchers-2");
    expect(within(vouchers).getAllByRole("listitem")).toHaveLength(3);
  });

  it("says a merged record was merged, linking to the record kept", async () => {
    profile({ id: ROSNAH, name: "Rosnah", mergedInto: { id: ROSNAH_KEPT, name: "Rosnah binti Ali" } });
    await openProfile(ROSNAH);
    const merged = region("This record was merged");
    expect(within(merged).getByRole("link", { name: "Rosnah binti Ali" }).getAttribute("href")).toBe(
      `/customers/${ROSNAH_KEPT}`,
    );
  });

  it("says when there's nothing yet", async () => {
    profile({
      login: { status: "unclaimed", email: null, emailVerified: false },
      garage: [],
      bookings: [],
      jobs: [],
      points: { balance: 0, pending: 0, debt: 0, onHold: 0, lots: [], movements: [] },
      tier: { tier: "silver", qualifying: 0, heldUntil: null, history: [] },
      vouchers: [],
    });
    await openProfile();
    expect(within(region("Contact")).getByText("Not claimed yet")).toBeTruthy();
    for (const empty of [
      "No Vehicles yet.",
      "No upcoming Bookings.",
      "No Jobs yet.",
      "No open Points Lots.",
      "No movements yet.",
      "No Tier changes yet.",
      "No Vouchers.",
    ]) {
      expect(screen.getByText(empty)).toBeTruthy();
    }
  });

  it("shows a skeleton while loading, and the problem with a retry and trace ID when it fails", async () => {
    backend.on("GET /api/admin/customers/{id}", problemReply("internal", 500));
    renderInApp(<CustomerProfileScreen id={RAJESH} />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText("Trace ID: trace-0000")).toBeTruthy();
    profile();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Rajesh Kumar" })).toBeTruthy();
  });

  it("refuses a role that can't open Customers, or the actor's own Customer", async () => {
    backend.on("GET /api/admin/customers/{id}", problemReply("forbidden", 403));
    renderInApp(<CustomerProfileScreen id={RAJESH} />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  });

  it("reads in 中文", async () => {
    profile();
    await openProfile(RAJESH, "zh-CN");
    expect(within(region("联系方式")).getByRole("link", { name: "WhatsApp 011-0000 1004" })).toBeTruthy();
    expect(within(region("积分")).getByRole("list", { name: "未关闭的积分批次" }).textContent).toContain("工单");
    expect(within(region("工单")).getByText("只读")).toBeTruthy();
    expect(within(region("即将到来的预约")).getByRole("link", { name: "预约 BK7M2Q4N" })).toBeTruthy();
    expect(within(region("优惠券")).getByText("洗车减RM20")).toBeTruthy();
  });
});
