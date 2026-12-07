// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WalkInScreen } from "@/components/walk-ins/walk-in-screen";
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
  customer: { name: "Lim Wei", phone: "+60 11-•••• 1005" },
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

const service = (code: string, en: string, priceSen: number, durationMin: number, isAddOn = false) => ({
  id: uuid(),
  code,
  name: { en, ms: `${en} (BM)` },
  bayType: code === "premium_car_wash" || code === "hydro_sealant" ? "wash" : "general",
  isAddOn,
  priceSen,
  durationMin,
});
const HEADLIGHTS = service("headlight_restoration", "Headlight Restoration & Coating", 24000, 90);
const WASH = service("premium_car_wash", "Premium Car Wash", 3000, 30);
const HYDRO = service("hydro_sealant", "Hydro Sealant", 4000, 30, true);

const options = (sizeClass = "M", termsVersion: number | null = 2) => ({
  branchId: BRANCH,
  sizeClass,
  services: [WASH, HYDRO, HEADLIGHTS],
  addOnRules: { requires: [{ serviceId: HYDRO.id, anyOf: [WASH.id] }], atMostOne: [] },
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

const type = (name: string | RegExp, value: string) =>
  fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });
const tick = (name: string | RegExp) => fireEvent.click(screen.getByRole("checkbox", { name }));
const choose = (name: string | RegExp) => fireEvent.click(screen.getByRole("radio", { name }));
const registerButton = () => screen.getByRole("button", { name: "Register Walk-in" });
const registered = () => backend.callsTo("POST /api/admin/walk-ins");

// a new Customer's Honda HR-V for headlights, as Front Desk would type it
async function fillIn() {
  renderInApp(<WalkInScreen />);
  await screen.findByRole("checkbox", { name: /Headlight Restoration/ });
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

  it("offers a Booking when no Bay is free for the whole work before closing", async () => {
    backend.on("POST /api/admin/walk-ins", problemReply("no-bay-before-closing", 422));
    await fillIn();
    choose("Add to the Walk-in Queue");
    fireEvent.click(registerButton());

    const state = await screen.findByRole("alert");
    expect(state.textContent).toContain("No Bay before closing");
    expect(state.textContent).toContain("No Bay is free for the whole work before closing. Offer a Booking instead.");
    expect(within(state).getByRole("link", { name: "Make a Booking instead" }).getAttribute("href")).toBe(
      "/bookings/new",
    );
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

  it("waits for everything it needs before it can be sent", async () => {
    renderInApp(<WalkInScreen />);
    await screen.findByRole("checkbox", { name: /Headlight Restoration/ });
    expect(registerButton()).toHaveProperty("disabled", true);
    type("Mobile number", "011-0000 3001");
    type("Plate", "WKN 4410");
    type("Mileage (km)", "61000");
    tick(/Headlight Restoration/);
    choose("Add to the Walk-in Queue");
    expect(registerButton()).toHaveProperty("disabled", true);
    tick(/Booking Terms/);
    expect(registerButton()).toHaveProperty("disabled", false);
    type("Mileage (km)", "61,000 km");
    expect(registerButton()).toHaveProperty("disabled", true);
  });

  it("prices the Services for the Size Class picked, and lists only Bays in use", async () => {
    renderInApp(<WalkInScreen />);
    await screen.findByRole("checkbox", { name: /Headlight Restoration/ });
    expect(screen.getByText("RM 240.00")).toBeTruthy();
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
    expect(await screen.findByRole("checkbox", { name: /Headlight Restoration/ })).toBeTruthy();
  });

  it("shows the problem with its trace id and a retry", async () => {
    backend.on("GET /api/admin/walk-ins/options", problemReply("internal", 500));
    renderInApp(<WalkInScreen />);
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();
    backend.on("GET /api/admin/walk-ins/options", { status: 200, body: options() });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("checkbox", { name: /Headlight Restoration/ })).toBeTruthy();
  });

  it("says so when the screen is refused", async () => {
    backend.on("GET /api/admin/walk-ins/options", problemReply("forbidden", 403));
    renderInApp(<WalkInScreen />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
  });

  it("says when the Branch offers nothing a Walk-in can have, and when no car is waiting", async () => {
    backend.on("GET /api/admin/walk-ins/options", { status: 200, body: { ...options(), services: [] } });
    renderInApp(<WalkInScreen />);
    expect(await screen.findByText("No Services to offer at this Branch")).toBeTruthy();
    const queue = screen.getByRole("region", { name: "Walk-in Queue" });
    expect(queue.textContent).toContain("No cars waiting");
  });

  it("asks for no Booking Terms tick before any are published", async () => {
    backend.on("GET /api/admin/walk-ins/options", { status: 200, body: options("M", null) });
    backend.on("POST /api/admin/walk-ins", { status: 201, body: walkIn() });
    renderInApp(<WalkInScreen />);
    await screen.findByRole("checkbox", { name: /Headlight Restoration/ });
    expect(screen.queryByRole("checkbox", { name: /Booking Terms/ })).toBeNull();
  });

  it("is in BM and Chinese too", async () => {
    for (const [locale, title] of [
      ["ms", "Pelanggan tanpa tempahan"],
      ["zh-CN", "临时到店"],
    ] as const) {
      const { unmount } = renderInApp(<WalkInScreen />, locale);
      expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy();
      await screen.findByRole("checkbox", { name: /Headlight Restoration/ });
      unmount();
    }
  });
});
