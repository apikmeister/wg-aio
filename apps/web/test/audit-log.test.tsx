// @vitest-environment jsdom
import { AUDIT_ACTIONS } from "@wg/contract/client";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import ms from "@/messages/ms.json";
import zh from "@/messages/zh-CN.json";
import { AuditScreen } from "@/components/admin/audit/audit-screen";
import { AHMAD_POINTS, JESSICA, OWNER, QC_PASS, SIEW_LING, entryBody } from "./support/accountability";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/audit",
}));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const log = (entries: Record<string, unknown>[], nextCursor: string | null = null) =>
  backend.on("GET /api/admin/audit", { status: 200, body: { entries, nextCursor } });

beforeEach(() => {
  backend.reset();
  log([AHMAD_POINTS, QC_PASS, entryBody()]);
});

const entries = async (name = "Entries") => within(await screen.findByRole("list", { name })).getAllByRole("listitem");
const lastQuery = () => backend.callsTo("GET /api/admin/audit").at(-1)!.query;

describe("the audit log", () => {
  it("opens on every day, newest first, with who, whom, where and both times", async () => {
    renderInApp(<AuditScreen />);
    const [points, qc, move] = await entries();
    expect(lastQuery().has("from")).toBe(false);
    expect(lastQuery().has("to")).toBe(false);

    expect(within(move!).getByText("Booking moved automatically")).toBeTruthy();
    expect(within(move!).getByText("Siew Ling")).toBeTruthy();
    expect(within(move!).getByText("Jessica Yap")).toBeTruthy();
    expect(within(move!).getByText("Cheras")).toBeTruthy();
    expect(
      within(move!).getByText("Demo Clock: Sat, 12 Dec 2026, 10:40 · Real time: Tue, 8 Dec 2026, 14:02"),
    ).toBeTruthy();
    expect(within(qc!).getByText("QC")).toBeTruthy();
    expect(within(points!).getByText("Points spent")).toBeTruthy();
    expect(within(points!).getByText("System")).toBeTruthy();
  });

  it("opens an entry to show what it was before and after, the reason and who approved it", async () => {
    log([
      entryBody({
        action: "points.adjust",
        approver: { id: OWNER, name: "Owner (demo)" },
        target: { type: "adjustment_request", id: null },
        before: { status: "pending" },
        after: { points: 800, category: "compensation", lot: { months: 24 } },
        reason: "Rear door panel missed.",
      }),
    ]);
    renderInApp(<AuditScreen />);
    const [entry] = await entries();
    const open = within(entry!).getByRole("button", { name: "Show details" });
    expect(open.getAttribute("aria-expanded")).toBe("false");
    expect(within(entry!).queryByRole("region", { name: "Before" })).toBeNull();
    fireEvent.click(open);

    expect(open.getAttribute("aria-expanded")).toBe("true");
    const before = within(entry!).getByRole("region", { name: "Before" });
    expect(within(before).getByText("status")).toBeTruthy();
    expect(within(before).getByText("pending")).toBeTruthy();
    const after = within(entry!).getByRole("region", { name: "After" });
    expect(within(after).getByText("800")).toBeTruthy();
    expect(within(after).getByText("compensation")).toBeTruthy();
    expect(within(after).getByText('{"months":24}')).toBeTruthy();
    expect(within(entry!).getByText("Reason: Rear door panel missed.")).toBeTruthy();
    expect(within(entry!).getByText("Approved by Owner (demo)")).toBeTruthy();
  });

  it("says when an entry has nothing before or after", async () => {
    log([entryBody({ action: "customer.view", before: null, after: null })]);
    renderInApp(<AuditScreen />);
    const [entry] = await entries();
    fireEvent.click(within(entry!).getByRole("button", { name: "Show details" }));
    expect(within(within(entry!).getByRole("region", { name: "Before" })).getByText("Nothing recorded")).toBeTruthy();
    expect(within(within(entry!).getByRole("region", { name: "After" })).getByText("Nothing recorded")).toBeTruthy();
  });

  it("filters by one day, then goes back to every day", async () => {
    renderInApp(<AuditScreen />);
    await entries();
    const day = screen.getByLabelText("Day");
    fireEvent.change(day, { target: { value: "2026-12-11" } });
    await waitFor(() => expect(lastQuery().get("from")).toBe("2026-12-11"));
    expect(lastQuery().get("to")).toBe("2026-12-11");

    fireEvent.click(screen.getByRole("button", { name: "Every day" }));
    await waitFor(() => expect(lastQuery().has("from")).toBe(false));
    expect(lastQuery().has("to")).toBe(false);
    expect((day as HTMLInputElement).value).toBe("");
  });

  it("filters by action", async () => {
    renderInApp(<AuditScreen />);
    await entries();
    fireEvent.click(screen.getByRole("button", { name: /^All actions/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Booking moved automatically" }));
    await waitFor(() => expect(lastQuery().get("action")).toBe("booking.auto_move"));
    expect(lastQuery().has("from")).toBe(false);
  });

  it("filters by the person or the Customer in an entry, until the filter is cleared", async () => {
    renderInApp(<AuditScreen />);
    // the names in an entry are the filters, no need to open it
    const move = (await entries())[2]!;
    fireEvent.click(within(move).getByRole("button", { name: "Only Siew Ling's entries" }));
    await waitFor(() => expect(lastQuery().get("actorId")).toBe(SIEW_LING));
    const filters = screen.getByRole("group", { name: "Filters" });
    expect(within(filters).getByText("Person: Siew Ling")).toBeTruthy();

    const again = (await entries())[2]!;
    fireEvent.click(within(again).getByRole("button", { name: "Only entries about Jessica Yap" }));
    await waitFor(() => expect(lastQuery().get("customerId")).toBe(JESSICA));
    expect(lastQuery().get("actorId")).toBe(SIEW_LING);
    expect(within(filters).getByText("Customer: Jessica Yap")).toBeTruthy();

    fireEvent.click(within(filters).getByRole("button", { name: "Clear person" }));
    await waitFor(() => expect(lastQuery().has("actorId")).toBe(false));
    expect(lastQuery().get("customerId")).toBe(JESSICA);
    expect(within(filters).queryByText("Person: Siew Ling")).toBeNull();
    fireEvent.click(within(filters).getByRole("button", { name: "Clear Customer" }));
    await waitFor(() => expect(lastQuery().has("customerId")).toBe(false));
  });

  it("offers no person filter for the system's own entries", async () => {
    renderInApp(<AuditScreen />);
    const [points] = await entries();
    fireEvent.click(within(points!).getByRole("button", { name: "Show details" }));
    expect(within(points!).getByRole("button", { name: "Only entries about Ahmad Rizal" })).toBeTruthy();
    expect(within(points!).queryByRole("button", { name: /^Only .*'s entries$/ })).toBeNull();
  });

  it("loads older entries a page at a time, with the same filters", async () => {
    backend.on("GET /api/admin/audit", (call) =>
      call.query.get("cursor") === "page-2"
        ? { status: 200, body: { entries: [entryBody({ id: 8001, action: "auth.sign_in" })], nextCursor: null } }
        : { status: 200, body: { entries: [QC_PASS], nextCursor: "page-2" } },
    );
    renderInApp(<AuditScreen />);
    expect(await entries()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Load older entries" }));
    expect(await screen.findByText("1 sign-in hidden. Tick Show sign-ins to see them.")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Show sign-ins" }));
    await waitFor(async () => expect(await entries()).toHaveLength(2));
    expect(within((await entries())[1]!).getByText("Signed in")).toBeTruthy();
    expect(lastQuery().get("cursor")).toBe("page-2");
    expect(lastQuery().has("from")).toBe(false);
    expect(screen.queryByRole("button", { name: "Load older entries" })).toBeNull();
  });

  it.each(["en", "ms", "zh-CN"] as const)("has words for every action the server records, in %s", (locale) => {
    const words = { en, ms, "zh-CN": zh }[locale].audit.actions as unknown as Record<string, unknown>;
    const worded = (action: string) =>
      action.split(".").reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], words);
    expect(AUDIT_ACTIONS.filter((action) => typeof worded(action) !== "string")).toEqual([]);
  });

  it("says when nothing matches", async () => {
    log([]);
    renderInApp(<AuditScreen />);
    expect(await screen.findByText("No entries match")).toBeTruthy();
    expect(screen.getByText("Try another day, or clear a filter.")).toBeTruthy();
  });

  it("shows a skeleton while loading, and a retry with the trace ID when loading fails", async () => {
    backend.on("GET /api/admin/audit", problemReply("internal", 500));
    renderInApp(<AuditScreen />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText("Trace ID: trace-0000")).toBeTruthy();
    log([QC_PASS]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await entries()).toHaveLength(1);
  });

  it("refuses a role without the audit log, with nothing to filter", async () => {
    backend.on("GET /api/admin/audit", problemReply("forbidden", 403));
    renderInApp(<AuditScreen />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Filters" })).toBeNull();
  });

  it.each([
    ["ms", "Log audit", "Catatan", "Tempahan dipindahkan secara automatik", /^Jam Demo: Sab, 12 Dis 2026, 10:40 · /],
    ["zh-CN", "审计日志", "记录", "预约自动移动", /^演示时钟：2026年12月12日周六 10:40 · /],
  ] as const)("reads in %s too", async (locale, title, list, action, demoAt) => {
    renderInApp(<AuditScreen />, locale);
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy();
    const move = (await entries(list))[2]!;
    expect(within(move).getByText(action)).toBeTruthy();
    expect(within(move).getByText(demoAt)).toBeTruthy();
  });
});
