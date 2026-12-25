// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { VouchersScreen } from "@/components/club/vouchers";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { redeemedBody } from "./support/club";
import { startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/vouchers" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});
beforeEach(() => backend.reset());

const usable = redeemedBody().voucher;
const past = (n: number, expiresAt: string) => ({
  ...usable,
  id: usable.id.replace(/\d{4}$/, String(1400 + n)),
  status: "expired",
  expiresAt,
  qrSvg: null,
});

describe("the Voucher wallet", () => {
  it("shows the usable Vouchers and the latest past ones, fetching older ones only when asked", async () => {
    backend.on("GET /api/club/vouchers", {
      status: 200,
      body: { vouchers: [usable, past(1, "2026-11-01T12:00:00+08:00")], pastNextCursor: "past-2" },
    });
    backend.on("GET /api/club/vouchers/past", {
      status: 200,
      body: { vouchers: [past(2, "2025-03-01T12:00:00+08:00")], nextCursor: null },
    });
    renderInApp(<VouchersScreen />);

    const ready = await screen.findByRole("region", { name: "Ready to use" });
    expect(within(ready).getAllByRole("listitem")).toHaveLength(1);
    const history = screen.getByRole("region", { name: "Used, expired and cancelled" });
    expect(within(history).getAllByRole("listitem")).toHaveLength(1);
    expect(within(history).getByText("Showing the latest 1")).toBeTruthy();
    expect(backend.callsTo("GET /api/club/vouchers/past")).toHaveLength(0);

    fireEvent.click(within(history).getByRole("button", { name: "Show older Vouchers" }));
    expect(await within(history).findByText(/1 Mar 2025/)).toBeTruthy();
    expect(backend.callsTo("GET /api/club/vouchers/past")[0]?.query.get("cursor")).toBe("past-2");
    expect(within(history).getAllByRole("listitem")).toHaveLength(2);
    expect(within(history).queryByRole("button", { name: "Show older Vouchers" })).toBeNull();
  });

  it("says when the older ones didn't load, and tries again", async () => {
    backend.on("GET /api/club/vouchers", {
      status: 200,
      body: { vouchers: [past(1, "2026-11-01T12:00:00+08:00")], pastNextCursor: "past-2" },
    });
    backend.on("GET /api/club/vouchers/past", { status: 500, body: {} });
    renderInApp(<VouchersScreen />);
    const history = await screen.findByRole("region", { name: "Used, expired and cancelled" });
    fireEvent.click(within(history).getByRole("button", { name: "Show older Vouchers" }));
    expect(await within(history).findByRole("alert")).toBeTruthy();

    backend.on("GET /api/club/vouchers/past", {
      status: 200,
      body: { vouchers: [past(2, "2025-03-01T12:00:00+08:00")], nextCursor: null },
    });
    fireEvent.click(within(history).getByRole("button", { name: "Show older Vouchers" }));
    expect(await within(history).findByText(/1 Mar 2025/)).toBeTruthy();
    expect(within(history).queryByRole("alert")).toBeNull();
  });
});
