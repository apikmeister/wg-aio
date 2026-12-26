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
const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const openDisclosure = (region: HTMLElement, name: string | RegExp) => {
  const trigger = within(region).getByRole("button", { name });
  if (trigger.getAttribute("aria-expanded") !== "true") fireEvent.click(trigger);
  return trigger;
};
const takenByBranch = (yesterday: HTMLElement) =>
  within(within(yesterday).getByRole("list", { name: "Taken by Branch" }))
    .getAllByRole("listitem")
    .map(text);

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

// what waits: open requests and each Branch's Jobs at QC or with a Problem, as the list endpoints give them
function waiting({
  refunds = [] as object[],
  adjustments = [] as object[],
  qc = {} as Record<string, number>,
  problems = {} as Record<string, number>,
  branches = BRANCHES,
}) {
  backend.on("GET /api/admin/branches", { status: 200, body: { branches } });
  backend.on("GET /api/admin/refund-requests", { status: 200, body: { refunds, nextCursor: null } });
  backend.on("GET /api/admin/adjustments", { status: 200, body: { adjustments, nextCursor: null } });
  backend.on("GET /api/admin/jobs", ({ query }) => {
    const counts = query.get("problem") === "open" ? problems : qc;
    const jobs = Array.from({ length: counts[query.get("branchId") ?? ""] ?? 0 }, (_, i) => qcJob(i));
    return { status: 200, body: { jobs, nextCursor: null } };
  });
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
    backend.on("GET /api/public/clock", { status: 200, body: { now: "2026-12-12T08:00:00+08:00" } });
    renderInApp(<OwnerDashboard />);
    const region = await block("Waiting for you");
    await waitFor(() => expect(within(region).getAllByRole("link")).toHaveLength(3));
    await within(region).findByText(/oldest 8 days/);
    // what they add up to and how long the oldest has waited, on the Demo Clock
    expect(linksIn(region)).toEqual([
      ["Refund RequestsRM 1,050.00 · oldest 8 days 1", "/refunds"],
      ["Adjustment Requests+1,600 Points · oldest 14 hours 2", "/adjustments"],
      ["Jobs at QC · Cheras 2", `/jobs?branch=${BRANCH.chr}&step=qc`],
    ]);
    const qcAsked = backend
      .callsTo("GET /api/admin/jobs")
      .map((c) => c.query)
      .filter((q) => q.has("step"));
    expect(qcAsked.map((q) => q.get("step"))).toEqual(["qc", "qc", "qc"]);
    expect(qcAsked.map((q) => q.get("branchId")).sort()).toEqual([BRANCH.chr, BRANCH.kd, BRANCH.okr].sort());
    // it comes before the figures
    const yesterday = await block("Yesterday");
    expect(region.compareDocumentPosition(yesterday) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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
      problems: { [BRANCH.chr]: 1 },
      branches: [BRANCHES[0]!],
    });
    renderInApp(await BoardPage({ searchParams: Promise.resolve({}) }));
    const region = await block("Waiting for you");
    await waitFor(() =>
      expect(linksIn(region)).toEqual([
        ["Problems reported · Cheras 1", `/jobs?branch=${BRANCH.chr}&problem=open`],
        ["Jobs at QC · Cheras 1", `/jobs?branch=${BRANCH.chr}&step=qc`],
      ]),
    );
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
    expect(linksIn(await block("Menunggu anda"))).toEqual([["Permohonan bayaran balikRM 1,050.00 1", "/refunds"]]);
    unmount();
    renderInApp(<WaitingForYou />, "zh-CN");
    expect(linksIn(await block("等你处理"))).toEqual([["退款申请RM 1,050.00 1", "/refunds"]]);
  });
});

describe("the Owner dashboard", () => {
  it("puts yesterday's money first, then today, then the revenue", async () => {
    renderInApp(<OwnerDashboard />);
    const yesterday = await block("Yesterday");
    const today = await block("Today");
    const revenue = await block("Branch revenue");
    expect(follows(yesterday, today)).toBe(true);
    expect(follows(today, revenue)).toBe(true);
    expect(follows(revenue, await block("No-shows this week"))).toBe(true);
  });

  it("shows today's Bookings and Bay use for every Branch", async () => {
    renderInApp(<OwnerDashboard />);
    const today = await block("Today");
    const cheras = within(today).getByRole("group", { name: "Cheras" });
    expect(within(cheras).getByText("7")).toBeTruthy();
    expect(within(cheras).getByText("24%")).toBeTruthy();
    expect(text(cheras)).toContain("Bay use today");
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
      netSen: 0,
    });
    backend.on("GET /api/admin/dashboard", { status: 200, body });
    renderInApp(<OwnerDashboard />);
    const yesterday = await block("Yesterday");
    expect(takenByBranch(yesterday)).toEqual([
      "Cheras12% above usualRM 2,232.06",
      "Kota DamansaraClosed",
      "Old Klang Road53% below usual—",
      "No Branch (car sales)RM 158,000.00",
    ]);

    fireEvent.click(screen.getByRole("radio", { name: "Old Klang Road" }));
    expect(within(yesterday).queryByText("Closed")).toBeNull();
    expect(within(yesterday).getByText("No payments were taken.")).toBeTruthy();
  });

  it("leads yesterday with the server's total, then each Branch's", async () => {
    const body = dashboardBody();
    // not what the Branches add up to, so a sum in the browser would show
    body.yesterday.netSen = 99_999_99;
    backend.on("GET /api/admin/dashboard", { status: 200, body });
    renderInApp(<OwnerDashboard />);
    const yesterday = await block("Yesterday");
    expect(text(within(yesterday).getByText("Taken, all Branches").closest("dl")!)).toBe(
      "Taken, all BranchesRM 99,999.99",
    );
    // the Branch was shut, so there's nothing to reconcile
    expect(takenByBranch(yesterday)).toEqual([
      "Cheras12% above usualRM 2,232.06",
      "Kota DamansaraClosed",
      "Old Klang Road53% below usualRM 610.00",
      "No Branch (car sales)RM 158,000.00",
    ]);
    expect(within(yesterday).queryByRole("group")).toBeNull();
  });

  it("sets yesterday against a usual day, and marks a Branch that took less than half", async () => {
    renderInApp(<OwnerDashboard />);
    const yesterday = await block("Yesterday");
    within(yesterday).getByText("14% below a usual Friday (RM 3,300.00) · open Branches only · car sales left out");
    expect(within(yesterday).getByText("53% below usual").closest(".chip")).toBeTruthy();
    expect(within(yesterday).getByText("12% above usual").closest(".chip")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Cheras" }));
    within(yesterday).getByText("12% above a usual Friday (RM 2,000.00)");
    // shut yesterday, so there's nothing to compare
    fireEvent.click(screen.getByRole("radio", { name: "Kota Damansara" }));
    expect(within(yesterday).queryByText(/usual/)).toBeNull();
  });

  it("reconciles yesterday's takings per Branch and method behind a fold, Net first", async () => {
    renderInApp(<OwnerDashboard />);
    const yesterday = await block("Yesterday");
    const trigger = within(yesterday).getByRole("button", { name: "By payment method" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(within(yesterday).queryByRole("grid")).toBeNull();

    fireEvent.click(trigger);
    expect(within(yesterday).getAllByRole("heading", { level: 3 }).map(text)).toEqual([
      "By payment method",
      "Cheras",
      "Old Klang Road",
      "No Branch (car sales)",
    ]);
    expect(cells(within(yesterday).getByRole("grid", { name: "Cheras" }))).toEqual([
      ["Method", "Net", "Taken", "Refunded", "Voided", "Replaced"],
      ["DuitNow QR", "RM 1,234.56", "RM 1,284.56", "RM 50.00", "—", "—"],
      ["Credit card", "RM 997.50", "RM 997.50", "—", "RM 400.00", "RM 400.00"],
    ]);
    // nothing refunded, voided or replaced, so only Net
    expect(cells(within(yesterday).getByRole("grid", { name: "Old Klang Road" }))).toEqual([
      ["Method", "Net"],
      ["FPX", "RM 610.00"],
    ]);
    // closed with nothing taken, so no table
    expect(within(yesterday).queryByRole("grid", { name: "Kota Damansara" })).toBeNull();
    expect(cells(within(yesterday).getByRole("grid", { name: "No Branch (car sales)" }))).toEqual([
      ["Method", "Net"],
      ["Financing", "RM 158,000.00"],
    ]);
  });

  it("calls a Branch's card payments online ones, but not a car sale's", async () => {
    const body = dashboardBody();
    const card = { method: "card" as const, sen: 5000, paidSen: 5000, refundedSen: 0, voidedSen: 0, replacementSen: 0 };
    body.yesterday.branches[2]!.takings.push(card);
    body.yesterday.noBranch.takings.push(card);
    backend.on("GET /api/admin/dashboard", { status: 200, body });
    renderInApp(<OwnerDashboard />);
    const yesterday = await block("Yesterday");
    openDisclosure(yesterday, "By payment method");
    expect(cells(within(yesterday).getByRole("grid", { name: "Old Klang Road" })).at(-1)).toEqual([
      "Card, online",
      "RM 50.00",
    ]);
    expect(cells(within(yesterday).getByRole("grid", { name: "No Branch (car sales)" })).at(-1)).toEqual([
      "Card",
      "RM 50.00",
    ]);
  });

  it.each([
    ["en", "Yesterday", "RM 160,842.06"],
    ["ms", "Semalam", "RM 160,842.06"],
    ["zh-CN", "昨天", "RM 160,842.06"],
  ] as const)("shows money from sen as RM in %s", async (locale, title, amount) => {
    renderInApp(<OwnerDashboard />, locale);
    const yesterday = await block(title);
    expect(within(yesterday).getAllByText(amount).length).toBeGreaterThan(0);
  });
});

const MONTHS = [
  "Dec 2025",
  "Jan 2026",
  "Feb 2026",
  "Mar 2026",
  "Apr 2026",
  "May 2026",
  "Jun 2026",
  "Jul 2026",
  "Aug 2026",
  "Sept 2026",
  "Oct 2026",
  "Nov 2026",
  "Dec 2026",
];

// the picked month's figures, under the chart
const pickedStrip = (revenue: HTMLElement) => revenue.querySelector<HTMLElement>("[aria-live]")!;

describe("revenue", () => {
  it("charts 13 months by Branch, the running one marked as so far", async () => {
    renderInApp(<OwnerDashboard />);
    const revenue = await block("Branch revenue");
    const chart = within(revenue).getByRole("group", { name: "Branch revenue by month" });
    const bars = within(chart).getAllByRole("button");
    // asOf is in December 2026, so that month isn't over
    expect(bars.map((b) => b.getAttribute("aria-label")?.split(":")[0])).toEqual([
      ...MONTHS.slice(0, -1),
      "Dec 2026 so far",
    ]);
    expect(bars.at(-1)!.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(bars[3]!);
    expect(bars[3]!.getAttribute("aria-pressed")).toBe("true");
    expect(bars.at(-1)!.getAttribute("aria-pressed")).toBe("false");
  });

  it("heads the chart with the server's total for the months, or the one Branch's", async () => {
    const body = dashboardBody();
    // not what the months add up to, so a sum in the browser would show
    body.revenue.totals.sen = 123_456_78;
    backend.on("GET /api/admin/dashboard", { status: 200, body });
    renderInApp(<OwnerDashboard />);
    const revenue = await block("Branch revenue");
    const total = (name: string) => text(within(revenue).getByText(name).closest("div")!);
    expect(total("All Branches, last 13 months")).toBe("All Branches, last 13 monthsRM 123,456.78");
    expect(total("Car sales, last 13 months")).toBe(
      "Car sales, last 13 monthsRM 158,000.001 car, not part of Branch revenue",
    );

    fireEvent.click(screen.getByRole("radio", { name: "Kota Damansara" }));
    expect(total("Kota Damansara, last 13 months")).toBe("Kota Damansara, last 13 monthsRM 390,000.00");
    // no car is sold at a Branch
    expect(within(revenue).queryByText("Car sales, last 13 months")).toBeNull();
  });

  it("shows the picked month's total and each Branch's under the chart", async () => {
    const body = dashboardBody();
    // the month's total is the server's too
    body.revenue.months[3]!.sen = 1_000_00;
    backend.on("GET /api/admin/dashboard", { status: 200, body });
    renderInApp(<OwnerDashboard />);
    const revenue = await block("Branch revenue");
    const strip = () => pickedStrip(revenue);
    expect(text(strip())).toMatch(/^Dec 2026 so farRM 89,200\.00/);

    fireEvent.click(
      within(within(revenue).getByRole("group", { name: "Branch revenue by month" })).getAllByRole("button")[3]!,
    );
    expect(text(strip())).toMatch(/^Mar 2026RM 1,000\.00/);
    expect(within(strip()).getAllByRole("listitem").map(text)).toEqual([
      "CherasRM 40,300.00",
      "Kota DamansaraRM 30,000.00",
      "Old Klang RoadRM 18,000.00",
    ]);

    fireEvent.click(screen.getByRole("radio", { name: "Cheras" }));
    expect(text(strip())).toMatch(/^Mar 2026RM 40,300\.00/);
    expect(within(strip()).queryByRole("list")).toBeNull();
  });

  it("sets the running month against the same days last month", async () => {
    renderInApp(<OwnerDashboard />);
    const strip = pickedStrip(await block("Branch revenue"));
    expect(text(strip)).toMatch(/1\s?–\s?11 Dec is 5% below 1\s?–\s?11 Nov/);
    fireEvent.click(screen.getByRole("radio", { name: "Kota Damansara" }));
    expect(text(strip)).toMatch(/11 Dec is the same as/);
    fireEvent.click(screen.getByRole("radio", { name: "Old Klang Road" }));
    expect(text(strip)).not.toContain("11 Nov");

    // a finished month stands on its own
    fireEvent.click(screen.getByRole("radio", { name: "All Branches" }));
    fireEvent.click(screen.getByRole("button", { name: /^Mar 2026/ }));
    expect(text(strip)).not.toContain("11 Nov");
  });

  it("ranks the picked month's Services, biggest first, behind a fold", async () => {
    const body = dashboardBody();
    // the server's totals rank them, not a sum here
    body.revenue.months[0]!.services = [{ code: "full_ppf", sen: 3_000_000 }];
    backend.on("GET /api/admin/dashboard", { status: 200, body });
    renderInApp(<OwnerDashboard />);
    const revenue = await block("Branch revenue");
    openDisclosure(revenue, "By Service, Dec 2026 so far");
    const services = () => within(revenue).getByRole("list", { name: /^By Service, / });
    await waitFor(() => expect(text(services())).toContain("Full Car PPF"));
    expect(within(services()).getAllByRole("listitem").map(text)).toEqual([
      "Car WashCheras RM 15,000.00 · Old Klang Road RM 18,000.00RM 33,000.00",
      "Full Car PPFKota Damansara RM 30,000.00RM 30,000.00",
      "Fine PolishCheras RM 26,200.00RM 26,200.00",
    ]);

    fireEvent.click(
      within(within(revenue).getByRole("group", { name: "Branch revenue by month" })).getAllByRole("button")[0]!,
    );
    expect(within(revenue).getByRole("button", { name: "By Service, Dec 2025" })).toBeTruthy();
    expect(within(services()).getAllByRole("listitem").map(text)).toEqual([
      "Full Car PPFKota Damansara RM 30,000.00RM 30,000.00",
    ]);

    // one Branch, so no Branch name under each
    fireEvent.click(screen.getByRole("radio", { name: "Kota Damansara" }));
    expect(within(services()).getAllByRole("listitem").map(text)).toEqual(["Full Car PPFRM 30,000.00"]);
  });

  it("keeps the By Service list folded until asked", async () => {
    renderInApp(<OwnerDashboard />);
    const revenue = await block("Branch revenue");
    const toggle = within(revenue).getByRole("button", { name: "By Service, Dec 2026 so far" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(within(revenue).queryByRole("list", { name: "By Service, Dec 2026 so far" })).toBeNull();

    fireEvent.click(toggle);
    expect(within(revenue).getByRole("list", { name: "By Service, Dec 2026 so far" })).toBeTruthy();
    fireEvent.click(toggle);
    expect(within(revenue).queryByRole("list", { name: "By Service, Dec 2026 so far" })).toBeNull();
  });

  it("has a table view of the same months, with the server's month totals", async () => {
    const body = dashboardBody();
    body.revenue.months.at(-1)!.sen = 123_456_78;
    backend.on("GET /api/admin/dashboard", { status: 200, body });
    renderInApp(<OwnerDashboard />);
    const revenue = await block("Branch revenue");
    fireEvent.click(within(revenue).getByRole("radio", { name: "Table" }));
    const table = within(revenue).getByRole("grid", { name: "Branch revenue by month" });
    const rows = cells(table);
    expect(rows).toHaveLength(14);
    expect(rows[0]).toEqual(["Month", "All Branches", "Cheras", "Kota Damansara", "Old Klang Road"]);
    expect(rows.slice(1).map((r) => r[0])).toEqual([...MONTHS.slice(0, -1), "Dec 2026 so far"]);
    expect(rows.at(-1)).toEqual(["Dec 2026 so far", "RM 123,456.78", "RM 41,200.00", "RM 30,000.00", "RM 18,000.00"]);

    fireEvent.click(screen.getByRole("radio", { name: "Cheras" }));
    expect(cells(within(revenue).getByRole("grid", { name: "Branch revenue by month" }))[0]).toEqual([
      "Month",
      "Cheras",
    ]);
  });

  it("keeps a Branch's colour when the switch narrows to it", async () => {
    renderInApp(<OwnerDashboard />);
    const revenue = await block("Branch revenue");
    const colours = (name: string) =>
      within(revenue)
        .getAllByText(name, { selector: "[data-series] *" })
        .map((el) => el.closest("[data-series]")!.getAttribute("data-series"));
    const chart = within(revenue).getByRole("group", { name: "Branch revenue by month" });
    const barColours = () => [
      ...new Set([...chart.querySelectorAll("[data-series]")].map((el) => el.getAttribute("data-series"))),
    ];
    expect(colours("Old Klang Road")).toEqual(["3", "3"]);
    expect(barColours()).toEqual(["1", "2", "3"]);

    fireEvent.click(screen.getByRole("radio", { name: "Old Klang Road" }));
    expect(barColours()).toEqual(["3"]);
    // one Branch needs no legend
    expect(within(revenue).queryByText("Old Klang Road", { selector: "[data-series] *" })).toBeNull();
    expect(within(revenue).queryByText("Cheras", { selector: "[data-series] *" })).toBeNull();
  });
});

describe("the other blocks", () => {
  it("folds the other blocks behind a button on a phone, and opens them on a tap", async () => {
    renderInApp(<OwnerDashboard />);
    await block("No-shows this week");
    const more = screen.getByRole("button", { name: /^More figures/ });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    const blocks = document.getElementById(more.getAttribute("aria-controls")!)!;
    expect(blocks.className).toMatch(/(^| )hidden( |$)/);
    expect(blocks.className).toContain("lg:grid");
    fireEvent.click(more);
    const fewer = screen.getByRole("button", { name: "Fewer figures" });
    expect(fewer.getAttribute("aria-expanded")).toBe("true");
    expect(blocks.className).not.toMatch(/(^| )hidden( |$)/);
  });

  it("shows this week's no-shows with the Deposits kept and refunded", async () => {
    renderInApp(<OwnerDashboard />);
    const noShows = await block("No-shows this week");
    expect(cells(within(noShows).getByRole("grid"))).toEqual([
      ["Branch", "No-shows", "Deposits kept", "Deposits refunded"],
      ["Cheras", "2", "RM 200.00", "—"],
      ["Kota Damansara", "1", "RM 100.00", "—"],
      ["Old Klang Road", "0", "—", "—"],
    ]);
    fireEvent.click(screen.getByRole("radio", { name: "Old Klang Road" }));
    expect(within(noShows).getByText("No no-shows this week.")).toBeTruthy();
  });

  it("leads the Points owed with the RM, then each Company's share", async () => {
    renderInApp(<OwnerDashboard />);
    const owed = await block("Points owed");
    expect(within(owed).getByText("Right now")).toBeTruthy();
    expect(text(within(owed).getByText("Owed to Customers").closest("dl")!)).toBe(
      "Owed to CustomersRM 14,550.00291,000 Points",
    );
    expect(
      within(within(owed).getByRole("list", { name: "Points owed by Company" }))
        .getAllByRole("listitem")
        .map(text),
    ).toEqual(["Wheelersgate Automotives41,000 PointsRM 2,050.00", "WG Detailing250,000 PointsRM 12,500.00"]);
    // issued, spent and expired are in Reports
    expect(screen.queryByRole("region", { name: "WG Club" })).toBeNull();
  });

  it("features the Points that crossed between the Companies, on a phone too", async () => {
    renderInApp(<OwnerDashboard />);
    const crossed = await block("Points across both Companies");
    expect(text(crossed)).toContain("14Customers have earned Points at one Company and spent them at the other");
    expect(within(crossed).getAllByRole("listitem").map(text)).toEqual([
      "Wheelersgate AutomotivesEarned here3,650 PointsWG DetailingRM 182.50 spent here",
      "WG DetailingEarned here1,200 PointsWheelersgate AutomotivesRM 60.00 spent here",
    ]);
    expect(within(crossed).getByRole("link").getAttribute("href")).toBe("/reports?range=last12Months#report-flows");
    // above the figures a phone folds away
    expect(follows(crossed, screen.getByRole("button", { name: /^More figures/ }))).toBe(true);
  });

  it("says so when no Points have crossed yet", async () => {
    const body = dashboardBody();
    body.crossCompany = { customers: 0, flows: [] };
    backend.on("GET /api/admin/dashboard", { status: 200, body });
    renderInApp(<OwnerDashboard />);
    const crossed = await block("Points across both Companies");
    expect(within(crossed).getByText(/^No Customer has earned Points at one Company/)).toBeTruthy();
    expect(within(crossed).queryByRole("list")).toBeNull();
  });

  it("shows this month's Bays and Jobs, with the Jobs still open by step", async () => {
    renderInApp(<OwnerDashboard />);
    const bays = await block("Bays and Jobs");
    expect(cells(within(bays).getByRole("grid"))).toEqual([
      ["Branch", "Bay use this month", "Jobs collected", "Jobs still open"],
      ["Cheras", "55%48% in Nov 2026", "140", "2 In progress"],
      ["Kota Damansara", "45%50% in Nov 2026", "110", "—"],
      // nothing last month to set it against
      ["Old Klang Road", "31%", "60", "—"],
    ]);
  });

  it("shows new and returning Customers, the Tiers and the top Customers", async () => {
    renderInApp(<OwnerDashboard />);
    const customers = await block("Customers");
    expect(text(customers)).toContain("18");
    expect(text(customers)).toContain("95");
    const tiers = within(customers).getByRole("list", { name: "Customers per Tier" });
    expect(text(tiers)).toContain("Black4");
    const top = within(customers).getByRole("list", { name: "Top Customers, last 12 months" });
    expect(within(top).getAllByRole("listitem").map(text)).toEqual([
      expect.stringMatching(/Lim Kah Wai.*Black.*RM 32,100\.00/),
      expect.stringMatching(/Nurul Aina.*Platinum.*RM 18,000\.00/),
    ]);
    expect(within(top).getByRole("link", { name: "Lim Kah Wai" }).getAttribute("href")).toBe(
      "/customers/0193b6c0-0000-7000-8000-000000000301",
    );
  });

  it("leads from each block to its report or list", async () => {
    renderInApp(<OwnerDashboard />);
    await block("Yesterday");
    const href = (name: string) => screen.getByRole("link", { name }).getAttribute("href");
    expect(href("Yesterday")).toBe("/reports#report-payments");
    expect(href("No-shows this week")).toBe("/reports#report-noShows");
    expect(href("Bays and Jobs")).toBe("/jobs");
    expect(href("Points owed")).toBe("/reports#report-liability");
    expect(href("Customers")).toBe("/customers");
    expect(href("Showroom")).toBe("/showroom/listings");
    expect(href("Open Enquiries")).toBe("/showroom/enquiries");
  });

  it("shows the Showroom's Listings, Stock value and car sales", async () => {
    renderInApp(<OwnerDashboard />);
    const showroom = await block("Showroom");
    expect(text(within(showroom).getByRole("group", { name: "Listings" }))).toMatch(
      /Available6.*Reserved2.*Sold, all time4/,
    );
    expect(text(showroom)).toContain("RM 1,520,000.00");
    const sales = within(showroom).getByRole("heading", { name: "Car sales, Dec 2025 – Dec 2026" });
    expect(text(sales.nextElementSibling!)).toBe("Mar 2026 · 1 carRM 158,000.00");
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
    const yesterday = await block("Yesterday");
    openDisclosure(yesterday, "By payment method");
    fireEvent.click(screen.getByRole("radio", { name: "Cheras" }));

    expect(within(today).getByRole("group", { name: "Cheras" })).toBeTruthy();
    expect(within(today).queryByRole("group", { name: "Old Klang Road" })).toBeNull();
    expect(text(within(yesterday).getByText("Taken at Cheras").closest("dl")!)).toBe("Taken at CherasRM 2,232.06");
    expect(within(yesterday).queryByRole("list", { name: "Taken by Branch" })).toBeNull();
    expect(
      within(yesterday)
        .getAllByRole("grid")
        .map((g) => g.getAttribute("aria-label")),
    ).toEqual(["Cheras"]);

    fireEvent.click(screen.getByRole("radio", { name: "All Branches" }));
    expect(within(today).getByRole("group", { name: "Old Klang Road" })).toBeTruthy();
    expect(within(yesterday).getByText("Taken, all Branches")).toBeTruthy();
    expect(takenByBranch(yesterday)).toHaveLength(4);
    expect(within(yesterday).getByRole("grid", { name: "No Branch (car sales)" })).toBeTruthy();
    // one fetch: switching only changes what's shown
    expect(backend.callsTo("GET /api/admin/dashboard")).toHaveLength(1);
  });
});
