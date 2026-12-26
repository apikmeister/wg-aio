// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WalkInScreen } from "@/components/walk-ins/walk-in-screen";
import { dropHandedPhone, handedPhone } from "@/lib/hand-over";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const BRANCH = "0193b6c0-0000-7000-8000-000000000901";
const DATE = "2026-12-12";
const at = (hhmm: string) => `${DATE}T${hhmm}:00+08:00`;

let n = 500;
const uuid = () => `0193b6c0-0000-7000-8000-${String(++n).padStart(12, "0")}`;

const bay = (code: string, type: "wash" | "general" | "film", active = true) => ({
  id: uuid(),
  code,
  type,
  active,
  items: [],
});
const W1 = bay("W1", "wash");
const G1 = bay("G1", "general");
const F1 = bay("F1", "film");
const F2 = bay("F2", "film", false);

const queued = (position: number, make: string, model: string, plate: string, start: string | null) => ({
  id: uuid(),
  position,
  vehicle: { make, model, plate },
  customer: { name: "Lim Wei", phone: "011-•••• 1005" },
  bayType: "general" as const,
  durationMin: 90,
  estimatedStart: start ? at(start) : null,
});

const board = (queue: ReturnType<typeof queued>[] = []) => ({
  view: "full",
  pickDay: true,
  date: DATE,
  now: at("10:40"),
  hours: { opensAt: "10:00", closesAt: "21:00" },
  bays: [W1, G1, F1, F2],
  queue,
});

const service = (
  code: string,
  en: string,
  priceSen: number,
  durationMin: number,
  group: string,
  goesWith: string[] = [],
) => ({
  id: uuid(),
  code,
  name: { en, ms: `${en} (BM)` },
  bayType: code === "premium_car_wash" || code === "hydro_sealant" ? "wash" : "general",
  isAddOn: goesWith.length > 0,
  priceSen,
  durationMin,
  group,
  goesWith,
});
const HEADLIGHTS = service("headlight_restoration", "Headlight Restoration & Coating", 24000, 90, "glass_lights");
const WASH = service("premium_car_wash", "Premium Car Wash", 3000, 30, "wash");
const HYDRO = service("hydro_sealant", "Hydro Sealant", 4000, 30, "wash", [WASH.id]);

const options = (sizeClass = "M", termsVersion: number | null = 2) => ({
  branchId: BRANCH,
  sizeClass,
  services: [WASH, HYDRO, HEADLIGHTS],
  termsVersion,
});

const walkIn = (over: Record<string, unknown> = {}) => ({
  id: uuid(),
  status: "assigned",
  position: 3,
  estimatedStart: at("10:40"),
  customer: { id: uuid(), name: "Siti Walk-in", created: true },
  vehicleId: uuid(),
  job: { id: uuid(), code: "J4410AB1", bayId: F1.id, bayCode: "F1", start: at("10:40"), end: at("12:10") },
  ...over,
});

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
  backend.on("GET /api/public/clock", { status: 200, body: { now: "2026-12-12T02:40:00.000Z" } });
  backend.on("GET /api/admin/branches", {
    status: 200,
    body: { branches: [{ id: BRANCH, code: "chr", name: { en: "Cheras" }, doesFilm: true }] },
  });
  backend.on("GET /api/admin/board", { status: 200, body: board() });
  backend.on("GET /api/admin/walk-ins/options", (call) => ({
    status: 200,
    body: options(call.query.get("sizeClass") ?? "M"),
  }));
});

// Make and Model offer suggestions, so they read as comboboxes
const type = (name: string | RegExp, value: string) =>
  fireEvent.change(screen.getByRole(name === "Make" || name === "Model" ? "combobox" : "textbox", { name }), {
    target: { value },
  });
const tick = (name: string | RegExp) => fireEvent.click(screen.getByRole("checkbox", { name }));
const choose = (name: string | RegExp) => fireEvent.click(screen.getByRole("radio", { name }));
const registerButton = () => screen.getByRole("button", { name: "Register Walk-in" });
const registered = () => backend.callsTo("POST /api/admin/walk-ins");

async function pickSize(size = "Medium") {
  fireEvent.click(await screen.findByRole("radio", { name: size }));
  await screen.findByRole("checkbox", { name: /Headlight Restoration/ });
}

// a new Customer's Honda HR-V for headlights, as Front Desk would type it
async function fillIn() {
  renderInApp(<WalkInScreen />);
  await pickSize();
  type("Mobile number", "011-0000 3001");
  type(/^Name/, "Siti Walk-in");
  choose("Bahasa Melayu");
  type("Plate", "WKN 4410");
  type("Make", "Honda");
  type("Model", "HR-V");
  type("Mileage (km)", "61000");
  tick(/Headlight Restoration/);
  tick("The Customer accepted the Booking Terms (version 2) at the counter");
}

describe("registering a Walk-in", { timeout: 20_000 }, () => {
  it("creates the Customer in their language and puts the car in the Bay chosen", async () => {
    backend.on("POST /api/admin/walk-ins", { status: 201, body: walkIn() });
    await fillIn();
    choose("Put in a Bay now");
    choose("F1, Film Bay");
    fireEvent.click(registerButton());

    const done = await screen.findByRole("status", { name: "Walk-in registered" });
    expect(done.textContent).toContain("Job J4410AB1 is in F1, 10:40–12:10.");
    expect(done.textContent).toContain("New Customer: Siti Walk-in");
    expect(registered()[0]!.body).toEqual({
      branchId: BRANCH,
      phone: "+601100003001",
      name: "Siti Walk-in",
      messageLanguage: "ms",
      vehicle: { plate: "WKN 4410", make: "Honda", model: "HR-V", sizeClass: "M" },
      serviceIds: [HEADLIGHTS.id],
      mileageKm: 61000,
      placement: { to: "bay", bayId: F1.id },
      termsAcceptedVersion: 2,
    });

    fireEvent.click(within(done).getByRole("button", { name: "Register another" }));
    expect((screen.getByRole("textbox", { name: "Mobile number" }) as HTMLInputElement).value).toBe("");
  });

  it("queues the car with the server's estimated start, and the queue shows it in order", async () => {
    backend.on("POST /api/admin/walk-ins", () => {
      backend.on("GET /api/admin/board", {
        status: 200,
        body: board([queued(1, "Honda", "HR-V", "VHR 5061", "12:10"), queued(3, "Honda", "HR-V", "WKN 4410", "13:40")]),
      });
      return {
        status: 201,
        body: walkIn({
          status: "waiting",
          estimatedStart: at("13:40"),
          job: null,
          customer: { id: uuid(), name: "Known Customer", created: false },
        }),
      };
    });
    await fillIn();
    choose("Add to the Walk-in Queue");
    fireEvent.click(registerButton());

    const done = await screen.findByRole("status", { name: "Walk-in registered" });
    expect(done.textContent).toContain("Queued at position 3, around 13:40.");
    expect(done.textContent).toContain("Existing Customer: Known Customer");
    expect(registered()[0]!.body).toMatchObject({ placement: { to: "queue" } });

    const queue = screen.getByRole("region", { name: "Walk-in Queue" });
    await waitFor(() => expect(within(queue).getAllByRole("listitem")).toHaveLength(2));
    expect(
      within(queue)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      expect.stringMatching(/^1.*VHR 5061.*Around 12:10/),
      expect.stringMatching(/^3.*WKN 4410.*Around 13:40/),
    ]);
  });

  it("tells Front Desk to make a Booking when no Bay is free for the whole work before closing", async () => {
    backend.on("POST /api/admin/walk-ins", problemReply("no-bay-before-closing", 422));
    await fillIn();
    choose("Add to the Walk-in Queue");
    fireEvent.click(registerButton());

    const state = await screen.findByRole("alert");
    expect(state.textContent).toContain("No Bay before closing");
    expect(state.textContent).toContain(
      "No Bay is free for the whole work before closing, so make the Customer a Booking instead.",
    );
    // the phone goes across in memory, never in the address
    const link = within(state).getByRole("link", { name: "Make a Booking instead" });
    expect(link.getAttribute("href")).toBe(`/bookings/new?branch=${BRANCH}`);
    expect(handedPhone()).toBeUndefined();
    fireEvent.click(link);
    expect(handedPhone()).toBe("+601100003001");
    dropHandedPhone();
  });

  it("sends the Booking Terms version the server gave", async () => {
    backend.on("GET /api/admin/walk-ins/options", { status: 200, body: options("M", 3) });
    backend.on("POST /api/admin/walk-ins", { status: 201, body: walkIn() });
    renderInApp(<WalkInScreen />);
    await pickSize();
    type("Mobile number", "011-0000 3001");
    type("Plate", "WKN 4410");
    type("Mileage (km)", "61000");
    tick(/Headlight Restoration/);
    tick("The Customer accepted the Booking Terms (version 3) at the counter");
    choose("Add to the Walk-in Queue");
    fireEvent.click(registerButton());
    await screen.findByRole("status", { name: "Walk-in registered" });
    expect(registered()[0]!.body).toMatchObject({ termsAcceptedVersion: 3 });
  });

  it("phrases the other refusals", async () => {
    await fillIn();
    choose("Put in a Bay now");
    choose("G1, General Bay");
    for (const [slug, status, words] of [
      ["no-bay-free", 409, "No suitable Bay is free now for the whole work."],
      ["bay-unsuitable", 422, "That Bay doesn't suit the work."],
      ["add-on-rule", 422, "An Add-on needs the Service it goes with."],
      ["terms-not-accepted", 422, "Tick the Booking Terms first."],
    ] as const) {
      backend.on("POST /api/admin/walk-ins", problemReply(slug, status));
      fireEvent.click(registerButton());
      await waitFor(async () => expect((await screen.findByRole("alert")).textContent).toContain(words));
    }
  });

  it("waits for everything it needs before it can be sent, and says what that still is", async () => {
    renderInApp(<WalkInScreen />);
    await screen.findByText("Pick the Vehicle's Size Class to see the Services and prices.");
    expect(screen.queryByRole("checkbox", { name: /Headlight Restoration/ })).toBeNull();
    expect(registerButton()).toHaveProperty("disabled", true);
    expect(
      screen.getByText(
        "Still needed: the mobile number, the plate, the Size Class, the mileage, a Service, the Booking Terms tick and where the Vehicle goes.",
      ),
    ).toBeTruthy();
    await pickSize();
    type("Mobile number", "011-0000 3001");
    type("Plate", "WKN 4410");
    type("Mileage (km)", "61000");
    tick(/Headlight Restoration/);
    choose("Put in a Bay now");
    expect(screen.getByText("Still needed: the Booking Terms tick and a Bay.")).toBeTruthy();
    choose("Add to the Walk-in Queue");
    expect(registerButton()).toHaveProperty("disabled", true);
    expect(screen.getByText("Still needed: the Booking Terms tick.")).toBeTruthy();
    tick(/Booking Terms/);
    expect(registerButton()).toHaveProperty("disabled", false);
    expect(screen.queryByText(/^Still needed/)).toBeNull();
    type("Mileage (km)", "61,000");
    expect(registerButton()).toHaveProperty("disabled", false);
    type("Mileage (km)", "61,000 km");
    expect(registerButton()).toHaveProperty("disabled", true);
  });

  it("knows a returning Customer by their phone, offers their cars and prices for the one picked", async () => {
    const MYVI = { id: uuid(), plate: "VBN 2201", make: "Perodua", model: "Myvi", sizeClass: "S" };
    const HRV = { id: uuid(), plate: "VHR 5061", make: "Honda", model: "HR-V", sizeClass: "M" };
    backend.on("POST /api/admin/booking/customer-lookup", {
      status: 200,
      body: { customer: { id: uuid(), name: "Lim Wei", phone: "+601100001005" }, vehicles: [MYVI, HRV] },
    });
    // a Small car's wash is list-priced lower than a Medium one's
    backend.on("GET /api/admin/walk-ins/options", (call) => {
      const size = call.query.get("sizeClass") ?? "M";
      const body = options(size);
      return { status: 200, body: size === "S" ? { ...body, services: [{ ...WASH, priceSen: 2300 }] } : body };
    });
    backend.on("POST /api/admin/walk-ins", { status: 201, body: walkIn() });
    renderInApp(<WalkInScreen />);
    await screen.findByRole("textbox", { name: "Mobile number" });
    expect(screen.getByRole("radio", { name: "Medium" })).toHaveProperty("checked", false);

    const phone = screen.getByRole("textbox", { name: "Mobile number" });
    fireEvent.change(phone, { target: { value: "011-0000 1005" } });
    fireEvent.blur(phone);
    const cars = await screen.findByRole("radiogroup", { name: "Their cars" });
    expect(backend.callsTo("POST /api/admin/booking/customer-lookup")[0]?.body).toEqual({
      branchId: BRANCH,
      phone: "+601100001005",
    });
    expect(screen.getByText("Existing Customer: Lim Wei")).toBeTruthy();
    // their own details are kept, so there's nothing to fill in
    expect(screen.queryByRole("textbox", { name: /^Name/ })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Message language" })).toBeNull();
    expect(
      within(cars)
        .getAllByRole("radio")
        .map((r) => r.closest("label")?.textContent ?? r.getAttribute("aria-label")),
    ).toEqual([expect.stringContaining("VBN 2201"), expect.stringContaining("VHR 5061"), "Another car"]);

    fireEvent.click(within(cars).getByRole("radio", { name: /Perodua Myvi/ }));
    expect((screen.getByRole("textbox", { name: "Plate" }) as HTMLInputElement).value).toBe("VBN 2201");
    expect((screen.getByRole("combobox", { name: "Make" }) as HTMLInputElement).value).toBe("Perodua");
    expect((screen.getByRole("combobox", { name: "Model" }) as HTMLInputElement).value).toBe("Myvi");
    expect((screen.getByRole("radio", { name: "Small" }) as HTMLInputElement).checked).toBe(true);
    expect(await screen.findByText("RM 23.00")).toBeTruthy();

    type("Mileage (km)", "88000");
    tick(/Premium Car Wash/);
    tick(/Booking Terms/);
    choose("Add to the Walk-in Queue");
    await waitFor(() => expect(registerButton()).toHaveProperty("disabled", false));
    fireEvent.click(registerButton());
    await screen.findByRole("status", { name: "Walk-in registered" });
    expect(registered()[0]!.body).toMatchObject({
      phone: "+601100001005",
      vehicle: { plate: "VBN 2201", make: "Perodua", model: "Myvi", sizeClass: "S" },
      serviceIds: [WASH.id],
    });
  });

  it("drops the car a lookup filled in once the phone changes, or when another car is picked", async () => {
    const MYVI = { id: uuid(), plate: "VBN 2201", make: "Perodua", model: "Myvi", sizeClass: "S" };
    backend.on("POST /api/admin/booking/customer-lookup", {
      status: 200,
      body: { customer: { id: uuid(), name: "Lim Wei", phone: "+601100001005" }, vehicles: [MYVI] },
    });
    backend.on("GET /api/admin/walk-ins/options", (call) => {
      const size = call.query.get("sizeClass") ?? "M";
      const body = options(size);
      return { status: 200, body: size === "S" ? { ...body, services: [{ ...WASH, priceSen: 2300 }] } : body };
    });
    renderInApp(<WalkInScreen />);
    await screen.findByRole("textbox", { name: "Mobile number" });
    const phone = screen.getByRole("textbox", { name: "Mobile number" });
    const plate = () => (screen.getByRole("textbox", { name: "Plate" }) as HTMLInputElement).value;

    fireEvent.change(phone, { target: { value: "011-0000 1005" } });
    fireEvent.blur(phone);
    await waitFor(() => expect(plate()).toBe("VBN 2201"));
    expect(await screen.findByText("RM 23.00")).toBeTruthy();

    fireEvent.change(phone, { target: { value: "011-0000 1006" } });
    expect(plate()).toBe("");
    expect((screen.getByRole("combobox", { name: "Make" }) as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("radio", { name: "Small" }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText("Pick the Vehicle's Size Class to see the Services and prices.")).toBeTruthy();

    fireEvent.change(phone, { target: { value: "011-0000 1005" } });
    fireEvent.blur(phone);
    await waitFor(() => expect(plate()).toBe("VBN 2201"));
    fireEvent.click(screen.getByRole("radio", { name: "Another car" }));
    expect(plate()).toBe("");
    expect((screen.getByRole("radio", { name: "Small" }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText("Pick the Vehicle's Size Class to see the Services and prices.")).toBeTruthy();
  });

  it("can't be sent with the old Size Class's prices while the new ones load", async () => {
    await fillIn();
    choose("Add to the Walk-in Queue");
    expect(registerButton()).toHaveProperty("disabled", false);
    let release = () => {};
    backend.on(
      "GET /api/admin/walk-ins/options",
      () => new Promise((resolve) => (release = () => resolve({ status: 200, body: options("L") }))),
    );
    choose("Large");
    await waitFor(() => expect(registerButton()).toHaveProperty("disabled", true), { timeout: 5000 });
    await waitFor(
      () =>
        expect(backend.callsTo("GET /api/admin/walk-ins/options").map((c) => c.query.get("sizeClass"))).toContain("L"),
      { timeout: 5000 },
    );
    release();
    await waitFor(() => expect(registerButton()).toHaveProperty("disabled", false), { timeout: 5000 });
  });

  it("groups the Services the way the Club does, with add-ons under what they go with", async () => {
    renderInApp(<WalkInScreen />);
    await pickSize();
    const wash = await screen.findByRole("group", { name: "Wash" });
    expect(within(wash).getByRole("checkbox", { name: /Premium Car Wash/ })).toBeTruthy();
    const addOns = within(wash).getByRole("group", { name: "Add-ons for Premium Car Wash" });
    expect(within(addOns).getByRole("checkbox", { name: /Hydro Sealant/ })).toBeTruthy();
    expect(
      within(screen.getByRole("group", { name: "Glass & lights" })).getByRole("checkbox", { name: /Headlight/ }),
    ).toBeTruthy();
  });

  it("suggests common makes, then that make's models, and still takes anything typed", async () => {
    renderInApp(<WalkInScreen />);
    const make = await screen.findByRole("combobox", { name: "Make" });
    const suggestions = (input: HTMLElement) =>
      [...document.getElementById(input.getAttribute("list")!)!.querySelectorAll("option")].map((o) => o.value);
    expect(suggestions(make)).toContain("Perodua");
    type("Make", "Perodua");
    expect(suggestions(screen.getByRole("combobox", { name: "Model" }))).toEqual([
      "Myvi",
      "Axia",
      "Bezza",
      "Ativa",
      "Alza",
      "Aruz",
    ]);
    type("Make", "Zotye");
    expect((screen.getByRole("combobox", { name: "Make" }) as HTMLInputElement).value).toBe("Zotye");
    expect(suggestions(screen.getByRole("combobox", { name: "Model" }))).toEqual([]);
  });

  it("prices the Services for the Size Class picked, and lists only Bays in use", async () => {
    renderInApp(<WalkInScreen />);
    await pickSize();
    expect(screen.getByText("RM 240.00")).toBeTruthy();
    // what to quote the Customer, beside Register
    tick(/Headlight Restoration/);
    tick(/Premium Car Wash/);
    expect(screen.getByText("Total at list price").parentElement?.textContent).toMatch(/RM\s270\.00 · 2 h/);
    choose("Large");
    await waitFor(() =>
      expect(backend.callsTo("GET /api/admin/walk-ins/options").map((c) => c.query.get("sizeClass"))).toContain("L"),
    );
    choose("Put in a Bay now");
    const bays = screen.getByRole("radiogroup", { name: "Bay" });
    expect(
      within(bays)
        .getAllByRole("radio")
        .map((r) => r.getAttribute("value")),
    ).toEqual([W1.id, G1.id, F1.id]);
  });
});

describe("the Walk-in screen's states", { timeout: 20_000 }, () => {
  it("shows a skeleton while it loads", async () => {
    let release = () => {};
    backend.on(
      "GET /api/admin/walk-ins/options",
      () => new Promise((resolve) => (release = () => resolve({ status: 200, body: options() }))),
    );
    renderInApp(<WalkInScreen />);
    expect(await screen.findByRole("status", { name: "Loading" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/admin/walk-ins/options")).toHaveLength(1));
    release();
    expect(await screen.findByRole("form", { name: "Register a Walk-in" })).toBeTruthy();
  });

  it("shows the problem with its trace id and a retry", async () => {
    backend.on("GET /api/admin/walk-ins/options", problemReply("internal", 500));
    renderInApp(<WalkInScreen />);
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();
    backend.on("GET /api/admin/walk-ins/options", { status: 200, body: options() });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("form", { name: "Register a Walk-in" })).toBeTruthy();
  });

  it("says so when the screen is refused", async () => {
    backend.on("GET /api/admin/walk-ins/options", problemReply("forbidden", 403));
    renderInApp(<WalkInScreen />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
  });

  it("says when the Branch offers nothing a Walk-in can have, and when no Vehicle is waiting", async () => {
    backend.on("GET /api/admin/walk-ins/options", { status: 200, body: { ...options(), services: [] } });
    renderInApp(<WalkInScreen />);
    expect(await screen.findByText("No Services to offer at this Branch")).toBeTruthy();
    const queue = screen.getByRole("region", { name: "Walk-in Queue" });
    expect(queue.textContent).toContain("No Vehicles waiting");
  });

  it("can't register anyone until Booking Terms are published", async () => {
    backend.on("GET /api/admin/walk-ins/options", { status: 200, body: options("M", null) });
    renderInApp(<WalkInScreen />);
    await pickSize();
    expect(screen.queryByRole("checkbox", { name: /Booking Terms/ })).toBeNull();
    expect(screen.getByText("Walk-ins can be registered once Booking Terms are published.")).toBeTruthy();
    type("Mobile number", "011-0000 3001");
    type("Plate", "WKN 4410");
    type("Mileage (km)", "61000");
    tick(/Headlight Restoration/);
    choose("Add to the Walk-in Queue");
    expect(registerButton()).toHaveProperty("disabled", true);
  });

  it("keeps the last update on screen when a refresh fails, and says so", async () => {
    renderInApp(<WalkInScreen />);
    await screen.findByRole("form", { name: "Register a Walk-in" });
    backend.on("GET /api/admin/board", problemReply("internal", 500));
    expect(
      await screen.findByText("Couldn’t refresh. Showing the last update; trying again.", {}, { timeout: 8000 }),
    ).toBeTruthy();
    expect(screen.getByRole("form", { name: "Register a Walk-in" })).toBeTruthy();
  });

  it("says when an earlier Vehicle in the queue gets the Bay first", async () => {
    backend.on("GET /api/admin/board", {
      status: 200,
      body: board([queued(1, "Honda", "HR-V", "VHR 5061", "12:10"), queued(2, "Perodua", "Bezza", "BMB 3307", null)]),
    });
    backend.on("POST /api/admin/walk-ins/{id}/assign", problemReply("queue-order", 409));
    renderInApp(<WalkInScreen />);
    const queue = await screen.findByRole("region", { name: "Walk-in Queue" });
    fireEvent.click(within(queue).getByRole("button", { name: /Put Perodua Bezza/ }));
    const pick = await screen.findByRole("dialog", { name: /Put Perodua Bezza/ });
    fireEvent.click(within(pick).getByRole("button", { name: /^G1, General Bay/ }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "A Vehicle earlier in the Walk-in Queue suits that Bay, so it goes first.",
    );
  });

  it("is in BM and Chinese too", async () => {
    for (const [locale, title] of [
      ["ms", "Pelanggan tanpa tempahan"],
      ["zh-CN", "临时到店"],
    ] as const) {
      const { unmount } = renderInApp(<WalkInScreen />, locale);
      expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy();
      expect(await screen.findByRole("form")).toBeTruthy();
      unmount();
    }
  });
});
