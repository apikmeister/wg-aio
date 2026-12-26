// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import TakingsPage from "@/app/admin/(shell)/takings/page";
import { TakingsScreen } from "@/components/admin/reports/takings-screen";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import { BRANCH, BRANCHES, CLOCK, noTakingsBody, takingsBody } from "./support/reports";

const signedIn = vi.hoisted(() => ({ role: "owner" }));
vi.mock("@/lib/server/backend", () => ({ requireMe: async () => ({ staff: { role: signedIn.role } }) }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const ownBranch = () => backend.on("GET /api/admin/branches", { status: 200, body: { branches: [BRANCHES[0]] } });
const everyBranch = () => backend.on("GET /api/admin/branches", { status: 200, body: { branches: BRANCHES } });

beforeEach(() => {
  backend.reset();
  ownBranch();
  backend.on("GET /api/public/clock", { status: 200, body: CLOCK });
  backend.on("GET /api/admin/reports/takings", (call) => {
    const branch = BRANCHES.find((b) => b.id === call.query.get("branchId")) ?? BRANCHES[0]!;
    return { status: 200, body: { ...takingsBody(branch), date: call.query.get("date") ?? "2026-12-12" } };
  });
});

const text = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
const cells = (table: HTMLElement) =>
  within(table)
    .getAllByRole("row")
    .map((r) => [...r.querySelectorAll("th, td")].map(text));
const lastQuery = () => Object.fromEntries(backend.callsTo("GET /api/admin/reports/takings").at(-1)?.query ?? []);

describe("Today's takings", () => {
  it("shows today's money by method, with the totals as the server sent them", async () => {
    const body = takingsBody();
    // not what the lines add up to, so a sum in the browser would show
    body.totals = { paidSen: 9_999_99, refundedSen: 11_11, voidedSen: 22_22, netSen: 9_988_88 };
    backend.on("GET /api/admin/reports/takings", { status: 200, body });
    renderInApp(<TakingsScreen />);

    const table = await screen.findByRole("grid", { name: "By method" });
    expect(cells(table)).toEqual([
      ["Method", "Net", "Taken", "Refunded", "Voided"],
      ["Counter · DuitNow QR", "RM 1,234.56", "RM 1,234.56", "—", "—"],
      ["Counter · Debit card", "—", "—", "—", "—"],
      ["Counter · Credit card", "RM 400.00", "RM 400.00", "—", "RM 400.00"],
      ["Online · DuitNow QR", "—", "—", "—", "—"],
      ["Online · FPX", "RM 70.00", "RM 100.00", "RM 30.00", "—"],
      ["Online · Card", "—", "—", "—", "—"],
      ["Total", "RM 9,988.88", "RM 9,999.99", "RM 11.11", "RM 22.22"],
    ]);
    expect(text(screen.getByRole("group", { name: "Net today" }))).toContain("RM 9,988.88");
  });

  it("lists every payment, voids and refunds included", async () => {
    renderInApp(<TakingsScreen />);
    const list = await screen.findByRole("list", { name: "Payments" });
    const rows = within(list).getAllByRole("listitem").map(text);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toMatch(/Balance.*Counter · DuitNow QR.*RM 1,234\.56.*JB1001/);
    expect(rows[1]).toMatch(/Voided.*Wrong amount keyed/);
    expect(rows[2]).toMatch(/Credit card.*RM 400\.00/);
    expect(rows[3]).toMatch(/Deposit.*Online · FPX.*RM 100\.00.*BK2001/);
    expect(rows[4]).toMatch(/Refund.*Online · FPX.*−RM 30\.00/);
  });

  it("names the payment each void, replacement and refund is linked to", async () => {
    renderInApp(<TakingsScreen />);
    const list = await screen.findByRole("list", { name: "Payments" });
    const rows = within(list).getAllByRole("listitem").map(text);
    expect(rows[1]).toContain("Taken again at 10:05: Credit card, RM 400.00");
    expect(rows[2]).toContain("In place of the voided Credit card payment of RM 400.00 taken at 10:00");
    expect(rows[4]).toContain("Refunds the FPX payment of RM 100.00 at 10:30");
  });

  it("says when the linked payment was on another day", async () => {
    const body = takingsBody();
    body.payments = body.payments.filter((p) => p.kind === "refund");
    backend.on("GET /api/admin/reports/takings", { status: 200, body });
    renderInApp(<TakingsScreen />);
    const list = await screen.findByRole("list", { name: "Payments" });
    expect(text(within(list).getByRole("listitem"))).toContain("Refunds a payment from another day");
  });

  it("says so when no payments are in yet", async () => {
    backend.on("GET /api/admin/reports/takings", { status: 200, body: noTakingsBody() });
    renderInApp(<TakingsScreen />);
    expect(await screen.findByRole("heading", { name: "No payments yet" })).toBeTruthy();
    expect(screen.queryByRole("grid")).toBeNull();
  });

  it("keeps Front Desk to their own Branch and leaves the day to the server's clock", async () => {
    renderInApp(<TakingsScreen />);
    await screen.findByRole("grid", { name: "By method" });
    expect(screen.queryByRole("radio")).toBeNull();
    expect(lastQuery()).toEqual({ branchId: BRANCH.chr });
    expect(screen.getByText(/Cheras · Sat,? 12 Dec/)).toBeTruthy();
    expect(screen.getByText(/^As of /)).toBeTruthy();
  });

  it("lets the Owner or a Branch Manager look back at yesterday on the Demo Clock", async () => {
    renderInApp(<TakingsScreen canPickDay />);
    await screen.findByRole("grid", { name: "By method" });
    const day = await screen.findByRole("radiogroup", { name: "Day" });
    expect(within(day).getByRole("radio", { name: "Today" }).getAttribute("aria-checked")).toBe("true");
    expect(lastQuery()).toEqual({ branchId: BRANCH.chr });

    fireEvent.click(within(day).getByRole("radio", { name: "Yesterday" }));
    // the Demo Clock says 12 Dec, so yesterday is the 11th
    await waitFor(() => expect(lastQuery()).toEqual({ branchId: BRANCH.chr, date: "2026-12-11" }));
    expect(await screen.findByText(/Cheras · Fri,? 11 Dec/)).toBeTruthy();
    expect(text(screen.getByRole("group", { name: "Net yesterday" }))).toContain("RM 1,704.56");
    expect(screen.queryByRole("group", { name: "Net today" })).toBeNull();
    // a finished day, so no live time
    expect(screen.queryByText(/^As of /)).toBeNull();

    fireEvent.click(within(day).getByRole("radio", { name: "Today" }));
    expect(await screen.findByRole("group", { name: "Net today" })).toBeTruthy();
    expect(screen.getByText(/^As of /)).toBeTruthy();
  });

  it("says so when nothing was taken yesterday", async () => {
    backend.on("GET /api/admin/reports/takings", (call) => ({
      status: 200,
      body: call.query.get("date") ? { ...noTakingsBody(), date: "2026-12-11" } : takingsBody(),
    }));
    renderInApp(<TakingsScreen canPickDay />);
    fireEvent.click(await screen.findByRole("radio", { name: "Yesterday" }));
    expect(await screen.findByRole("heading", { name: "No payments were taken that day." })).toBeTruthy();
  });

  it.each([
    ["owner", true],
    ["branch_manager", true],
    ["front_desk", false],
  ] as const)("gives %s the day switch: %s", async (role, switches) => {
    signedIn.role = role;
    renderInApp(await TakingsPage({ searchParams: Promise.resolve({}) }));
    await screen.findByRole("grid", { name: "By method" });
    if (switches) {
      expect(await screen.findByRole("radio", { name: "Yesterday" })).toBeTruthy();
    } else {
      expect(screen.queryByRole("radiogroup", { name: "Day" })).toBeNull();
      // Front Desk only ever sees today, so the clock isn't asked
      expect(backend.callsTo("GET /api/public/clock")).toHaveLength(0);
    }
  });

  it("lets the Owner or a Branch Manager with more Branches pick one", async () => {
    everyBranch();
    renderInApp(<TakingsScreen />);
    await screen.findByRole("grid", { name: "By method" });
    fireEvent.click(screen.getByRole("radio", { name: "Old Klang Road" }));
    await waitFor(() => expect(lastQuery()).toEqual({ branchId: BRANCH.okr }));
    expect(await screen.findByText(/Old Klang Road · Sat,? 12 Dec/)).toBeTruthy();
  });

  it("leaves out Refunded and Voided on a day without any", async () => {
    const body = takingsBody();
    body.lines = body.lines.map((l) => ({ ...l, paidSen: l.netSen, refundedSen: 0, voidedSen: 0 }));
    body.totals = { paidSen: 1_704_56, refundedSen: 0, voidedSen: 0, netSen: 1_704_56 };
    backend.on("GET /api/admin/reports/takings", { status: 200, body });
    renderInApp(<TakingsScreen />);
    const table = await screen.findByRole("grid", { name: "By method" });
    expect(cells(table)[0]).toEqual(["Method", "Net"]);
  });

  it("adds every Branch up for the Owner, and opens one from its row", async () => {
    everyBranch();
    renderInApp(<TakingsScreen />);
    await screen.findByRole("grid", { name: "By method" });
    fireEvent.click(screen.getByRole("radio", { name: "All Branches" }));

    const table = await screen.findByRole("grid", { name: "By Branch" });
    expect(cells(table)).toEqual([
      ["Branch", "Net", "Taken", "Refunded", "Voided"],
      ["Cheras", "RM 1,704.56", "RM 1,734.56", "RM 30.00", "RM 400.00"],
      ["Kota Damansara", "RM 1,704.56", "RM 1,734.56", "RM 30.00", "RM 400.00"],
      ["Old Klang Road", "RM 1,704.56", "RM 1,734.56", "RM 30.00", "RM 400.00"],
      ["Total", "RM 5,113.68", "RM 5,203.68", "RM 90.00", "RM 1,200.00"],
    ]);
    expect(text(screen.getByRole("group", { name: "Net today" }))).toContain("RM 5,113.68");
    expect(new Set(backend.callsTo("GET /api/admin/reports/takings").map((c) => c.query.get("branchId")))).toEqual(
      new Set([BRANCH.chr, BRANCH.kd, BRANCH.okr]),
    );

    fireEvent.click(within(table).getByRole("button", { name: "Kota Damansara" }));
    expect(await screen.findByRole("grid", { name: "By method" })).toBeTruthy();
    expect(await screen.findByText(/Kota Damansara · Sat,? 12 Dec/)).toBeTruthy();
  });

  it("opens on the Branch the address names", async () => {
    everyBranch();
    renderInApp(<TakingsScreen branch={BRANCH.kd} />);
    await screen.findByRole("grid", { name: "By method" });
    expect(lastQuery()).toEqual({ branchId: BRANCH.kd });
  });

  it.each([
    ["ms", "Kutipan hari ini", "Mengikut kaedah"],
    ["zh-CN", "今日收款", "按方式"],
  ] as const)("reads in %s", async (locale, title, table) => {
    renderInApp(<TakingsScreen />, locale);
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(await screen.findByRole("grid", { name: table })).toBeTruthy();
  });
});

describe("Today's takings' states", () => {
  it("shows a skeleton shaped like the takings while loading", async () => {
    let release = () => {};
    backend.on(
      "GET /api/admin/reports/takings",
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 200, body: takingsBody() });
        }),
    );
    renderInApp(<TakingsScreen />);
    expect(await screen.findByRole("status", { name: "Loading today's takings" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/admin/reports/takings")).toHaveLength(1));
    expect(screen.getByRole("status", { name: "Loading today's takings" })).toBeTruthy();
    release();
    expect(await screen.findByRole("grid", { name: "By method" })).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Loading today's takings" })).toBeNull();
  });

  it("shows the problem in the user's language, its trace id and a retry", async () => {
    backend.on("GET /api/admin/reports/takings", problemReply("internal", 500));
    renderInApp(<TakingsScreen />, "ms");
    expect(await screen.findByText("Ada masalah di pihak kami.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();

    backend.on("GET /api/admin/reports/takings", { status: 200, body: takingsBody() });
    fireEvent.click(screen.getByRole("button", { name: "Cuba lagi" }));
    expect(await screen.findByRole("grid", { name: "Mengikut kaedah" })).toBeTruthy();
  });

  it("says so when the role isn't allowed", async () => {
    backend.on("GET /api/admin/reports/takings", problemReply("forbidden", 403));
    renderInApp(<TakingsScreen />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
  });
});
