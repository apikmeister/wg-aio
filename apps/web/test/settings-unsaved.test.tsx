// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BranchHoursSettings } from "@/components/admin/settings/branch-hours";
import { DurationsSettings, PricesSettings } from "@/components/admin/settings/rates";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import { BRANCHES, CERAMIC, CHERAS, CLEAN, KD, PASSWORD, SERVICES, press, typeInto } from "./support/settings";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push }),
  usePathname: () => "/settings/prices",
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

const PRICES = "GET /api/admin/settings/prices";
const DURATIONS = "GET /api/admin/settings/durations";
const HOURS = "GET /api/admin/settings/branch-hours";

const PRICE_RATES = [
  { serviceId: CLEAN.id, sizeClass: "S", priceSen: 5000 },
  { serviceId: CLEAN.id, sizeClass: "M", priceSen: 6000 },
  { serviceId: CERAMIC.id, sizeClass: "M", priceSen: 119900 },
];
const DURATION_RATES = [
  { serviceId: CLEAN.id, sizeClass: "S", durationMin: 60 },
  { serviceId: CLEAN.id, sizeClass: "M", durationMin: 75 },
];
const week = (branchId: string) =>
  Array.from({ length: 7 }, (_, weekday) => ({ branchId, weekday, opensAt: "10:00", closesAt: "21:00" }));

const cell = (scope: HTMLElement, name: string) => within(scope).getByRole("spinbutton", { name }) as HTMLInputElement;
const changedMark = (input: HTMLElement) => input.closest("[data-changed]");
// the list of edits, one line each, its parts spaced as they show
const changeLines = (scope: HTMLElement) =>
  within(scope)
    .queryAllByRole("listitem")
    .map((li) => Array.from(li.children, (part) => (part.textContent ?? "").replace(/\s+/g, " ")).join(" "));
const pricesForm = () => screen.findByRole("form", { name: "Prices per Size Class" });
const durationsForm = () => screen.findByRole("form", { name: "Durations per Size Class" });
const savePrices = (f: HTMLElement) => within(f).getByRole("button", { name: "Save prices" }) as HTMLButtonElement;

beforeEach(() => {
  backend.reset();
  push.mockClear();
  backend.on(PRICES, { status: 200, body: { services: SERVICES, rates: PRICE_RATES } });
  backend.on(DURATIONS, { status: 200, body: { services: SERVICES, rates: DURATION_RATES } });
  backend.on(HOURS, { status: 200, body: { branches: BRANCHES, hours: [...week(CHERAS.id), ...week(KD.id)] } });
});

describe("what Save will change", () => {
  it("keeps Save off until something changes, and says there's nothing yet", async () => {
    renderInApp(<DurationsSettings />);
    const f = await durationsForm();

    expect(within(f).getByText("No changes yet.")).toBeTruthy();
    expect((within(f).getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps a password Save off with the password typed but nothing changed", async () => {
    renderInApp(<PricesSettings />);
    const f = await pricesForm();

    typeInto(within(f).getByLabelText("Your password"), PASSWORD);
    expect(within(f).getByText("No changes yet.")).toBeTruthy();
    expect(savePrices(f).disabled).toBe(true);
  });

  it("lists an edited price old to new and marks its cell, until it's put back", async () => {
    renderInApp(<PricesSettings />);
    const f = await pricesForm();
    const price = cell(f, "Clean, Size Class M (RM)");
    expect(changedMark(price)).toBeNull();

    typeInto(price, "65.5");
    expect(within(f).getByText("1 change not saved yet")).toBeTruthy();
    expect(changeLines(f)).toEqual(["Clean · M: RM 60.00 → changes to RM 65.50"]);
    expect(changedMark(price)).not.toBeNull();
    expect(changedMark(cell(f, "Clean, Size Class S (RM)"))).toBeNull();
    typeInto(within(f).getByLabelText("Your password"), PASSWORD);
    expect(savePrices(f).disabled).toBe(false);

    typeInto(price, "60.00");
    expect(within(f).getByText("No changes yet.")).toBeTruthy();
    expect(changeLines(f)).toEqual([]);
    expect(changedMark(price)).toBeNull();
    expect(savePrices(f).disabled).toBe(true);
  });

  it("counts every edit, across Services", async () => {
    renderInApp(<PricesSettings />);
    const f = await pricesForm();

    typeInto(cell(f, "Clean, Size Class S (RM)"), "55");
    typeInto(cell(f, "Ceramic Coating, Size Class M (RM)"), "1250");
    expect(within(f).getByText("2 changes not saved yet")).toBeTruthy();
    expect(changeLines(f)).toEqual([
      "Clean · S: RM 50.00 → changes to RM 55.00",
      "Ceramic Coating · M: RM 1,199.00 → changes to RM 1,250.00",
    ]);
  });

  it("shows that it saved, with the list gone, once the server keeps the edit", async () => {
    backend.on("POST /api/admin/auth/reauth", { status: 204 });
    backend.on("PUT /api/admin/settings/prices", (call) => ({ status: 200, body: call.body }));
    renderInApp(<PricesSettings />);
    const f = await pricesForm();

    typeInto(cell(f, "Clean, Size Class M (RM)"), "65");
    typeInto(within(f).getByLabelText("Your password"), PASSWORD);
    fireEvent.click(savePrices(f));

    expect(await within(f).findByRole("status", { name: "Changes saved" })).toBeTruthy();
    expect(within(f).queryByText(/not saved yet/)).toBeNull();
    expect(within(f).queryByText("No changes yet.")).toBeNull();
    expect(changedMark(cell(f, "Clean, Size Class M (RM)"))).toBeNull();
    expect(savePrices(f).disabled).toBe(true);
  });

  it("does the same where Save needs no password", async () => {
    backend.on("PUT /api/admin/settings/durations", (call) => ({ status: 200, body: call.body }));
    renderInApp(<DurationsSettings />);
    const f = await durationsForm();

    typeInto(cell(f, "Clean, Size Class M (minutes)"), "80");
    expect(changeLines(f)).toEqual(["Clean · M: 75 min → changes to 80 min"]);
    press(f, "Save changes");

    expect(await within(f).findByRole("status", { name: "Changes saved" })).toBeTruthy();
    expect(within(f).queryByText(/not saved yet/)).toBeNull();
    expect(within(f).queryByText("No changes yet.")).toBeNull();
  });

  it("marks a Branch with edits in the picker once another Branch is picked", async () => {
    renderInApp(<BranchHoursSettings />);
    const f = await screen.findByRole("form", { name: "Branch hours" });
    expect(within(f).getByRole("radio", { name: "Cheras" })).toBeTruthy();

    const cheras = within(f).getByRole("table", { name: "Opening hours at Cheras" });
    typeInto(within(cheras).getByLabelText("Closes on Monday"), "20:00");
    fireEvent.click(within(f).getByRole("radio", { name: "Kota Damansara" }));

    expect(within(f).getByRole("radio", { name: /^Cheras ?\(has changes not saved\)$/ })).toBeTruthy();
    expect(within(f).getByRole("radio", { name: "Kota Damansara" })).toBeTruthy();
    expect(changeLines(f)).toEqual(["Cheras · Monday: 10:00–21:00 → changes to 10:00–20:00"]);
  });
});

describe("leaving with edits not saved", () => {
  const back = () => screen.getByRole("link", { name: "All settings" });

  it("asks first, and stays put on Keep editing", async () => {
    renderInApp(<DurationsSettings />);
    const f = await durationsForm();
    typeInto(cell(f, "Clean, Size Class M (minutes)"), "80");

    const reached = vi.fn();
    back().addEventListener("click", reached);
    fireEvent.click(back());

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Leave without saving?")).toBeTruthy();
    expect(reached).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(push).not.toHaveBeenCalled();
    expect(cell(f, "Clean, Size Class M (minutes)").value).toBe("80");
  });

  it("goes where the link leads on Leave and lose them", async () => {
    renderInApp(<DurationsSettings />);
    const f = await durationsForm();
    typeInto(cell(f, "Clean, Size Class M (minutes)"), "80");

    fireEvent.click(back());
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Leave and lose them" }));

    expect(push).toHaveBeenCalledWith("/settings");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("lets the link through when nothing's changed", async () => {
    renderInApp(<DurationsSettings />);
    await durationsForm();

    // the link's own listener stops jsdom navigating away
    const reached = vi.fn((e: Event) => e.preventDefault());
    back().addEventListener("click", reached);
    fireEvent.click(back());

    expect(reached).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lets the link through again once the edit is put back", async () => {
    renderInApp(<DurationsSettings />);
    const f = await durationsForm();
    typeInto(cell(f, "Clean, Size Class M (minutes)"), "80");
    typeInto(cell(f, "Clean, Size Class M (minutes)"), "75");

    const reached = vi.fn((e: Event) => e.preventDefault());
    back().addEventListener("click", reached);
    fireEvent.click(back());

    expect(reached).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
