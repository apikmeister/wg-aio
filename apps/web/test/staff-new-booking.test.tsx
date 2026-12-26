// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { StaffNewBooking } from "@/components/bookings/staff-booking";
import { handOverPhone, handedPhone } from "@/lib/hand-over";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { CUSTOMER } from "./support/bookings";
import {
  BOOKING,
  CHERAS,
  CIVIC,
  CLOCK,
  KOTA_DAMANSARA,
  SERVICE,
  X5,
  availabilityBody,
  bookingBody,
  myt,
  optionsBody,
} from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const PHONE = "+601100001001";
const found = {
  customer: { id: CUSTOMER, name: "Siti Test", phone: PHONE },
  vehicles: [
    { id: CIVIC, plate: "WXY 8812", make: "Honda", model: "Civic FE", sizeClass: "M" },
    { id: X5, plate: "VFR 365", make: "BMW", model: "X5", sizeClass: "L" },
  ],
};
const booked = (over: Record<string, unknown> = {}) =>
  bookingBody({ source: "staff", customerId: CUSTOMER, termsVersion: null, ...over });

beforeEach(() => {
  backend.reset();
  backend.on("GET /api/public/clock", { status: 200, body: CLOCK });
  backend.on("GET /api/admin/branches", {
    status: 200,
    body: { branches: [{ id: CHERAS, code: "chr", name: { en: "Cheras", "zh-CN": "蕉赖" }, doesFilm: true }] },
  });
  backend.on("POST /api/admin/booking/customer-lookup", { status: 200, body: found });
  backend.on("GET /api/admin/booking/options", { status: 200, body: optionsBody({ terms: null }) });
  backend.on("GET /api/admin/booking/availability", { status: 200, body: availabilityBody({ depositSen: 0 }) });
});

const book = () => screen.getByRole("button", { name: "Make the Booking" });
const posted = () => backend.callsTo("POST /api/admin/bookings");
const lookups = () => backend.callsTo("POST /api/admin/booking/customer-lookup");
const type = (name: string, value: string) =>
  fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });

async function findPhone(typed: string) {
  renderInApp(<StaffNewBooking />);
  fireEvent.change(await screen.findByRole("textbox", { name: "Customer's mobile number" }), {
    target: { value: typed },
  });
  fireEvent.click(screen.getByRole("button", { name: "Find" }));
}

// Front Desk finds Siti by phone and picks a Fine Polish for her Civic at 10:00
async function fillIn() {
  await findPhone("011-0000 1001");
  fireEvent.click(await screen.findByRole("radio", { name: /Honda Civic FE/ }));
  fireEvent.click(await screen.findByRole("checkbox", { name: "Fine Polish" }));
  fireEvent.click(await screen.findByRole("radio", { name: "10:00" }));
}

describe("staff-made Booking", { timeout: 20_000 }, () => {
  it("finds the Customer by phone and books one of the server's starts at its price", async () => {
    backend.on("POST /api/admin/bookings", {
      status: 201,
      body: booked({ status: "confirmed", holdExpiresAt: null, checkoutId: null, depositSen: 0 }),
    });
    await fillIn();

    // in the body, so the phone stays out of URLs and logs
    expect(lookups()[0]!.body).toEqual({ branchId: CHERAS, phone: PHONE });
    expect(lookups()[0]!.query.toString()).toBe("");
    expect(screen.getByText(/Siti Test/)).toBeTruthy();
    const options = backend.callsTo("GET /api/admin/booking/options")[0]!;
    expect(options.query.get("vehicleId")).toBe(CIVIC);
    const times = backend.callsTo("GET /api/admin/booking/availability").at(-1)!;
    expect(times.query.getAll("serviceIds")).toEqual([SERVICE.finePolish]);
    expect(times.query.get("date")).toBe("2026-12-12");
    expect(screen.getByText("RM 997.50")).toBeTruthy();
    expect(screen.getByText("The Customer accepts the Booking Terms at check-in.")).toBeTruthy();
    expect(screen.queryByRole("radiogroup", { name: "Deposit" })).toBeNull();

    fireEvent.click(book());
    const done = await screen.findByRole("status", { name: "Booked" });
    expect(within(done).getByText("Booking BK7Q2M is on Bay G2.")).toBeTruthy();
    expect(within(done).getByText("No Deposit due.")).toBeTruthy();
    expect(within(done).getByRole("link", { name: "Open the Booking" }).getAttribute("href")).toBe(
      `/bookings/${BOOKING}`,
    );
    expect(posted()[0]!.body).toEqual({
      branchId: CHERAS,
      vehicleId: CIVIC,
      serviceIds: [SERVICE.finePolish],
      start: myt("2026-12-12", "10:00"),
    });
  });

  it("sends the Customer a payment link for a Deposit due", async () => {
    backend.on("GET /api/admin/booking/availability", { status: 200, body: availabilityBody() });
    backend.on("POST /api/admin/bookings", { status: 201, body: booked() });
    await fillIn();

    const deposit = screen.getByRole("radiogroup", { name: "Deposit" });
    expect(within(deposit).getByRole("radio", { name: "Send the Customer a payment link" })).toHaveProperty(
      "checked",
      true,
    );
    expect(screen.getByText("A payment link holds the time for 15 minutes while the Customer pays.")).toBeTruthy();
    fireEvent.click(book());

    const done = await screen.findByRole("status", { name: "Booked" });
    expect(
      within(done).getByText(
        "Deposit due: a payment link for RM 100.00 was sent to the Customer. The time is held until 08:45.",
      ),
    ).toBeTruthy();
    expect(posted()[0]!.body).toMatchObject({ deposit: { via: "link" } });
  });

  it("takes the Deposit at the counter by the method chosen", async () => {
    backend.on("GET /api/admin/booking/availability", { status: 200, body: availabilityBody() });
    backend.on("POST /api/admin/bookings", {
      status: 201,
      body: booked({ status: "confirmed", holdExpiresAt: null, checkoutId: null }),
    });
    await fillIn();
    fireEvent.click(screen.getByRole("radio", { name: "Take it at the counter now" }));
    expect(book().hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Still needed: the payment method.")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Debit card" }));
    fireEvent.click(book());

    const done = await screen.findByRole("status", { name: "Booked" });
    expect(within(done).getByText("Deposit of RM 100.00 taken at the counter.")).toBeTruthy();
    expect(posted()[0]!.body).toMatchObject({ deposit: { via: "counter", method: "debit_card" } });
  });

  it("says when the time was just taken and books one of the server's next times", async () => {
    let tries = 0;
    backend.on("POST /api/admin/bookings", () =>
      ++tries === 1
        ? problemReply("just-taken", 409, { nextStarts: [myt("2026-12-12", "11:00")] })
        : { status: 201, body: booked({ status: "confirmed", checkoutId: null, depositSen: 0 }) },
    );
    await fillIn();
    fireEvent.click(book());

    const taken = await screen.findByRole("alert");
    expect(within(taken).getByText("Someone just took that time.")).toBeTruthy();
    fireEvent.click(within(taken).getByRole("button", { name: "Sat, 12 Dec 2026, 11:00" }));
    await waitFor(() => expect(screen.getByRole("radio", { name: "11:00" }).getAttribute("aria-checked")).toBe("true"));
    fireEvent.click(book());

    expect(await screen.findByRole("status", { name: "Booked" })).toBeTruthy();
    expect(posted()[1]!.body).toMatchObject({ start: myt("2026-12-12", "11:00") });
  });

  it("books for a Customer the phone didn't find, adding them and their Vehicle in the same step", async () => {
    backend.on("POST /api/admin/booking/customer-lookup", problemReply("not-found", 404));
    backend.on("POST /api/admin/bookings", {
      status: 201,
      body: booked({ status: "confirmed", holdExpiresAt: null, checkoutId: null, depositSen: 0 }),
    });
    await findPhone("011-0000 9999");
    expect(
      await screen.findByText("No Customer has this number yet. Add their details to book for them."),
    ).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /Civic/ })).toBeNull();

    type("Name", "Nur Test");
    fireEvent.click(screen.getByRole("radio", { name: "Bahasa Melayu" }));
    type("Plate", "VAB 1234");
    type("Make", "Perodua");
    type("Model", "Myvi");
    fireEvent.click(screen.getByRole("radio", { name: "Medium" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Fine Polish" }));
    fireEvent.click(await screen.findByRole("radio", { name: "10:00" }));

    const options = backend.callsTo("GET /api/admin/booking/options")[0]!;
    expect(options.query.get("sizeClass")).toBe("M");
    expect(options.query.get("vehicleId")).toBeNull();
    expect(backend.callsTo("GET /api/admin/booking/availability").at(-1)!.query.get("sizeClass")).toBe("M");
    fireEvent.click(book());

    expect(await screen.findByRole("status", { name: "Booked" })).toBeTruthy();
    expect(posted()[0]!.body).toEqual({
      branchId: CHERAS,
      newCustomer: {
        phone: "+601100009999",
        name: "Nur Test",
        messageLanguage: "ms",
        vehicle: { plate: "VAB 1234", make: "Perodua", model: "Myvi", sizeClass: "M" },
      },
      serviceIds: [SERVICE.finePolish],
      start: myt("2026-12-12", "10:00"),
    });
  });

  it("waits for every detail of a new Customer, and says when their plate is in another Garage", async () => {
    backend.on("POST /api/admin/booking/customer-lookup", problemReply("not-found", 404));
    backend.on("POST /api/admin/bookings", problemReply("plate-taken", 409));
    await findPhone("011-0000 9999");
    await screen.findByText("No Customer has this number yet. Add their details to book for them.");
    expect(
      screen.getByText("Still needed: the name, the plate, the make, the model, the Size Class, a Service and a time."),
    ).toBeTruthy();
    type("Name", "Nur Test");
    fireEvent.click(await screen.findByRole("radio", { name: "Medium" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Fine Polish" }));
    fireEvent.click(await screen.findByRole("radio", { name: "10:00" }));
    expect(book().hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Still needed: the plate, the make and the model.")).toBeTruthy();

    type("Plate", "WXY 8812");
    type("Make", "Honda");
    type("Model", "Civic FE");
    fireEvent.click(book());
    expect(
      await screen.findByText(
        "This plate is in another Customer's Garage. Book on that account, or sort out the transfer at check-in.",
      ),
    ).toBeTruthy();
  });

  it.each(["abc", "0123", "03-1234 5678"])("asks for a mobile number when it gets %j", async (typed) => {
    await findPhone(typed);
    expect(await screen.findByText("Enter a Malaysian mobile number, like 011-0000 1001")).toBeTruthy();
    expect(lookups()).toHaveLength(0);
  });

  it("groups the Services, with Add-ons under what they go with", async () => {
    await findPhone("011-0000 1001");
    fireEvent.click(await screen.findByRole("radio", { name: /Honda Civic FE/ }));
    expect(await screen.findByRole("group", { name: /^Add-ons for .*Wash/ })).toBeTruthy();
  });

  it("shows the server's refusals in its own words", async () => {
    backend.on("GET /api/admin/booking/options", problemReply("not-found", 404));
    await findPhone("011-0000 1001");
    fireEvent.click(await screen.findByRole("radio", { name: /Honda Civic FE/ }));
    expect(await screen.findByText("We couldn't find that Customer, Vehicle or Branch.")).toBeTruthy();

    backend.on("GET /api/admin/booking/options", { status: 200, body: optionsBody({ terms: null }) });
    backend.on("POST /api/admin/bookings", problemReply("forbidden", 403));
    fireEvent.click(screen.getByRole("radio", { name: /BMW X5/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Fine Polish" }));
    fireEvent.click(await screen.findByRole("radio", { name: "10:00" }));
    fireEvent.click(book());
    expect(await screen.findByText("You can't do that here.")).toBeTruthy();
  });

  it("just names the Branch when there's only one to book at", async () => {
    renderInApp(<StaffNewBooking />);
    expect(await screen.findByText("Cheras")).toBeTruthy();
    expect(screen.queryByRole("radiogroup", { name: "Branch" })).toBeNull();
  });

  it("starts from the Walk-in's Branch and the phone it handed over, looking the Customer up straight away", async () => {
    backend.on("GET /api/admin/branches", {
      status: 200,
      body: {
        branches: [
          { id: KOTA_DAMANSARA, code: "kd", name: { en: "Kota Damansara" }, doesFilm: true },
          { id: CHERAS, code: "chr", name: { en: "Cheras" }, doesFilm: true },
        ],
      },
    });
    handOverPhone(PHONE);
    renderInApp(<StaffNewBooking branch={CHERAS} />);
    expect(await screen.findByRole("radio", { name: /Honda Civic FE/ })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Cheras" })).toHaveProperty("checked", true);
    expect(lookups()).toHaveLength(1);
    expect(lookups()[0]!.body).toEqual({ branchId: CHERAS, phone: PHONE });
    expect((screen.getByRole("textbox", { name: "Customer's mobile number" }) as HTMLInputElement).value).toBe(PHONE);
    // used once: coming back to the screen later starts empty
    expect(handedPhone()).toBeUndefined();
  });

  it("goes straight to a new Customer's details when the handed-over phone isn't known", async () => {
    backend.on("POST /api/admin/booking/customer-lookup", problemReply("not-found", 404));
    handOverPhone("+601100003001");
    renderInApp(<StaffNewBooking branch={CHERAS} />);
    expect(
      await screen.findByText("No Customer has this number yet. Add their details to book for them."),
    ).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Name" })).toBeTruthy();
    expect(lookups()[0]!.body).toEqual({ branchId: CHERAS, phone: "+601100003001" });
  });

  it("shows a skeleton while loading, then the server's problem with a retry", async () => {
    backend.on("GET /api/admin/branches", problemReply("internal", 500));
    renderInApp(<StaffNewBooking />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("is refused to a role without it", async () => {
    backend.on("GET /api/admin/branches", problemReply("forbidden", 403));
    renderInApp(<StaffNewBooking />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
  });

  it("reads in Chinese", async () => {
    renderInApp(<StaffNewBooking />, "zh-CN");
    expect(await screen.findByRole("heading", { name: "新预约", level: 1 })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "查找" })).toBeTruthy();
  });
});
