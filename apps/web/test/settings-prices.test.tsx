// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PricesSettings } from "@/components/admin/settings/rates";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import {
  CERAMIC,
  CLEAN,
  PASSWORD,
  SERVICES,
  itHoldsItsFieldsWhileSaving,
  itShowsTheStandardStates,
  typeInto,
} from "./support/settings";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/settings/prices" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const READ = "GET /api/admin/settings/prices";
const SAVE = "PUT /api/admin/settings/prices";
const REAUTH = "POST /api/admin/auth/reauth";
const FORM = "Prices per Size Class";

const RATES = [
  { serviceId: CLEAN.id, sizeClass: "S", priceSen: 5000 },
  { serviceId: CLEAN.id, sizeClass: "M", priceSen: 6000 },
  { serviceId: CLEAN.id, sizeClass: "L", priceSen: 7000 },
  { serviceId: CLEAN.id, sizeClass: "XL", priceSen: 8000 },
  { serviceId: CERAMIC.id, sizeClass: "S", priceSen: 99900 },
  { serviceId: CERAMIC.id, sizeClass: "M", priceSen: 119900 },
  { serviceId: CERAMIC.id, sizeClass: "L", priceSen: 139900 },
];

const form = () => screen.findByRole("form", { name: FORM });
const cell = (scope: HTMLElement, name: string) => within(scope).getByRole("spinbutton", { name }) as HTMLInputElement;
const save = (f: HTMLElement, password = PASSWORD) => {
  fireEvent.change(within(f).getByLabelText("Your password"), { target: { value: password } });
  fireEvent.click(within(f).getByRole("button", { name: "Save prices" }));
};

beforeEach(() => {
  backend.reset();
  backend.on(READ, { status: 200, body: { services: SERVICES, rates: RATES } });
});

describe("Prices per Size Class settings", () => {
  it("shows each Service's price at each Size Class in ringgit", async () => {
    renderInApp(<PricesSettings />);
    const f = await form();

    expect(cell(f, "Clean, Size Class M (RM)").value).toBe("60.00");
    expect(cell(f, "Ceramic Coating, Size Class L (RM)").value).toBe("1399.00");
    expect(within(f).queryByRole("spinbutton", { name: "Ceramic Coating, Size Class XL (RM)" })).toBeNull();
    expect(within(f).getByText("Not priced")).toBeTruthy();
  });

  it("names the unit once, in each Size Class's column heading, not in every cell", async () => {
    renderInApp(<PricesSettings />);
    const f = await form();

    const heads = within(within(f).getByRole("table", { name: "Prices" })).getAllByRole("columnheader");
    // the long heading for a laptop, the short one for a phone; CSS shows one
    expect(heads.map((h) => Array.from(h.querySelectorAll("span"), (s) => s.textContent))).toEqual([
      [],
      ["Size Class S (RM)", "S · RM"],
      ["Size Class M (RM)", "M · RM"],
      ["Size Class L (RM)", "L · RM"],
      ["Size Class XL (RM)", "XL · RM"],
    ]);
    expect(f.querySelector("[data-label]")).toBeNull();
  });

  it("takes the password first, then sends every price in sen", async () => {
    const order: string[] = [];
    backend.on(REAUTH, () => (order.push("reauth"), { status: 204 }));
    backend.on(SAVE, (call) => (order.push("save"), { status: 200, body: call.body }));
    renderInApp(<PricesSettings />);
    const f = await form();

    typeInto(cell(f, "Ceramic Coating, Size Class L (RM)"), "1450.50");
    save(f);

    expect(await screen.findByRole("status", { name: "Changes saved" })).toBeTruthy();
    expect(order).toEqual(["reauth", "save"]);
    expect(backend.callsTo(REAUTH)[0]?.body).toEqual({ password: PASSWORD });
    expect(backend.callsTo(SAVE)[0]?.body).toEqual({
      rates: RATES.map((r) => (r.serviceId === CERAMIC.id && r.sizeClass === "L" ? { ...r, priceSen: 145050 } : r)),
    });
    expect(cell(f, "Ceramic Coating, Size Class L (RM)").value).toBe("1450.50");
  });

  it("saves nothing when the password is wrong or locked", async () => {
    backend.on(REAUTH, problemReply("sign-in-failed", 401));
    renderInApp(<PricesSettings />);
    const f = await form();

    typeInto(cell(f, "Clean, Size Class M (RM)"), "65.00");
    save(f, "xyzxyzxyzxyz");
    expect(await within(f).findByText("That isn't your password. Nothing changed.")).toBeTruthy();

    backend.on(REAUTH, problemReply("locked", 429, { retryAfterSeconds: 600 }));
    fireEvent.click(within(f).getByRole("button", { name: "Save prices" }));
    expect(await within(f).findByText("Too many tries. Try again in 10 minutes.")).toBeTruthy();
    expect(backend.callsTo(SAVE)).toHaveLength(0);
  });

  it("marks a price that can't be one at once, and holds Save", async () => {
    renderInApp(<PricesSettings />);
    const f = await screen.findByRole("form");
    typeInto(within(f).getByLabelText("Your password"), PASSWORD);
    typeInto(cell(f, "Ceramic Coating, Size Class M (RM)"), "-5");
    expect(cell(f, "Ceramic Coating, Size Class M (RM)").getAttribute("aria-invalid")).toBe("true");
    expect(within(f).getByText("Fix the number marked in red to save.")).toBeTruthy();
    expect(within(f).queryByText(/-5/)).toBeNull();
    expect(within(f).getByRole("button", { name: /^Save/ }).hasAttribute("disabled")).toBe(true);
    // PPF and film have no prices here
    expect(screen.getByRole("link", { name: "Quotations" }).getAttribute("href")).toBe("/quotations");
  });

  it("marks the price the server refused", async () => {
    backend.on(REAUTH, { status: 204 });
    backend.on(SAVE, problemReply("validation", 400, { errors: [{ path: "rates.5.priceSen", message: "Too big" }] }));
    renderInApp(<PricesSettings />);
    const f = await form();

    typeInto(cell(f, "Ceramic Coating, Size Class M (RM)"), "9999999");
    save(f);

    expect(await within(f).findByText("Check the highlighted details.")).toBeTruthy();
    expect(cell(f, "Ceramic Coating, Size Class M (RM)").getAttribute("aria-invalid")).toBe("true");
    expect(cell(f, "Ceramic Coating, Size Class S (RM)").getAttribute("aria-invalid")).toBeNull();
  });

  it("says when a Service isn't priced by Size Class any more", async () => {
    backend.on(REAUTH, { status: 204 });
    backend.on(SAVE, problemReply("unknown-rate", 422));
    renderInApp(<PricesSettings />);
    const f = await form();

    typeInto(cell(f, "Clean, Size Class M (RM)"), "65.00");
    save(f);
    expect(
      await within(f).findByText(
        "One of these Services isn't priced by Size Class any more. Reload the page and try again.",
      ),
    ).toBeTruthy();
  });

  it("says when no Service is priced by Size Class", async () => {
    backend.on(READ, { status: 200, body: { services: [], rates: [] } });
    renderInApp(<PricesSettings />);

    expect(await screen.findByText("No Service is priced by Size Class yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save prices" })).toBeNull();
  });

  itHoldsItsFieldsWhileSaving(
    () => backend,
    "POST /api/admin/auth/reauth",
    () => <PricesSettings />,
    FORM,
    (f) => typeInto(cell(f, "Clean, Size Class M (RM)"), "65.00"),
    "Save prices",
  );

  itShowsTheStandardStates(
    () => backend,
    READ,
    () => <PricesSettings />,
    FORM,
  );
});
