// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BookingTermsSettings } from "@/components/admin/settings/booking-terms";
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

const id = (n: number) => `0193b6c0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const RULE = { refundBeforeCutoff: true, keepInsideCutoff: true, keepOnNoShow: true };

const version = (n: number, over: Record<string, unknown> = {}) => ({
  id: id(n),
  version: n,
  body: { en: `Terms v${n} in English.`, ms: `Terma v${n} dalam BM.`, "zh-CN": `第${n}版条款。` },
  cutoffHours: 24,
  depositRule: RULE,
  publishedAt: `2026-12-0${n}T09:00:00+08:00`,
  inForce: false,
  bookings: 0,
  customers: 0,
  ...over,
});

const V1 = version(1, { bookings: 31, customers: 18 });
const V2 = version(2, { inForce: true, bookings: 12, customers: 9 });

const serve = (versions: unknown[]) =>
  backend.on("GET /api/admin/settings/booking-terms", { status: 200, body: { versions } });

const V3 = version(3, {
  body: {
    en: "Cancel 48 hours ahead for your Deposit back.",
    ms: "Batal 48 jam lebih awal untuk Deposit dipulangkan.",
    "zh-CN": "提前 48 小时取消可退还订金。",
  },
  cutoffHours: 48,
  depositRule: { ...RULE, keepOnNoShow: false },
  publishedAt: "2026-12-12T08:30:00+08:00",
  inForce: true,
});

const PASSWORD = "abcabcabcabc";

const versionList = () => screen.findByRole("list", { name: "Booking Terms versions" });
const publishForm = () => screen.findByRole("form", { name: "Publish a new version" });
const fill = (form: HTMLElement, label: string, value: string) =>
  fireEvent.change(within(form).getByRole("textbox", { name: label }), { target: { value } });

beforeEach(() => {
  backend.reset();
  serve([V2, V1]);
});

describe("Booking Terms settings", () => {
  itHoldsItsFieldsWhileSaving(
    () => backend,
    "POST /api/admin/auth/reauth",
    () => <BookingTermsSettings />,
    "Publish a new version",
    (form) => fill(form, "Terms in English", "Terms v3 in English."),
    "Publish version 3",
  );

  it("is its own page, titled once, with the way back to every setting", async () => {
    renderInApp(<BookingTermsSettings />);
    await versionList();

    expect(screen.getByRole("heading", { level: 1, name: "Booking Terms" })).toBeTruthy();
    expect(screen.getAllByRole("heading", { name: "Booking Terms" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "All settings" }).getAttribute("href")).toBe("/settings");
    expect(screen.getByRole("heading", { level: 2, name: "Publish a new version" })).toBeTruthy();
  });

  it("lists every version, newest first, with the one in force and who accepted each", async () => {
    renderInApp(<BookingTermsSettings />);

    const [newest, oldest] = within(await versionList()).getAllByRole("article");
    expect(within(newest!).getByRole("heading", { name: "Version 2" })).toBeTruthy();
    expect(within(newest!).getByText("In force")).toBeTruthy();
    expect(within(newest!).getByText("Accepted on 12 Bookings by 9 Customers")).toBeTruthy();
    expect(within(newest!).getByText("Cut-off 24 hours before the Booking")).toBeTruthy();
    expect(within(newest!).getByText("Terms v2 in English.")).toBeTruthy();

    expect(within(oldest!).getByRole("heading", { name: "Version 1" })).toBeTruthy();
    expect(within(oldest!).queryByText("In force")).toBeNull();
    expect(within(oldest!).getByText("Accepted on 31 Bookings by 18 Customers")).toBeTruthy();
  });

  it("publishes a new version from the newest one, after the password, and lists it in force", async () => {
    const order: string[] = [];
    backend.on("POST /api/admin/auth/reauth", () => (order.push("reauth"), { status: 204 }));
    backend.on("POST /api/admin/settings/booking-terms", () => {
      order.push("publish");
      serve([V3, { ...V2, inForce: false }, V1]);
      return { status: 201, body: V3 };
    });
    renderInApp(<BookingTermsSettings />);
    const form = await publishForm();

    expect(within(form).getByRole("textbox", { name: "Terms in English" })).toHaveProperty(
      "value",
      "Terms v2 in English.",
    );
    fill(form, "Terms in English", "Cancel 48 hours ahead for your Deposit back.");
    fill(form, "Terms in Bahasa Melayu", "Batal 48 jam lebih awal untuk Deposit dipulangkan.");
    fill(form, "Terms in 中文", "提前 48 小时取消可退还订金。");
    fireEvent.change(within(form).getByRole("spinbutton", { name: "Cut-off (hours before the Booking)" }), {
      target: { value: "48" },
    });
    fireEvent.click(within(form).getByRole("checkbox", { name: "Keep the Deposit on a no-show" }));
    fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: PASSWORD } });
    fireEvent.click(within(form).getByRole("button", { name: "Publish version 3" }));

    expect(await screen.findByRole("status", { name: "Version 3 is in force" })).toBeTruthy();
    expect(order).toEqual(["reauth", "publish"]);
    expect(backend.callsTo("POST /api/admin/auth/reauth")[0]?.body).toEqual({ password: PASSWORD });
    expect(backend.callsTo("POST /api/admin/settings/booking-terms")[0]?.body).toEqual({
      replaces: 2,
      body: {
        en: "Cancel 48 hours ahead for your Deposit back.",
        ms: "Batal 48 jam lebih awal untuk Deposit dipulangkan.",
        "zh-CN": "提前 48 小时取消可退还订金。",
      },
      cutoffHours: 48,
      depositRule: { refundBeforeCutoff: true, keepInsideCutoff: true, keepOnNoShow: false },
    });

    const newest = await waitFor(async () => {
      const [first] = within(await versionList()).getAllByRole("article");
      expect(within(first!).getByRole("heading", { name: "Version 3" })).toBeTruthy();
      return first!;
    });
    expect(within(newest).getByText("In force")).toBeTruthy();
    expect(within(newest).getByText("Deposit refunded on a no-show")).toBeTruthy();
    const form2 = await publishForm();
    expect(within(form2).getByLabelText("Your password")).toHaveProperty("value", "");
    expect(within(form2).getByRole("button", { name: "Publish version 4" })).toBeTruthy();
  });

  it("says someone published first, reloads the list and keeps the Owner's words for another go", async () => {
    backend.on("POST /api/admin/auth/reauth", { status: 204 });
    backend.on("POST /api/admin/settings/booking-terms", () => {
      serve([version(3, { inForce: true }), V2, V1]);
      return problemReply("conflict", 422);
    });
    renderInApp(<BookingTermsSettings />);
    const form = await publishForm();

    fill(form, "Terms in English", "My own rewording.");
    fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: PASSWORD } });
    fireEvent.click(within(form).getByRole("button", { name: "Publish version 3" }));

    expect(
      await within(form).findByText(
        "Someone published a new version first. It's in the list now: check it, then publish yours again.",
      ),
    ).toBeTruthy();
    await waitFor(async () =>
      expect(
        within(within(await versionList()).getAllByRole("article")[0]!).getByRole("heading", { name: "Version 3" }),
      ).toBeTruthy(),
    );
    expect(within(form).getByRole("textbox", { name: "Terms in English" })).toHaveProperty(
      "value",
      "My own rewording.",
    );
    expect(screen.queryByRole("status", { name: /is in force/ })).toBeNull();

    backend.on("POST /api/admin/settings/booking-terms", { status: 201, body: version(4, { inForce: true }) });
    fireEvent.click(await within(form).findByRole("button", { name: "Publish version 4" }));
    expect(await screen.findByRole("status", { name: "Version 4 is in force" })).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/settings/booking-terms")[1]?.body).toMatchObject({
      replaces: 3,
      body: { en: "My own rewording." },
    });
  });

  it("says so when the password is wrong or locked, and publishes nothing", async () => {
    backend.on("POST /api/admin/auth/reauth", problemReply("sign-in-failed", 401));
    renderInApp(<BookingTermsSettings />);
    const form = await publishForm();

    fill(form, "Terms in English", "Terms v3 in English.");
    fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: "xyzxyzxyzxyz" } });
    fireEvent.click(within(form).getByRole("button", { name: "Publish version 3" }));
    expect(await within(form).findByText("That isn't your password. Nothing changed.")).toBeTruthy();

    backend.on("POST /api/admin/auth/reauth", problemReply("locked", 429, { retryAfterSeconds: 900 }));
    fireEvent.click(within(form).getByRole("button", { name: "Publish version 3" }));
    expect(await within(form).findByText("Too many tries. Try again in 15 minutes.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/settings/booking-terms")).toHaveLength(0);
  });

  it("says so when the server refuses the publish", async () => {
    backend.on("POST /api/admin/auth/reauth", { status: 204 });
    backend.on("POST /api/admin/settings/booking-terms", problemReply("forbidden", 403));
    renderInApp(<BookingTermsSettings />);
    const form = await publishForm();

    fill(form, "Terms in English", "Terms v3 in English.");
    fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: PASSWORD } });
    fireEvent.click(within(form).getByRole("button", { name: "Publish version 3" }));
    expect(await within(form).findByText("You don't have access to this. Nothing changed.")).toBeTruthy();
    expect(within(form).queryByText("Trace ID: trace-0000")).toBeNull();
  });

  it("marks a language left empty when the server refuses it", async () => {
    backend.on("POST /api/admin/auth/reauth", { status: 204 });
    backend.on(
      "POST /api/admin/settings/booking-terms",
      problemReply("validation", 400, { errors: [{ path: "body.ms", message: "Too small" }] }),
    );
    renderInApp(<BookingTermsSettings />);
    const form = await publishForm();

    fill(form, "Terms in Bahasa Melayu", "");
    fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: PASSWORD } });
    fireEvent.click(within(form).getByRole("button", { name: "Publish version 3" }));
    expect(await within(form).findByText("Write the terms in this language.")).toBeTruthy();
    expect(within(form).getByRole("textbox", { name: "Terms in Bahasa Melayu" }).getAttribute("aria-invalid")).toBe(
      "true",
    );
    expect(within(form).getByRole("textbox", { name: "Terms in English" }).getAttribute("aria-invalid")).toBeNull();
  });

  it("caps each language at the contract's length and says so when the server finds one too long", async () => {
    backend.on("POST /api/admin/auth/reauth", { status: 204 });
    backend.on(
      "POST /api/admin/settings/booking-terms",
      problemReply("validation", 400, { errors: [{ path: "body.zh-CN", message: "Too big" }] }),
    );
    renderInApp(<BookingTermsSettings />);
    const form = await publishForm();

    for (const label of ["Terms in English", "Terms in Bahasa Melayu", "Terms in 中文"]) {
      expect(within(form).getByRole("textbox", { name: label }).getAttribute("maxlength")).toBe("5000");
    }
    fill(form, "Terms in 中文", "条款".repeat(40));
    fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: PASSWORD } });
    fireEvent.click(within(form).getByRole("button", { name: "Publish version 3" }));

    expect(await within(form).findByText("Keep the terms to 5,000 characters or fewer.")).toBeTruthy();
    expect(within(form).queryByText("Write the terms in this language.")).toBeNull();
    expect(within(form).getByRole("textbox", { name: "Terms in 中文" }).getAttribute("aria-invalid")).toBe("true");
  });

  it("offers the first version when there are none yet", async () => {
    serve([]);
    backend.on("POST /api/admin/auth/reauth", { status: 204 });
    backend.on("POST /api/admin/settings/booking-terms", { status: 201, body: version(1, { inForce: true }) });
    renderInApp(<BookingTermsSettings />);

    expect(await screen.findByText("No Booking Terms yet")).toBeTruthy();
    const form = await publishForm();
    fill(form, "Terms in English", "First terms.");
    fill(form, "Terms in Bahasa Melayu", "Terma pertama.");
    fill(form, "Terms in 中文", "第一版条款。");
    fireEvent.change(within(form).getByRole("spinbutton", { name: "Cut-off (hours before the Booking)" }), {
      target: { value: "24" },
    });
    fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: PASSWORD } });
    fireEvent.click(within(form).getByRole("button", { name: "Publish version 1" }));

    expect(await screen.findByRole("status", { name: "Version 1 is in force" })).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/settings/booking-terms")[0]?.body).toMatchObject({
      replaces: null,
      cutoffHours: 24,
    });
  });

  it("shows a skeleton while loading, then the problem with its trace ID, and tries again", async () => {
    backend.on("GET /api/admin/settings/booking-terms", problemReply("internal", 500));
    renderInApp(<BookingTermsSettings />);

    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText("Trace ID: trace-0000")).toBeTruthy();

    serve([V2, V1]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await versionList()).toBeTruthy();
  });

  it("refuses anyone but the Owner", async () => {
    backend.on("GET /api/admin/settings/booking-terms", problemReply("forbidden", 403));
    renderInApp(<BookingTermsSettings />);

    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Publish version 3" })).toBeNull();
  });
});
