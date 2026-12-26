// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ClubNumbersSettings } from "@/components/admin/settings/club-numbers";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import { itHoldsItsFieldsWhileSaving } from "./support/settings";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/settings" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const CLUB = {
  earn: { detailingPointsPerRm: 1, carRmPerPoint: 100 },
  tiers: {
    silver: { threshold: 0, discountPct: 0, multiplier: 1 },
    gold: { threshold: 3000, discountPct: 5, multiplier: 1.25 },
    platinum: { threshold: 10000, discountPct: 10, multiplier: 1.5 },
    black: { threshold: 30000, discountPct: 15, multiplier: 2 },
  },
  pendingDays: { job: 7, car: 14 },
  expiryMonths: 24,
  deposits: { bookingFixedSen: 10000, bookingMinSen: 30000, quotationPct: 30 },
  carDiscountCapSen: 200000,
  referralPoints: 300,
  vouchers: { months: 6, cancelledReturnDays: 90 },
};

const PASSWORD = "abcabcabcabc";

const clubForm = () => screen.findByRole("form", { name: "WG Club numbers" });
const field = (scope: HTMLElement, name: string) => within(scope).getByRole("spinbutton", { name }) as HTMLInputElement;
const tier = (form: HTMLElement, name: string) => within(form).getByRole("group", { name });
const type = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
// what a field reads back under it, by the description it points to
const echoOf = (input: HTMLElement) =>
  (input.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ")
    .replace(/\s+/g, " ");
const save = (form: HTMLElement, password = PASSWORD) => {
  fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: password } });
  fireEvent.click(within(form).getByRole("button", { name: "Save WG Club numbers" }));
};

beforeEach(() => {
  backend.reset();
  backend.on("GET /api/admin/settings/club", { status: 200, body: CLUB });
});

describe("WG Club numbers settings", () => {
  itHoldsItsFieldsWhileSaving(
    () => backend,
    "POST /api/admin/auth/reauth",
    () => <ClubNumbersSettings />,
    "WG Club numbers",
    (form) => type(field(form, "Referral Points"), "350"),
    "Save WG Club numbers",
  );

  it("fills the form with the numbers the server sends, money in ringgit", async () => {
    renderInApp(<ClubNumbersSettings />);
    const form = await clubForm();

    expect(field(form, "Detailing: Points for each RM1 spent").value).toBe("1");
    expect(field(form, "Cars: RM spent for each Point").value).toBe("100");
    expect(field(tier(form, "Gold"), "Points to reach").value).toBe("3000");
    expect(field(tier(form, "Gold"), "Discount (%)").value).toBe("5");
    expect(field(tier(form, "Platinum"), "Points multiplier").value).toBe("1.5");
    expect(field(form, "Booking Deposit (RM)").value).toBe("100.00");
    expect(field(form, "Bookings from this total need a Deposit (RM)").value).toBe("300.00");
    expect(field(form, "Quotation Deposit (%)").value).toBe("30");
    expect(field(form, "Most Points can take off a car (RM)").value).toBe("2000.00");
    expect(field(form, "Points stay Pending after a Job (days)").value).toBe("7");
    expect(field(form, "Points expire after (months)").value).toBe("24");
    expect(field(form, "Referral Points").value).toBe("300");
    expect(field(form, "Vouchers last (months)").value).toBe("6");
  });

  it("is its own page, titled once, with the way back to every setting", async () => {
    renderInApp(<ClubNumbersSettings />);
    await clubForm();

    expect(screen.getByRole("heading", { level: 1, name: "WG Club numbers" })).toBeTruthy();
    expect(screen.getAllByRole("heading", { name: "WG Club numbers" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "All settings" }).getAttribute("href")).toBe("/settings");
  });

  it("reads big numbers back with their separators as they're typed", async () => {
    renderInApp(<ClubNumbersSettings />);
    const form = await clubForm();

    expect(within(tier(form, "Gold")).getByText("3,000 Points")).toBeTruthy();
    expect(within(form).getByText("RM 2,000.00")).toBeTruthy();
    type(field(tier(form, "Black"), "Points to reach"), "45000");
    expect(within(tier(form, "Black")).getByText("45,000 Points")).toBeTruthy();
    expect(field(tier(form, "Black"), "Points to reach").getAttribute("aria-describedby")).toBeTruthy();
    type(field(form, "Most Points can take off a car (RM)"), "12500.5");
    expect(echoOf(field(form, "Most Points can take off a car (RM)"))).toContain("RM 12,500.50");
    // nothing read back while the field doesn't hold a number
    type(field(form, "Referral Points"), "");
    expect(within(form).queryByText(/^300 Points$/)).toBeNull();
  });

  it("saves every number with the password first, and shows what the server kept", async () => {
    const order: string[] = [];
    backend.on("POST /api/admin/auth/reauth", () => (order.push("reauth"), { status: 204 }));
    backend.on("PUT /api/admin/settings/club", (call) => {
      order.push("save");
      return { status: 200, body: call.body };
    });
    renderInApp(<ClubNumbersSettings />);
    const form = await clubForm();

    type(field(tier(form, "Gold"), "Discount (%)"), "6");
    type(field(form, "Booking Deposit (RM)"), "120.50");
    type(field(form, "Most Points can take off a car (RM)"), "2500");
    save(form);

    expect(await screen.findByRole("status", { name: "WG Club numbers saved" })).toBeTruthy();
    expect(order).toEqual(["reauth", "save"]);
    expect(backend.callsTo("POST /api/admin/auth/reauth")[0]?.body).toEqual({ password: PASSWORD });
    expect(backend.callsTo("PUT /api/admin/settings/club")[0]?.body).toEqual({
      ...CLUB,
      tiers: { ...CLUB.tiers, gold: { ...CLUB.tiers.gold, discountPct: 6 } },
      deposits: { ...CLUB.deposits, bookingFixedSen: 12050 },
      carDiscountCapSen: 250000,
    });
    expect(field(form, "Booking Deposit (RM)").value).toBe("120.50");
    expect(field(form, "Most Points can take off a car (RM)").value).toBe("2500.00");
    expect((within(form).getByLabelText("Your password") as HTMLInputElement).value).toBe("");
  });

  it("marks the numbers the server refused", async () => {
    backend.on("POST /api/admin/auth/reauth", { status: 204 });
    backend.on(
      "PUT /api/admin/settings/club",
      problemReply("validation", 400, {
        errors: [
          { path: "tiers.gold.threshold", message: "Too small" },
          { path: "tiers", message: "Each Tier needs more Points than the last" },
        ],
      }),
    );
    renderInApp(<ClubNumbersSettings />);
    const form = await clubForm();

    type(field(tier(form, "Gold"), "Points to reach"), "20000");
    save(form);

    expect(
      await within(form).findByText(
        "Each Tier needs more Points than the one before, and can't give less discount or earn more slowly.",
      ),
    ).toBeTruthy();
    expect(field(tier(form, "Gold"), "Points to reach").getAttribute("aria-invalid")).toBe("true");
    expect(field(tier(form, "Gold"), "Discount (%)").getAttribute("aria-invalid")).toBeNull();
    expect(within(form).getByText("Check the highlighted details.")).toBeTruthy();
    expect(screen.queryByRole("status", { name: "WG Club numbers saved" })).toBeNull();
  });

  it("saves nothing when the password is wrong or locked", async () => {
    backend.on("POST /api/admin/auth/reauth", problemReply("sign-in-failed", 401));
    renderInApp(<ClubNumbersSettings />);
    const form = await clubForm();

    type(field(form, "Referral Points"), "350");
    save(form, "xyzxyzxyzxyz");
    expect(await within(form).findByText("That isn't your password. Nothing changed.")).toBeTruthy();

    backend.on("POST /api/admin/auth/reauth", problemReply("locked", 429, { retryAfterSeconds: 600 }));
    fireEvent.click(within(form).getByRole("button", { name: "Save WG Club numbers" }));
    expect(await within(form).findByText("Too many tries. Try again in 10 minutes.")).toBeTruthy();
    expect(backend.callsTo("PUT /api/admin/settings/club")).toHaveLength(0);
  });

  it("says when another save got in the way", async () => {
    backend.on("POST /api/admin/auth/reauth", { status: 204 });
    backend.on("PUT /api/admin/settings/club", problemReply("conflict", 422));
    renderInApp(<ClubNumbersSettings />);
    const form = await clubForm();

    type(field(form, "Referral Points"), "350");
    save(form);
    expect(await within(form).findByText("Another save got in the way. Nothing changed; save again.")).toBeTruthy();
  });

  it("shows a skeleton while loading, then the problem with its trace ID", async () => {
    backend.on("GET /api/admin/settings/club", problemReply("internal", 500));
    renderInApp(<ClubNumbersSettings />);

    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText("Trace ID: trace-0000")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("refuses anyone but the Owner", async () => {
    backend.on("GET /api/admin/settings/club", problemReply("forbidden", 403));
    renderInApp(<ClubNumbersSettings />);

    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryByRole("form", { name: "WG Club numbers" })).toBeNull();
  });

  it("reads in Bahasa Melayu too", async () => {
    renderInApp(<ClubNumbersSettings />, "ms");
    const form = await screen.findByRole("form", { name: "Nombor WG Club" });
    expect(field(form, "Deposit Tempahan (RM)").value).toBe("100.00");
    expect(within(form).getByRole("button", { name: "Simpan nombor WG Club" })).toBeTruthy();
  });
});
