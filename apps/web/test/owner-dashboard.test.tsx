// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import BoardPage from "@/app/admin/(shell)/board/page";
import { OwnerDashboard } from "@/components/admin/dashboard/owner-dashboard";
import { WaitingForYou } from "@/components/admin/waiting";
import { adjustmentBody } from "./support/accountability";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { BRANCH, CATALOGUE, dashboardBody, emptyDashboardBody } from "./support/dashboard";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { refundBody } from "./support/refunds";
import { renderInApp } from "./support/render";

const signedIn = vi.hoisted(() => ({ role: "owner" }));
vi.mock("@/lib/server/backend", () => ({ requireMe: async () => ({ staff: { role: signedIn.role } }) }));
// the Board isn't under test here; it only marks where it sits
vi.mock("@/components/board/board-screen", () => ({ BoardScreen: () => <p>the Board</p> }));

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
  backend.on("GET /api/admin/dashboard", { status: 200, body: dashboardBody() });
  backend.on("GET /api/public/catalogue", { status: 200, body: CATALOGUE });
});

const block = (name: string) => screen.findByRole("region", { name });
const text = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
const cells = (table: HTMLElement) =>
  within(table)
    .getAllByRole("row")
    .map((r) => [...r.querySelectorAll("th, td")].map(text));

const branch = (id: string, en: string) => ({
  id,
  code: en.slice(0, 3),
  name: { en, ms: en, "zh-CN": en },
  doesFilm: true,
});
const BRANCHES = [
  branch(BRANCH.chr, "Cheras"),
  branch(BRANCH.kd, "Kota Damansara"),
  branch(BRANCH.okr, "Old Klang Road"),
];
const qcJob = (n: number) => ({ id: `0193b6c0-0000-7000-8000-${String(9100 + n).padStart(12, "0")}`, step: "qc" });

// what waits: open requests and each Branch's Jobs at QC, as the list endpoints give them
function waiting({
  refunds = [] as object[],
  adjustments = [] as object[],
  qc = {} as Record<string, number>,
  branches = BRANCHES,
}) {
  backend.on("GET /api/admin/branches", { status: 200, body: { branches } });
  backend.on("GET /api/admin/refund-requests", { status: 200, body: { refunds, nextCursor: null } });
  backend.on("GET /api/admin/adjustments", { status: 200, body: { adjustments, nextCursor: null } });
  backend.on("GET /api/admin/jobs", (call) => ({
    status: 200,
    body: {
      jobs: Array.from({ length: qc[call.query.get("branchId") ?? ""] ?? 0 }, (_, i) => qcJob(i)),
      nextCursor: null,
    },
  }));
}

const waitedFor = () =>
  waitFor(() => {
    for (const route of ["GET /api/admin/refund-requests", "GET /api/admin/adjustments", "GET /api/admin/jobs"]) {
      expect(backend.callsTo(route).length).toBeGreaterThan(0);
    }
  });

const linksIn = (region: HTMLElement) =>
  within(region)
    .getAllByRole("link")
    .map((a) => [text(a), a.getAttribute("href")]);

describe("Waiting for you", () => {
  it("opens the Dashboard with what waits on the Owner, each with a count and a link", async () => {
    waiting({
      refunds: [refundBody()],
      adjustments: [adjustmentBody(), adjustmentBody({ id: "0193b6c0-0000-7000-8000-000000009002" })],
      qc: { [BRANCH.chr]: 2 },
    });
    renderInApp(<OwnerDashboard />);
    const region = await block("Waiting for you");
    await waitFor(() => expect(within(region).getAllByRole("link")).toHaveLength(3));
    expect(linksIn(region)).toEqual([
      ["Refund Requests 1", "/refunds"],
      ["Adjustment Requests 2", "/adjustments"],
      ["Jobs at QC · Cheras 2", `/jobs?branch=${BRANCH.chr}&step=qc`],
    ]);
    const qcAsked = backend.callsTo("GET /api/admin/jobs").map((c) => c.query);
    expect(qcAsked.map((q) => q.get("step"))).toEqual(["qc", "qc", "qc"]);
    expect(qcAsked.map((q) => q.get("branchId")).sort()).toEqual([BRANCH.chr, BRANCH.kd, BRANCH.okr].sort());
    // it comes before the figures
    const today = await block("Today");
    expect(region.compareDocumentPosition(today) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows nothing when nothing waits", async () => {
    waiting({ refunds: [refundBody({ canApprove: false, canReject: false })] });
    renderInApp(<OwnerDashboard />);
    await block("Today");
    await waitedFor();
    expect(screen.queryByRole("region", { name: "Waiting for you" })).toBeNull();
  });

  it("opens a Branch Manager's Board with the Jobs at QC on their Branch, not the requests only the Owner decides", async () => {
    signedIn.role = "branch_manager";
    waiting({
      refunds: [refundBody({ canApprove: false, canReject: false })],
      adjustments: [adjustmentBody({ canApprove: false, canReject: false })],
      qc: { [BRANCH.chr]: 1 },
      branches: [BRANCHES[0]!],
    });
    renderInApp(await BoardPage({ searchParams: Promise.resolve({}) }));
    const region = await block("Waiting for you");
    expect(linksIn(region)).toEqual([["Jobs at QC · Cheras 1", `/jobs?branch=${BRANCH.chr}&step=qc`]]);
    // it comes before the Board
    const board = screen.getByText("the Board");
    expect(region.compareDocumentPosition(board) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("leaves the Board as it is for the other roles", async () => {
    signedIn.role = "front_desk";
    waiting({ refunds: [refundBody()], qc: { [BRANCH.chr]: 1 } });
    renderInApp(await BoardPage({ searchParams: Promise.resolve({}) }));
    screen.getByText("the Board");
    expect(screen.queryByRole("region", { name: "Waiting for you" })).toBeNull();
    expect(backend.callsTo("GET /api/admin/jobs")).toHaveLength(0);
  });

  it("reads in Malay and Chinese", async () => {
    waiting({ refunds: [refundBody()] });
    const { unmount } = renderInApp(<WaitingForYou />, "ms");
    expect(linksIn(await block("Menunggu anda"))).toEqual([["Permohonan bayaran balik 1", "/refunds"]]);
    unmount();
    renderInApp(<WaitingForYou />, "zh-CN");
    expect(linksIn(await block("等你处理"))).toEqual([["退款申请 1", "/refunds"]]);
  });
});

describe("the Owner dashboard", () => {
  it("shows today's Bookings and Bay use for every Branch", async () => {
    renderInApp(<OwnerDashboard />);
    const today = await block("Today");
    const cheras = within(today).getByRole("group", { name: "Cheras" });
    expect(within(cheras).getByText("7")).toBeTruthy();
    expect(within(cheras).getByText("24%")).toBeTruthy();
    expect(within(today).getByRole("group", { name: "Kota Damansara" })).toBeTruthy();
    expect(within(today).getByRole("group", { name: "Old Klang Road" })).toBeTruthy();
  });

  it("links each of today's Branches to its Board", async () => {
    renderInApp(<OwnerDashboard />);
    const today = await block("Today");
    expect(
      within(today)
        .getAllByRole("link")
        .map((a) => [text(a), a.getAttribute("href")]),
    ).toEqual([
      ["Cheras", `/board?branch=${BRANCH.chr}`],
      ["Kota Damansara", `/board?branch=${BRANCH.kd}`],
      ["Old Klang Road", `/board?branch=${BRANCH.okr}`],
    ]);
  });

  it("shows the Bay use the server worked out, and a dash for a Branch that's closed today", async () => {
    const body = dashboardBody();
    const [cheras, , okr] = body.today.branches;
    cheras!.bayUsePercent = 31;
    Object.assign(okr!, { closed: true, bayMinutesOpen: 0, bayMinutesBooked: 0, bayUsePercent: null });
    backend.on("GET /api/admin/dashboard", { status: 200, body });
    renderInApp(<OwnerDashboard />);
    const today = await block("Today");
    expect(within(within(today).getByRole("group", { name: "Cheras" })).getByText("31%")).toBeTruthy();
    const closed = within(today).getByRole("group", { name: "Old Klang Road" });
    expect(within(closed).getByText("Closed")).toBeTruthy();
    expect(within(closed).getByText("—")).toBeTruthy();
  });

  it("says so when there are no Branch figures for today", async () => {
    const body = dashboardBody();
    body.today.branches = [];
    backend.on("GET /api/admin/dashboard", { status: 200, body });
    renderInApp(<OwnerDashboard />);
    const today = await block("Today");
    expect(within(today).getByText("No figures for today yet.")).toBeTruthy();
    expect(within(today).queryByRole("group")).toBeNull();
  });

  it("only calls a Branch closed when the server says so", async () => {
    const body = dashboardBody();
    Object.assign(body.yesterday.branches[2]!, {
      bayMinutesOpen: 0,
      bayMinutesBooked: 0,
      bayUsePercent: null,
      takings: [],
    });
    backend.on("GET /api/admin/dashboard", { status: 200, body });
    renderInApp(<OwnerDashboard />);
    const yesterday = await block("Yesterday");
    const okr = within(yesterday).getByRole("group", { name: "Old Klang Road" });
    expect(within(okr).queryByText("Closed")).toBeNull();
    expect(within(okr).getByText("No payments were taken.")).toBeTruthy();
  });

  it("reconciles yesterday's takings per Branch and method, refunds, voids and replacements included", async () => {
    renderInApp(<OwnerDashboard />);
    const yesterday = await block("Yesterday");
    const cheras = within(yesterday).getByRole("grid", { name: "Cheras" });
    expect(cells(cheras)).toEqual([
      ["Method", "Taken", "Refunded", "Voided", "Replaced"],
      ["DuitNow QR", "RM 1,234.56", "RM 50.00", "—", "—"],
      ["Credit card", "RM 997.50", "—", "RM 400.00", "RM 400.00"],
    ]);

    // the Branch was shut, so there's nothing to reconcile
    const kd = within(yesterday).getByRole("group", { name: "Kota Damansara" });
    expect(within(kd).getByText("Closed")).toBeTruthy();

    const noBranch = within(yesterday).getByRole("grid", { name: "No Branch (car sales)" });
    expect(cells(noBranch)[1]).toEqual(["Financing", "RM 158,000.00", "—", "—", "—"]);
  });

  it.each([
    ["en", "Yesterday", "RM 1,234.56"],
    ["ms", "Semalam", "RM 1,234.56"],
    ["zh-CN", "昨天", "RM 1,234.56"],
  ] as const)("shows money from sen as RM in %s", async (locale, title, amount) => {
    renderInApp(<OwnerDashboard />, locale);
    const yesterday = await block(title);
    expect(within(yesterday).getAllByText(amount).length).toBeGreaterThan(0);
  });
});

describe("revenue", () => {
  it("charts 13 months by Branch and breaks the picked month down by Service", async () => {
    renderInApp(<OwnerDashboard />);
    const revenue = await block("Revenue");
    const chart = within(revenue).getByRole("group", { name: "Revenue by month" });
    const bars = within(chart).getAllByRole("button");
    expect(bars.map((b) => b.getAttribute("aria-label")?.split(":")[0])).toEqual([
      "Dec 25",
      "Jan 26",
      "Feb 26",
      "Mar 26",
      "Apr 26",
      "May 26",
      "Jun 26",
      "Jul 26",
      "Aug 26",
      "Sept 26",
      "Oct 26",
      "Nov 26",
      "Dec 26",
    ]);
    expect(bars.at(-1)!.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(bars[3]!);
    expect(bars[3]!.getAttribute("aria-pressed")).toBe("true");
    expect(bars.at(-1)!.getAttribute("aria-pressed")).toBe("false");
  });

  it("shows each Branch's Services month on month", async () => {
    const body = dashboardBody();
    body.revenue.months[0]!.branches[2]!.services = [];
    backend.on("GET /api/admin/dashboard", { status: 200, body });
    renderInApp(<OwnerDashboard />);
    const revenue = await block("Revenue");
    fireEvent.click(within(revenue).getByRole("button", { name: "Show by Service" }));
    const services = within(revenue).getByRole("grid", { name: "By Service, month on month" });
    await waitFor(() => expect(text(services)).toContain("Full Car PPF"));
    const rows = cells(services);
    expect(rows[0]).toEqual([
      "Branch",
      "Service",
      "Dec 25",
      "Jan 26",
      "Feb 26",
      "Mar 26",
      "Apr 26",
      "May 26",
      "Jun 26",
      "Jul 26",
      "Aug 26",
      "Sept 26",
      "Oct 26",
      "Nov 26",
      "Dec 26",
    ]);
    expect(rows.slice(1).map((r) => r.slice(0, 2))).toEqual([
      ["Cheras", "Fine Polish"],
      ["Cheras", "Car Wash"],
      ["Kota Damansara", "Full Car PPF"],
      ["Old Klang Road", "Car Wash"],
    ]);
    expect(rows[1]!.slice(2, 5)).toEqual(["RM 25,000.00", "RM 25,100.00", "RM 25,200.00"]);
    expect(rows[1]!.at(-1)).toBe("RM 26,200.00");
    expect(rows[4]!.slice(2, 4)).toEqual(["—", "RM 18,000.00"]);

    fireEvent.click(screen.getByRole("radio", { name: "Kota Damansara" }));
    expect(
      cells(services)
        .slice(1)
        .map((r) => r.slice(0, 2)),
    ).toEqual([["Kota Damansara", "Full Car PPF"]]);
  });

  it("keeps the By Service table folded until asked", async () => {
    renderInApp(<OwnerDashboard />);
    const revenue = await block("Revenue");
    const toggle = within(revenue).getByRole("button", { name: "Show by Service" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(within(revenue).queryByRole("grid", { name: "By Service, month on month" })).toBeNull();

    fireEvent.click(toggle);
    expect(within(revenue).getByRole("grid", { name: "By Service, month on month" })).toBeTruthy();
    fireEvent.click(within(revenue).getByRole("button", { name: "Hide by Service" }));
    expect(within(revenue).queryByRole("grid", { name: "By Service, month on month" })).toBeNull();
  });

  it("has a table view of the same months", async () => {
    renderInApp(<OwnerDashboard />);
    const revenue = await block("Revenue");
    fireEvent.click(within(revenue).getByRole("radio", { name: "Table" }));
    const table = within(revenue).getByRole("grid", { name: "Revenue by month" });
    const rows = cells(table);
    expect(rows).toHaveLength(14);
    expect(rows[0]).toEqual(["Month", "Cheras", "Kota Damansara", "Old Klang Road"]);
    expect(rows.at(-1)).toEqual(["Dec 26", "RM 41,200.00", "RM 30,000.00", "RM 18,000.00"]);
  });

  it("keeps a Branch's colour when the switch narrows to it", async () => {
    renderInApp(<OwnerDashboard />);
    const revenue = await block("Revenue");
    const colourOf = (name: string) =>
      within(revenue)
        .getByText(name, { selector: "[data-series] *" })
        .closest("[data-series]")!
        .getAttribute("data-series");
    expect(colourOf("Old Klang Road")).toBe("3");
    fireEvent.click(screen.getByRole("radio", { name: "Old Klang Road" }));
    expect(colourOf("Old Klang Road")).toBe("3");
    expect(within(revenue).queryByText("Cheras", { selector: "[data-series] *" })).toBeNull();
  });
});

describe("the other blocks", () => {
  it("shows this week's no-shows with the Deposits kept and refunded", async () => {
    renderInApp(<OwnerDashboard />);
    const noShows = await block("No-shows this week");
    const cheras = within(noShows).getByRole("group", { name: "Cheras" });
    expect(text(cheras)).toContain("2");
    expect(text(cheras)).toContain("RM 200.00");
  });

  it("shows the Points owed per Company in Points and RM, and the flows between them", async () => {
    renderInApp(<OwnerDashboard />);
    const owed = await block("Points owed");
    const detailing = within(owed).getByRole("group", { name: "WG Detailing" });
    expect(text(detailing)).toContain("250,000");
    expect(text(detailing)).toContain("RM 12,500.00");
    expect(
      within(owed)
        .getByText(/Wheelersgate Automotives → WG Detailing/)
        .closest("li")!.textContent,
    ).toContain("3,650");
  });

  it("shows this month's Bays and Jobs, with the Jobs still open by step", async () => {
    renderInApp(<OwnerDashboard />);
    const bays = await block("Bays and Jobs");
    const cheras = within(bays).getByRole("group", { name: "Cheras" });
    expect(text(cheras)).toContain("55%");
    expect(text(cheras)).toContain("140");
    expect(text(cheras)).toContain("In progress");
  });

  it("shows new and returning Customers, the Tiers and the top Customers", async () => {
    renderInApp(<OwnerDashboard />);
    const customers = await block("Customers");
    expect(text(customers)).toContain("18");
    expect(text(customers)).toContain("95");
    const tiers = within(customers).getByRole("list", { name: "Customers per Tier" });
    expect(text(tiers)).toContain("Black4");
    const top = within(customers).getByRole("list", { name: "Top Customers" });
    expect(within(top).getAllByRole("listitem").map(text)).toEqual([
      expect.stringMatching(/Lim Kah Wai.*Black.*RM 32,100\.00/),
      expect.stringMatching(/Nurul Aina.*Platinum.*RM 18,000\.00/),
    ]);
  });

  it("shows WG Club Points issued, spent and expired, and the RM still owed", async () => {
    renderInApp(<OwnerDashboard />);
    const club = await block("WG Club");
    expect(text(club)).toContain("1,900,000");
    expect(text(club)).toContain("57,000");
    expect(text(club)).toContain("RM 14,550.00");
  });

  it("shows the Showroom's Listings, Stock value and car sales", async () => {
    renderInApp(<OwnerDashboard />);
    const showroom = await block("Showroom");
    expect(text(within(showroom).getByRole("group", { name: "Listings" }))).toMatch(/Available6.*Reserved2.*Sold4/);
    expect(text(showroom)).toContain("RM 1,520,000.00");
    expect(text(showroom)).toContain("RM 158,000.00");
  });
});

describe("the dashboard's states", () => {
  it("shows a skeleton shaped like the dashboard while loading", async () => {
    let release = () => {};
    backend.on(
      "GET /api/admin/dashboard",
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 200, body: dashboardBody() });
        }),
    );
    renderInApp(<OwnerDashboard />);
    expect(screen.getByRole("status", { name: "Loading the dashboard" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/admin/dashboard")).toHaveLength(1));
    release();
    expect(await block("Today")).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Loading the dashboard" })).toBeNull();
  });

  it("shows the problem in the user's language, its trace id and a retry", async () => {
    backend.on("GET /api/admin/dashboard", problemReply("internal", 500));
    renderInApp(<OwnerDashboard />, "ms");
    expect(await screen.findByText("Ada masalah di pihak kami.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();

    backend.on("GET /api/admin/dashboard", { status: 200, body: dashboardBody() });
    fireEvent.click(screen.getByRole("button", { name: "Cuba lagi" }));
    expect(await block("Hari ini")).toBeTruthy();
  });

  it("says so when the role isn't allowed to see it", async () => {
    backend.on("GET /api/admin/dashboard", problemReply("forbidden", 403));
    renderInApp(<OwnerDashboard />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says when there's nothing to show yet", async () => {
    backend.on("GET /api/admin/dashboard", { status: 200, body: emptyDashboardBody() });
    renderInApp(<OwnerDashboard />);
    expect(await screen.findByRole("heading", { name: "Nothing to show yet" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Today" })).toBeNull();
  });
});

describe("switching Branch", () => {
  it("narrows the Branch blocks to one Branch and back", async () => {
    renderInApp(<OwnerDashboard />);
    const today = await block("Today");
    fireEvent.click(screen.getByRole("radio", { name: "Cheras" }));

    expect(within(today).getByRole("group", { name: "Cheras" })).toBeTruthy();
    expect(within(today).queryByRole("group", { name: "Old Klang Road" })).toBeNull();
    const yesterday = await block("Yesterday");
    expect(within(yesterday).queryByRole("grid", { name: "No Branch (car sales)" })).toBeNull();
    expect(within(yesterday).queryByRole("group", { name: "Kota Damansara" })).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "All Branches" }));
    expect(within(today).getByRole("group", { name: "Old Klang Road" })).toBeTruthy();
    expect(within(yesterday).getByRole("grid", { name: "No Branch (car sales)" })).toBeTruthy();
    // one fetch: switching only changes what's shown
    expect(backend.callsTo("GET /api/admin/dashboard")).toHaveLength(1);
  });
});
