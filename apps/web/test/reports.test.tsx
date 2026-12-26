// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ReportsScreen } from "@/components/admin/reports/reports-screen";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend, Reply } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import {
  BRANCH,
  BRANCHES,
  CLOCK,
  crossCompanyBody,
  emptyNoShowsBody,
  emptyPaymentsBody,
  noShowsBody,
  paymentsBody,
  pointsDebtBody,
  pointsLiabilityBody,
  pointsMonthlyBody,
} from "./support/reports";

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
  backend.on("GET /api/public/clock", { status: 200, body: CLOCK });
  backend.on("GET /api/admin/branches", { status: 200, body: { branches: BRANCHES } });
  backend.on("GET /api/admin/reports/payments", { status: 200, body: paymentsBody() });
  backend.on("GET /api/admin/reports/no-shows", { status: 200, body: noShowsBody() });
  backend.on("GET /api/admin/reports/cross-company", { status: 200, body: crossCompanyBody() });
  backend.on("GET /api/admin/reports/points-monthly", { status: 200, body: pointsMonthlyBody() });
  backend.on("GET /api/admin/reports/points-liability", { status: 200, body: pointsLiabilityBody() });
  backend.on("GET /api/admin/reports/points-debt", { status: 200, body: pointsDebtBody() });
});

const report = (name: string) => screen.findByRole("region", { name });
const text = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
const cells = (table: HTMLElement) =>
  within(table)
    .getAllByRole("row")
    .map((r) => [...r.querySelectorAll("th, td")].map(text));
const stats = (el: HTMLElement) => [...el.querySelectorAll("dt")].map((dt) => [text(dt), text(dt.nextElementSibling!)]);

describe("the Reports for the Owner", () => {
  it("reconciles payments per Branch and method, with the server's totals, voids and replacements", async () => {
    renderInApp(<ReportsScreen role="owner" />);
    const payments = await report("Payments reconciled");
    const cheras = await within(payments).findByRole("grid", { name: "Cheras" });
    expect(cells(cheras)).toEqual([
      ["Method", "Net", "Taken", "Refunded", "Voided", "Replaced"],
      ["DuitNow QR", "RM 1,184.56", "RM 1,234.56", "RM 50.00", "—", "—"],
      ["Credit card", "RM 997.50", "RM 997.50", "—", "RM 400.00", "RM 400.00"],
      ["Total", "RM 2,182.06", "RM 2,232.06", "RM 50.00", "RM 400.00", "RM 400.00"],
    ]);
    // nothing refunded, voided or replaced, so only Net
    expect(cells(within(payments).getByRole("grid", { name: "Kota Damansara" }))).toEqual([
      ["Method", "Net"],
      ["Debit card", "RM 800.00"],
      ["Total", "RM 800.00"],
    ]);

    const voids = within(payments).getByRole("list", { name: "Voided payments at Cheras" });
    const voided = within(voids).getByRole("listitem");
    expect(text(voided)).toContain("JB1001");
    expect(text(voided)).toContain("Card charged twice");
    expect(text(voided)).toContain("Voided by Siew Ling, approved by Owner (demo)");
    expect(text(voided)).toMatch(/Taken again.*Credit card.*RM 400\.00/);

    const quiet = within(payments).getByRole("group", { name: "Old Klang Road" });
    expect(within(quiet).getByText("Nothing taken in these days.")).toBeTruthy();
    expect(within(quiet).queryByRole("grid")).toBeNull();

    const all = within(payments).getByRole("group", { name: "All Branches" });
    expect(within(all).queryByRole("grid")).toBeNull();
    expect(stats(all)).toEqual([
      ["Net", "RM 2,982.06"],
      ["Taken", "RM 3,032.06"],
      ["Refunded", "RM 50.00"],
      ["Voided", "RM 400.00"],
      ["Replaced", "RM 400.00"],
    ]);
    expect(cells(within(payments).getByRole("grid", { name: "No Branch (car sales)" }))).toEqual([
      ["Method", "Net"],
      ["Financing", "RM 158,000.00"],
      ["Total", "RM 158,000.00"],
    ]);
  });

  it("shows only Net for all Branches when nothing was refunded, voided or replaced", async () => {
    const body = paymentsBody();
    body.branches = body.branches.slice(1);
    body.totals = { paidSen: 800_00, refundedSen: 0, netSen: 800_00, voidedSen: 0, replacementSen: 0 };
    backend.on("GET /api/admin/reports/payments", { status: 200, body });
    renderInApp(<ReportsScreen role="owner" />);
    const payments = await report("Payments reconciled");
    const all = await within(payments).findByRole("group", { name: "All Branches" });
    expect(stats(all)).toEqual([["Net", "RM 800.00"]]);
  });

  it("shows the Points owed per Company, the flows between them, monthly Points, Points Debt and no-shows", async () => {
    renderInApp(<ReportsScreen role="owner" />);

    const liability = await report("Points liability per Company");
    expect(cells(await within(liability).findByRole("grid", { name: "Points liability per Company" }))).toEqual([
      ["Company", "Points", "In RM"],
      ["WG Detailing", "250,000", "RM 12,500.00"],
      ["Wheelersgate Automotives", "41,000", "RM 2,050.00"],
      ["Total", "291,000", "RM 14,550.00"],
    ]);

    const flows = await report("Cross-company flows");
    expect(cells(await within(flows).findByRole("grid", { name: "Cross-company flows" }))).toEqual([
      ["Earned at", "Spent at", "Points", "In RM"],
      ["Wheelersgate Automotives", "WG Detailing", "3,650", "RM 182.50"],
      ["WG Detailing", "Wheelersgate Automotives", "0", "—"],
    ]);

    const monthly = await report("Monthly Points");
    expect(cells(await within(monthly).findByRole("grid", { name: "Monthly Points" }))).toEqual([
      ["Month", "Issued", "Spent", "Expired", "Taken back"],
      ["Oct 2026", "41,000", "12,500", "0", "0"],
      ["Nov 2026", "43,210", "15,000", "2,000", "1,050"],
      ["Total", "84,210", "27,500", "2,000", "1,050"],
    ]);

    const debt = await report("Points Debt");
    const owed = await within(debt).findByRole("group", { name: "Points Debt outstanding" });
    expect(text(owed)).toMatch(/Customers in debt\s?2/);
    expect(text(owed)).toMatch(/Points\s?1,550/);
    expect(text(owed)).toMatch(/In RM\s?RM 77\.50/);

    const noShows = await report("No-shows and Deposits kept");
    expect(cells(await within(noShows).findByRole("grid", { name: "No-shows and Deposits kept" }))).toEqual([
      ["Branch", "No-shows", "Deposits kept", "Deposits refunded"],
      ["Cheras", "3", "RM 300.00", "RM 50.00"],
      ["Kota Damansara", "1", "—", "RM 100.00"],
      ["Old Klang Road", "0", "—", "—"],
      ["Total", "4", "RM 300.00", "RM 150.00"],
    ]);
  });
});

const OWNER_ONLY = ["cross-company", "points-monthly", "points-liability", "points-debt"];
const lastQuery = (route: string) => Object.fromEntries(backend.callsTo(route).at(-1)?.query ?? []);

describe("finding a Report", () => {
  it("links the Owner to all six, and says the Points ones keep their own dates", async () => {
    renderInApp(<ReportsScreen role="owner" />);
    await report("Payments reconciled");
    expect(
      screen.getByText(/^These dates set Payments reconciled, No-shows and Deposits kept, and Cross-company flows\./),
    ).toBeTruthy();
    const links = within(screen.getByRole("navigation", { name: "Go to a Report" })).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "#report-payments",
      "#report-noShows",
      "#report-liability",
      "#report-flows",
      "#report-debt",
      "#report-monthly",
    ]);
    for (const a of links) expect(document.getElementById(a.getAttribute("href")!.slice(1))).toBeTruthy();
  });

  it("stays on the Report a link asked for while the page grows, until someone moves", async () => {
    const landed: string[] = [];
    let grow = () => {};
    const observe = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private changed: () => void) {}
        observe = (el: Element) => {
          observe(el);
          if (el === document.body) grow = this.changed;
        };
        unobserve = () => {};
        disconnect = () => {
          if (grow === this.changed) grow = () => {};
        };
      },
    );
    Element.prototype.scrollIntoView = function () {
      landed.push(this.id);
    };
    window.location.hash = "#report-liability";
    try {
      renderInApp(<ReportsScreen role="owner" />);
      await report("Points liability per Company");
      await waitFor(() => expect(observe).toHaveBeenCalledWith(document.body));
      grow();
      grow();
      expect(landed).toEqual(["report-liability", "report-liability"]);

      fireEvent.wheel(window);
      grow();
      expect(landed).toHaveLength(2);
    } finally {
      window.location.hash = "";
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
      vi.unstubAllGlobals();
    }
  });

  it("opens on the dates a link asked for", async () => {
    backend.on("GET /api/admin/reports/cross-company", {
      status: 200,
      body: { ...crossCompanyBody(), from: "2025-12-12" },
    });
    renderInApp(<ReportsScreen role="owner" preset="last12Months" />);
    expect(
      await within(await report("Cross-company flows")).findByText("Fri, 12 Dec 2025 – Fri, 11 Dec 2026"),
    ).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Last 12 months" }).getAttribute("aria-checked")).toBe("true");
    await waitFor(() =>
      expect(lastQuery("GET /api/admin/reports/cross-company")).toMatchObject({ from: "2025-12-12", to: "2026-12-11" }),
    );
  });
});

describe("the Reports for a Branch Manager", () => {
  beforeEach(() => {
    backend.on("GET /api/admin/branches", { status: 200, body: { branches: [BRANCHES[0]] } });
  });

  it("says which Reports the dates set, and links to each Report from the top", async () => {
    renderInApp(<ReportsScreen role="branch_manager" />);
    await report("Payments reconciled");
    expect(screen.getByText("These dates set Payments reconciled, and No-shows and Deposits kept.")).toBeTruthy();
    const jump = screen.getByRole("navigation", { name: "Go to a Report" });
    expect(
      within(jump)
        .getAllByRole("link")
        .map((a) => [text(a), a.getAttribute("href")]),
    ).toEqual([
      ["Payments reconciled", "#report-payments"],
      ["No-shows and Deposits kept", "#report-noShows"],
    ]);
    expect(document.getElementById("report-noShows")?.textContent).toContain("No-shows and Deposits kept");
  });

  it("asks for their own Branch only, with no Branch picker", async () => {
    renderInApp(<ReportsScreen role="branch_manager" />);
    await within(await report("Payments reconciled")).findByRole("grid", { name: "Cheras" });
    expect(screen.getByText("Branch: Cheras")).toBeTruthy();
    expect(screen.queryByRole("radio", { name: "All Branches" })).toBeNull();
    expect(lastQuery("GET /api/admin/reports/payments").branchId).toBe(BRANCH.chr);
    await waitFor(() => expect(lastQuery("GET /api/admin/reports/no-shows").branchId).toBe(BRANCH.chr));
  });

  it("shows no Points Reports and no export", async () => {
    renderInApp(<ReportsScreen role="branch_manager" />);
    await within(await report("No-shows and Deposits kept")).findByRole("grid");
    for (const name of ["Points liability per Company", "Cross-company flows", "Monthly Points", "Points Debt"]) {
      expect(screen.queryByRole("region", { name })).toBeNull();
    }
    for (const name of OWNER_ONLY) expect(backend.callsTo(`GET /api/admin/reports/${name}`)).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /Export/ })).toBeNull();
  });
});

describe("the range", () => {
  it("ends at the last finished day and month on the Demo Clock", async () => {
    renderInApp(<ReportsScreen role="owner" />);
    await within(await report("Payments reconciled")).findByRole("grid", { name: "Cheras" });
    expect(lastQuery("GET /api/admin/reports/payments")).toEqual({ from: "2026-11-12", to: "2026-12-11" });
    await waitFor(() => expect(backend.callsTo("GET /api/admin/reports/points-monthly")).toHaveLength(1));
    expect(lastQuery("GET /api/admin/reports/points-monthly")).toEqual({ from: "2025-12", to: "2026-11" });
    expect(lastQuery("GET /api/admin/reports/cross-company")).toEqual({ from: "2026-11-12", to: "2026-12-11" });
  });

  it("takes today from the server's clock, not the browser's", async () => {
    // just after midnight in Malaysia, still the day before in UTC
    backend.on("GET /api/public/clock", { status: 200, body: { now: "2027-03-31T16:30:00.000Z" } });
    renderInApp(<ReportsScreen role="owner" />);
    await within(await report("Payments reconciled")).findByRole("grid", { name: "Cheras" });
    expect(lastQuery("GET /api/admin/reports/payments")).toEqual({ from: "2027-03-02", to: "2027-03-31" });
    await waitFor(() => expect(backend.callsTo("GET /api/admin/reports/points-monthly")).toHaveLength(1));
    expect(lastQuery("GET /api/admin/reports/points-monthly")).toEqual({ from: "2026-04", to: "2027-03" });
  });

  it("starts on the last 30 days, and a quick range fills the days and asks again", async () => {
    renderInApp(<ReportsScreen role="owner" />);
    await within(await report("Payments reconciled")).findByRole("grid", { name: "Cheras" });
    const range = screen.getByRole("group", { name: "Days to report on" });
    const quick = within(range).getByRole("radiogroup", { name: "Quick ranges" });
    expect(within(quick).getAllByRole("radio").map(text)).toEqual([
      "Today",
      "Yesterday",
      "This week",
      "This month",
      "Last month",
      "Last 30 days",
      "Last 12 months",
    ]);
    const checked = () =>
      within(quick)
        .getAllByRole("radio")
        .filter((r) => r.getAttribute("aria-checked") === "true")
        .map(text);
    expect(checked()).toEqual(["Last 30 days"]);
    // the quick ranges sit above the days
    expect(
      quick.compareDocumentPosition(within(range).getByLabelText("From")) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(within(quick).getByRole("radio", { name: "This month" }));
    expect(checked()).toEqual(["This month"]);
    expect(within(range).getByLabelText<HTMLInputElement>("From").value).toBe("2026-12-01");
    expect(within(range).getByLabelText<HTMLInputElement>("To").value).toBe("2026-12-12");
    await waitFor(() =>
      expect(lastQuery("GET /api/admin/reports/payments")).toEqual({ from: "2026-12-01", to: "2026-12-12" }),
    );
    await waitFor(() =>
      expect(lastQuery("GET /api/admin/reports/no-shows")).toEqual({ from: "2026-12-01", to: "2026-12-12" }),
    );

    // typing a day that matches no quick range leaves none picked
    fireEvent.change(within(range).getByLabelText("From"), { target: { value: "2026-12-02" } });
    expect(checked()).toEqual([]);
  });

  it("asks again for the days and Branch picked", async () => {
    renderInApp(<ReportsScreen role="owner" />);
    await within(await report("Payments reconciled")).findByRole("grid", { name: "Cheras" });
    const range = screen.getByRole("group", { name: "Days to report on" });
    fireEvent.change(within(range).getByLabelText("From"), { target: { value: "2026-12-01" } });
    fireEvent.click(screen.getByRole("radio", { name: "Kota Damansara" }));
    // requests sent close together can land in either order
    const asked = (route: string) => backend.callsTo(route).map((c) => Object.fromEntries(c.query));
    const picked = { from: "2026-12-01", to: "2026-12-11", branchId: BRANCH.kd };
    await waitFor(() => expect(asked("GET /api/admin/reports/payments")).toContainEqual(picked));
    await waitFor(() => expect(asked("GET /api/admin/reports/no-shows")).toContainEqual(picked));
  });
});

describe("exporting", () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => "blob:report");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("downloads the Owner's CSV through the export endpoint, for the same days", async () => {
    backend.on("GET /api/admin/reports/payments/export", {
      status: 200,
      body: "branch,method,paid_rm\nCheras,duitnow_qr,1234.56\n",
      headers: { "content-type": "text/csv; charset=utf-8" },
    });
    renderInApp(<ReportsScreen role="owner" />);
    const payments = await report("Payments reconciled");
    fireEvent.click(within(payments).getByRole("button", { name: "Export Payments reconciled as CSV" }));
    expect(await within(payments).findByText("Downloaded wg-payments-2026-11-12-to-2026-12-11.csv")).toBeTruthy();
    expect(lastQuery("GET /api/admin/reports/payments/export")).toEqual({ from: "2026-11-12", to: "2026-12-11" });
    expect(URL.createObjectURL).toHaveBeenCalledOnce();
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce();
  });

  it("gives every exportable Report its own export button", async () => {
    renderInApp(<ReportsScreen role="owner" />);
    await report("Monthly Points");
    for (const name of ["Payments reconciled", "No-shows and Deposits kept", "Cross-company flows", "Monthly Points"]) {
      expect(screen.getByRole("button", { name: `Export ${name} as CSV` })).toBeTruthy();
    }
    for (const name of ["Points liability per Company", "Points Debt"]) {
      expect(within(await report(name)).queryByRole("button", { name: /Export/ })).toBeNull();
    }
  });

  it("says why when the range reaches a day that isn't rolled up yet", async () => {
    backend.on("GET /api/admin/reports/no-shows/export", problemReply("not-rolled-up", 422));
    renderInApp(<ReportsScreen role="owner" />);
    const noShows = await report("No-shows and Deposits kept");
    fireEvent.click(within(noShows).getByRole("button", { name: "Export No-shows and Deposits kept as CSV" }));
    expect(
      await within(noShows).findByText(
        "Exports cover finished days only. End the range yesterday or earlier, or a month before this one.",
      ),
    ).toBeTruthy();
    expect(within(noShows).queryByText(/trace-0000/)).toBeNull();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});

// a reply held back until the test lets it go, every request that came in meanwhile included
function held(body: unknown) {
  const waiting: (() => void)[] = [];
  return {
    reply: () => new Promise<Reply>((resolve) => waiting.push(() => resolve({ status: 200, body }))),
    release: () => waiting.splice(0).forEach((go) => go()),
  };
}

describe("the Reports' states", () => {
  it("shows a skeleton shaped like the Reports while the clock loads", async () => {
    const clock = held(CLOCK);
    backend.on("GET /api/public/clock", clock.reply);
    renderInApp(<ReportsScreen role="owner" />);
    expect(screen.getByRole("status", { name: "Loading the Reports" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/public/clock")).toHaveLength(1));
    clock.release();
    expect(await report("Payments reconciled")).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Loading the Reports" })).toBeNull();
  });

  it("shows each Report loading on its own", async () => {
    const payments = held(paymentsBody());
    backend.on("GET /api/admin/reports/payments", payments.reply);
    renderInApp(<ReportsScreen role="owner" />);
    expect(await screen.findByRole("status", { name: "Loading Payments reconciled" })).toBeTruthy();
    expect(await within(await report("Points Debt")).findByRole("group")).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/admin/reports/payments").length).toBeGreaterThan(0));
    payments.release();
    expect(await within(await report("Payments reconciled")).findByRole("grid", { name: "Cheras" })).toBeTruthy();
  });

  it("shows the problem in the user's language, its trace id and a retry", async () => {
    backend.on("GET /api/admin/reports/payments", problemReply("internal", 500));
    renderInApp(<ReportsScreen role="owner" />, "ms");
    const payments = await report("Bayaran disesuaikan");
    expect(await within(payments).findByText("Ada masalah di pihak kami.")).toBeTruthy();
    expect(within(payments).getByText(/trace-0000/)).toBeTruthy();

    backend.on("GET /api/admin/reports/payments", { status: 200, body: paymentsBody() });
    fireEvent.click(within(payments).getByRole("button", { name: "Cuba lagi" }));
    expect(await within(payments).findByRole("grid", { name: "Cheras" })).toBeTruthy();
  });

  it("says so when the role isn't allowed a Report", async () => {
    backend.on("GET /api/admin/reports/points-debt", problemReply("forbidden", 403));
    renderInApp(<ReportsScreen role="owner" />);
    const debt = await report("Points Debt");
    expect(await within(debt).findByText("You don't have access to this")).toBeTruthy();
    expect(within(debt).queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says so when the server refuses the Branches", async () => {
    backend.on("GET /api/admin/branches", problemReply("forbidden", 403));
    renderInApp(<ReportsScreen role="branch_manager" />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("says so when there's nothing in the range, though the server still lists every Branch", async () => {
    backend.on("GET /api/admin/reports/payments", { status: 200, body: emptyPaymentsBody() });
    backend.on("GET /api/admin/reports/no-shows", { status: 200, body: emptyNoShowsBody() });
    renderInApp(<ReportsScreen role="owner" />);
    const payments = await report("Payments reconciled");
    expect(await within(payments).findByText("No payments in these days.")).toBeTruthy();
    expect(within(payments).queryByRole("grid")).toBeNull();
    const noShows = await report("No-shows and Deposits kept");
    expect(await within(noShows).findByText("No no-shows in these days.")).toBeTruthy();
    expect(within(noShows).queryByRole("grid")).toBeNull();
  });

  it("says so for one Branch with nothing in the range", async () => {
    const body = emptyPaymentsBody();
    body.branches = body.branches.slice(0, 1);
    body.noBranch = null;
    backend.on("GET /api/admin/branches", { status: 200, body: { branches: [BRANCHES[0]] } });
    backend.on("GET /api/admin/reports/payments", { status: 200, body });
    renderInApp(<ReportsScreen role="branch_manager" />);
    expect(await within(await report("Payments reconciled")).findByText("No payments in these days.")).toBeTruthy();
  });

  it.each([
    ["ms", "Laporan", "Mata bulanan"],
    ["zh-CN", "报表", "每月积分"],
  ] as const)("reads in %s", async (locale, title, monthly) => {
    renderInApp(<ReportsScreen role="owner" />, locale);
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(await report(monthly)).toBeTruthy();
  });
});
