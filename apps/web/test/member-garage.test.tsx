// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AddVehicle } from "@/components/club/add-vehicle";
import { GarageScreen } from "@/components/club/garage";
import { MemberHome } from "@/components/club/home";
import { ClubBackLink } from "@/components/club/nav";
import { VehicleDetailScreen } from "@/components/club/vehicle-detail";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { HELD, HELD_VEHICLE, JOB, VEHICLES, X5, homeBody, overdueCare, vehicleDetailBody } from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
const at = { path: "/garage" };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => at.path,
  useSearchParams: () => new URLSearchParams(),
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

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  at.path = "/garage";
});

const detail = (body: unknown) => backend.on("GET /api/club/vehicles/{id}", { status: 200, body });

describe("a Vehicle's page", () => {
  it("shows the Vehicle with its Warranty, Care Reminder due date and Job history, newest first", async () => {
    detail(vehicleDetailBody());
    renderInApp(<VehicleDetailScreen id={X5} />);

    expect(await screen.findByRole("heading", { level: 1, name: "BMW X5" })).toBeTruthy();
    expect(backend.callsTo("GET /api/club/vehicles/{id}")[0]?.path).toBe(`/api/club/vehicles/${X5}`);
    expect(screen.getByText("VFR 365")).toBeTruthy();
    expect(screen.getByText("Large size")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Book a visit" }).getAttribute("href")).toBe(`/book?vehicle=${X5}`);

    const warranty = screen.getByRole("region", { name: "Warranty" });
    expect(within(warranty).getByText("SunTek PPF")).toBeTruthy();
    expect(within(warranty).getByText(/Full body/)).toBeTruthy();
    expect(within(warranty).getByText(/until 10 Jan 2030/)).toBeTruthy();

    const care = screen.getByRole("region", { name: "Care Reminder" });
    expect(within(care).getByText("Next care visit due 12 Jan 2027")).toBeTruthy();

    const history = screen.getByRole("region", { name: "Job history" });
    const jobs = within(history).getAllByRole("listitem");
    expect(jobs).toHaveLength(2);
    expect(within(jobs[0]!).getByText("Premium Car Wash")).toBeTruthy();
    expect(within(jobs[0]!).getByText("In progress")).toBeTruthy();
    expect(within(jobs[0]!).getByText(/Sat, 12 Dec 2026 · Cheras/)).toBeTruthy();
    expect(within(jobs[1]!).getByText("Full PPF, Ceramic Coating")).toBeTruthy();
    expect(within(jobs[1]!).getByText("Collected")).toBeTruthy();
    expect(within(jobs[1]!).getByText("JX5A1B")).toBeTruthy();
  });

  it("opens each Job in the history, the whole row being the link", async () => {
    detail(vehicleDetailBody());
    renderInApp(<VehicleDetailScreen id={X5} />);
    const history = await screen.findByRole("region", { name: "Job history" });
    const [now, past] = within(history).getAllByRole("listitem");
    const open = within(past!).getByRole("link", { name: "Full PPF, Ceramic Coating" });
    expect(open.getAttribute("href")).toBe(`/jobs/${JOB.collected}`);
    expect(open.className).toMatch(/after:inset-0/);
    expect(past!.className).toMatch(/\brelative\b/);
    expect(within(now!).getByRole("link", { name: "Premium Car Wash" }).getAttribute("href")).toBe(
      `/jobs/${JOB.inProgress}`,
    );
  });

  it("says when Care Reminders are paused", async () => {
    detail(vehicleDetailBody({ careReminder: { dueOn: "2027-01-12", paused: true, overdue: false } }));
    renderInApp(<VehicleDetailScreen id={X5} />);
    const care = await screen.findByRole("region", { name: "Care Reminder" });
    expect(within(care).getByText(/paused/)).toBeTruthy();
  });

  it("warns when the server says care is overdue, with the date it was due and a way to book", async () => {
    detail(vehicleDetailBody({ careReminder: overdueCare("2026-09-02") }));
    renderInApp(<VehicleDetailScreen id={X5} />);
    const care = await screen.findByRole("region", { name: "Care Reminder" });
    expect(within(care).getByText("Overdue since 2 Sept 2026")).toBeTruthy();
    expect(within(care).queryByText(/Next care visit due/)).toBeNull();
    expect(within(care).getByRole("link", { name: "Book a care visit" }).getAttribute("href")).toBe(
      `/book?vehicle=${X5}`,
    );
  });

  it("shows the latest Jobs first and fetches older ones only when asked", async () => {
    const body = vehicleDetailBody({ jobsNextCursor: "page-2" });
    const older = vehicleDetailBody().jobs.map((j) => ({ ...j, id: `${j.id.slice(0, -1)}9`, code: `OLD-${j.code}` }));
    detail(body);
    backend.on("GET /api/club/vehicles/{id}/jobs", { status: 200, body: { jobs: older, nextCursor: null } });
    renderInApp(<VehicleDetailScreen id={X5} />);
    const history = await screen.findByRole("region", { name: "Job history" });
    expect(within(history).getAllByRole("listitem")).toHaveLength(2);
    expect(within(history).getByText("Showing the latest 2")).toBeTruthy();
    expect(backend.callsTo("GET /api/club/vehicles/{id}/jobs")).toHaveLength(0);

    fireEvent.click(within(history).getByRole("button", { name: "Show older Jobs" }));
    expect(await within(history).findByText("OLD-JX5A1B")).toBeTruthy();
    const [call] = backend.callsTo("GET /api/club/vehicles/{id}/jobs");
    expect(call?.path).toBe(`/api/club/vehicles/${X5}/jobs`);
    expect(call?.query.get("cursor")).toBe("page-2");
    expect(within(history).getAllByRole("listitem")).toHaveLength(4);
    expect(within(history).queryByRole("button", { name: "Show older Jobs" })).toBeNull();
    expect(within(history).queryByText(/Showing the latest/)).toBeNull();
  });

  it("keeps a past due date plain while the server doesn't call it overdue", async () => {
    detail(vehicleDetailBody({ careReminder: { dueOn: "2020-01-01", paused: false, overdue: false } }));
    renderInApp(<VehicleDetailScreen id={X5} />);
    const care = await screen.findByRole("region", { name: "Care Reminder" });
    expect(within(care).getByText("Next care visit due 1 Jan 2020")).toBeTruthy();
    expect(within(care).queryByText(/Overdue/)).toBeNull();
    expect(within(care).queryByRole("link")).toBeNull();
  });

  it("says when there are no Jobs yet, and leaves out a Warranty and Care Reminder it doesn't have", async () => {
    detail(vehicleDetailBody({ jobs: [], warranties: [], careReminder: null }));
    renderInApp(<VehicleDetailScreen id={X5} />);
    const history = await screen.findByRole("region", { name: "Job history" });
    expect(within(history).getByText("No Jobs yet")).toBeTruthy();
    expect(within(history).queryByRole("listitem")).toBeNull();
    expect(screen.queryByRole("region", { name: "Warranty" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Care Reminder" })).toBeNull();
  });

  it("shows a held plate as held, with how to confirm it and no way to book", async () => {
    detail(HELD);
    renderInApp(<VehicleDetailScreen id={HELD_VEHICLE} />);
    expect(await screen.findByRole("heading", { level: 1, name: "BKT 4410" })).toBeTruthy();
    expect(screen.getByText("Held: confirm it at a Branch")).toBeTruthy();
    expect(screen.getByText(/registration card/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Book a visit" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Job history" })).toBeNull();
  });

  it("shows a skeleton while loading", async () => {
    let release = () => {};
    backend.on(
      "GET /api/club/vehicles/{id}",
      () => new Promise((resolve) => (release = () => resolve({ status: 200, body: vehicleDetailBody() }))),
    );
    renderInApp(<VehicleDetailScreen id={X5} />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/club/vehicles/{id}")).toHaveLength(1));
    release();
    expect(await screen.findByRole("heading", { level: 1, name: "BMW X5" })).toBeTruthy();
  });

  it("says when the Vehicle isn't in the Garage", async () => {
    backend.on("GET /api/club/vehicles/{id}", problemReply("not-found", 404));
    renderInApp(<VehicleDetailScreen id={X5} />);
    expect(await screen.findByText("This Vehicle isn't in your Garage.")).toBeTruthy();
  });

  it("leads back to the Garage, from a Vehicle and from adding one", () => {
    for (const path of [`/garage/${X5}`, "/garage/new"]) {
      at.path = path;
      const { unmount } = renderInApp(<ClubBackLink />);
      expect(screen.getByRole("link", { name: /Back to Garage/ }).getAttribute("href")).toBe("/garage");
      unmount();
    }
    at.path = "/garage";
    renderInApp(<ClubBackLink />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows a failure in the Member's language with a retry", async () => {
    backend.on("GET /api/club/vehicles/{id}", problemReply("internal", 500));
    renderInApp(<VehicleDetailScreen id={X5} />, "ms");
    expect(await screen.findByRole("alert")).toBeTruthy();
    detail(vehicleDetailBody());
    fireEvent.click(screen.getByRole("button", { name: "Cuba lagi" }));
    expect(await screen.findByRole("region", { name: "Sejarah Job" })).toBeTruthy();
  });
});

describe("getting to adding a Vehicle", () => {
  it("is linked from the Garage page, and each Vehicle opens its own page", async () => {
    backend.on("GET /api/club/vehicles", { status: 200, body: { vehicles: VEHICLES } });
    renderInApp(<GarageScreen />);
    expect(screen.getByRole("link", { name: "Add a Vehicle" }).getAttribute("href")).toBe("/garage/new");
    const list = await screen.findByRole("list");
    expect(within(list).getByRole("link", { name: "BMW X5" }).getAttribute("href")).toBe(`/garage/${X5}`);
    expect(within(list).getByRole("link", { name: "BKT 4410" }).getAttribute("href")).toBe(`/garage/${HELD_VEHICLE}`);
  });

  it("marks a car the server says is overdue for care, and only that one", async () => {
    const [civic, x5, held] = VEHICLES;
    backend.on("GET /api/club/vehicles", {
      status: 200,
      body: { vehicles: [{ ...civic, careReminder: { ...overdueCare(), dueOn: "2099-01-01" } }, x5, held] },
    });
    renderInApp(<GarageScreen />);
    const cards = within(await screen.findByRole("list")).getAllByRole("listitem");
    expect(within(cards[0]!).getByText("Overdue")).toBeTruthy();
    expect(within(cards[1]!).queryByText("Overdue")).toBeNull();
    expect(within(cards[2]!).queryByText("Overdue")).toBeNull();
  });

  it("opens a Vehicle from anywhere on its card, with the Book button still on top", async () => {
    backend.on("GET /api/club/vehicles", { status: 200, body: { vehicles: VEHICLES } });
    renderInApp(<GarageScreen />);
    const [x5, held] = within(await screen.findByRole("list"))
      .getAllByRole("listitem")
      .slice(1);

    expect(x5!.className).toMatch(/\brelative\b/);
    expect(within(x5!).getByRole("link", { name: "BMW X5" }).className).toMatch(/after:inset-0/);
    const book = within(x5!).getByRole("link", { name: "Book BMW X5" });
    expect(book.getAttribute("href")).toBe(`/book?vehicle=${X5}`);
    expect(book.className).toMatch(/\brelative\b/);

    expect(held!.className).toMatch(/\brelative\b/);
    expect(within(held!).getByRole("link", { name: "BKT 4410" }).className).toMatch(/after:inset-0/);
  });

  it("is offered on the home page when the Garage is empty", async () => {
    backend.on("GET /api/club/home", { status: 200, body: homeBody({ vehicles: [] }) });
    renderInApp(<MemberHome />);
    const garage = await screen.findByRole("region", { name: "Garage" });
    expect(within(garage).getByText("No car in your Garage yet")).toBeTruthy();
    expect(within(garage).getByRole("link", { name: "Add a Vehicle" }).getAttribute("href")).toBe("/garage/new");
  });

  it("is offered on an empty Garage page", async () => {
    backend.on("GET /api/club/vehicles", { status: 200, body: { vehicles: [] } });
    renderInApp(<GarageScreen />);
    expect(await screen.findByText("No car in your Garage yet")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Add a Vehicle" }).map((l) => l.getAttribute("href"))).toEqual([
      "/garage/new",
      "/garage/new",
    ]);
  });
});

const NEW_ID = "0193b6c0-0000-7000-8000-000000000999";

function fillIn({ plate = "wxy 4401", make = "Honda", model = "City", colour = "", size = "Small" } = {}) {
  fireEvent.change(screen.getByRole("textbox", { name: "Plate" }), { target: { value: plate } });
  fireEvent.change(screen.getByRole("textbox", { name: "Make" }), { target: { value: make } });
  fireEvent.change(screen.getByRole("textbox", { name: "Model" }), { target: { value: model } });
  fireEvent.change(screen.getByRole("textbox", { name: /Colour/ }), { target: { value: colour } });
  if (size) fireEvent.click(screen.getByRole("radio", { name: size }));
}

const save = () => fireEvent.click(screen.getByRole("button", { name: "Add to Garage" }));

describe("adding a Vehicle", () => {
  it("offers every Size Class with example models", () => {
    renderInApp(<AddVehicle />);
    const sizes = screen.getByRole("radiogroup", { name: "Size Class" });
    expect(
      within(sizes)
        .getAllByRole("radio")
        .map((r) => r.getAttribute("value")),
    ).toEqual(["S", "M", "L", "XL"]);
    expect(within(sizes).getByRole("radio", { name: "XL" })).toBeTruthy();
    expect(within(sizes).getByText(/Vellfire/)).toBeTruthy();
  });

  it("sends what was typed and opens the new Vehicle's page", async () => {
    backend.on("POST /api/club/vehicles", {
      status: 201,
      body: { ...VEHICLES[0], id: NEW_ID, plate: "WXY 4401", model: "City", sizeClass: "S" },
    });
    renderInApp(<AddVehicle />);
    fillIn({ colour: "Grey" });
    save();
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/garage/${NEW_ID}`));
    const [call] = backend.callsTo("POST /api/club/vehicles");
    expect(call?.body).toEqual({ plate: "wxy 4401", make: "Honda", model: "City", colour: "Grey", sizeClass: "S" });
    expect(call?.headers["x-requested-with"]).toBe("wg-web");
  });

  it("leaves out a blank colour", async () => {
    backend.on("POST /api/club/vehicles", { status: 201, body: { ...VEHICLES[0], id: NEW_ID } });
    renderInApp(<AddVehicle />);
    fillIn({ size: "Medium" });
    save();
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(backend.callsTo("POST /api/club/vehicles")[0]?.body).toEqual({
      plate: "wxy 4401",
      make: "Honda",
      model: "City",
      sizeClass: "M",
    });
  });

  it("shows a plate held from someone else's Garage as held, and how to confirm it", async () => {
    backend.on("POST /api/club/vehicles", { status: 201, body: HELD });
    renderInApp(<AddVehicle />);
    fillIn({ plate: "bkt4410" });
    save();
    expect(await screen.findByText("Held: confirm it at a Branch")).toBeTruthy();
    expect(screen.getByText(/registration card/)).toBeTruthy();
    expect(screen.getByText("BKT 4410")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to Garage" }).getAttribute("href")).toBe("/garage");
    expect(router.push).not.toHaveBeenCalled();
  });

  it("can't be sent until a Size Class is picked, and says so beside the button", () => {
    renderInApp(<AddVehicle />);
    fillIn({ size: "" });
    const bar = screen.getByRole("group", { name: "Add your Vehicle" });
    const button = within(bar).getByRole("button", { name: "Add to Garage" });
    expect(button.hasAttribute("disabled") || button.getAttribute("aria-disabled") === "true").toBe(true);
    expect(within(bar).getByText("Next: pick a Size Class")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Large" }));
    expect(button.hasAttribute("disabled") || button.getAttribute("aria-disabled") === "true").toBe(false);
    expect(within(bar).queryByText(/^Next:/)).toBeNull();
  });

  it("shows the server's validation errors on the fields it names", async () => {
    backend.on(
      "POST /api/club/vehicles",
      problemReply("validation", 400, {
        errors: [
          { path: "plate", message: "Invalid string" },
          { path: "model", message: "Too big" },
          { path: "somethingElse", message: "Unknown" },
        ],
      }),
    );
    renderInApp(<AddVehicle />);
    fillIn({ plate: "--" });
    save();
    expect(await screen.findByText("Enter the plate as it's on the car, such as ABC 1234.")).toBeTruthy();
    expect(screen.getByText("Enter the model, up to 60 characters.")).toBeTruthy();
    expect(screen.queryByText(/Enter the make/)).toBeNull();
    expect(router.push).not.toHaveBeenCalled();
  });

  it("says when the plate is already in the Garage", async () => {
    backend.on("POST /api/club/vehicles", problemReply("already-in-garage", 409));
    renderInApp(<AddVehicle />);
    fillIn();
    save();
    expect(await screen.findByText("That plate is already in your Garage.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();
  });

  it("says plainly when a Vehicle can't be added", async () => {
    backend.on("POST /api/club/vehicles", problemReply("vehicle-not-addable", 422));
    renderInApp(<AddVehicle />);
    fillIn();
    save();
    expect(await screen.findByText("That Vehicle can't be added.")).toBeTruthy();
  });

  it("shows a failure in the Member's language", async () => {
    backend.on("POST /api/club/vehicles", problemReply("internal", 500));
    renderInApp(<AddVehicle />, "zh-CN");
    fireEvent.change(screen.getByRole("textbox", { name: "车牌" }), { target: { value: "wxy 4401" } });
    fireEvent.click(screen.getByRole("radio", { name: "中型" }));
    fireEvent.click(screen.getByRole("button", { name: "加入车库" }));
    expect(await screen.findByText(/trace-0000/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy();
  });
});
