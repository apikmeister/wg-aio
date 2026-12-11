// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NewBooking } from "@/components/club/booking/new-booking";
import { sendBrowserCallsTo } from "./support/browser-setup";
import {
  BOOKING,
  BRANCHES,
  CHECKOUT,
  CHERAS,
  CIVIC,
  CLOCK,
  SERVICE,
  VEHICLES,
  availabilityBody,
  bookingBody,
  myt,
  optionsBody,
  redeemedBody,
} from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/book" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const options = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/club/booking/options", { status: 200, body: optionsBody(over) });
const availability = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/club/booking/availability", { status: 200, body: availabilityBody(over) });

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  backend.on("GET /api/club/vehicles", { status: 200, body: { vehicles: VEHICLES } });
  backend.on("GET /api/club/branches", { status: 200, body: BRANCHES });
  backend.on("GET /api/public/clock", { status: 200, body: CLOCK });
  backend.on("GET /api/club/vouchers", { status: 200, body: { vouchers: [] } });
  options();
  availability();
});

const civicAtCheras = { vehicle: CIVIC, branch: "chr" };
const CAR_COMPANY = {
  id: "0193b6c0-0000-7000-8000-000000000952",
  code: "wg_automotives",
  name: "Wheelersgate Automotives",
};
// the amount is spaced with a no-break space
const PAY = /^Pay RM\s100\.00 Deposit$/;
const service = (name: string) => screen.getByRole("checkbox", { name });
const tick = async (name: string) => fireEvent.click(await screen.findByRole("checkbox", { name }));
const availabilityCalls = () =>
  backend.callsTo("GET /api/club/booking/availability").map((c) => ({
    serviceIds: c.query.getAll("serviceIds"),
    date: c.query.get("date"),
  }));

async function pickFinePolishAndCeramicAt10() {
  await tick("Fine Polish");
  await tick("Ceramic Coating");
  fireEvent.click(await screen.findByRole("radio", { name: "10:00" }));
}

describe("New Booking", () => {
  it("asks for a car and a Branch first, then shows the Services priced by the server", async () => {
    renderInApp(<NewBooking search={{}} />);
    expect(await screen.findByText("Pick a car and a Branch to see the Services and prices.")).toBeTruthy();
    expect(backend.callsTo("GET /api/club/booking/options")).toHaveLength(0);

    fireEvent.click(await screen.findByRole("radio", { name: /Honda Civic FE/ }));
    fireEvent.click(screen.getByRole("radio", { name: /Cheras/ }));

    const services = await screen.findByRole("group", { name: "Services" });
    expect(within(services).getAllByRole("checkbox")).toHaveLength(5);
    expect(within(services).getByText("RM 520.00")).toBeTruthy();
    expect(screen.getByText("Your Honda Civic FE is Medium. Every price here is for that size.")).toBeTruthy();
    const [call] = backend.callsTo("GET /api/club/booking/options");
    expect(call?.query.get("branchId")).toBe(CHERAS);
    expect(call?.query.get("vehicleId")).toBe(CIVIC);
  });

  it("won't book a held car", async () => {
    renderInApp(<NewBooking search={{}} />);
    const held = await screen.findByRole("radio", { name: /BKT 4410/ });
    expect(held.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Held: confirm it at a Branch")).toBeTruthy();
  });

  it("shows every start in the day's opening hours, with only the server's times open", async () => {
    renderInApp(<NewBooking search={civicAtCheras} />);
    expect(await screen.findByText("Pick a Service to see the times and the total.")).toBeTruthy();
    await tick("Fine Polish");

    const times = await screen.findByRole("radiogroup", { name: "Start time" });
    expect(availabilityCalls()).toEqual([{ serviceIds: [SERVICE.finePolish], date: "2026-12-12" }]);
    const radios = within(times).getAllByRole("radio");
    // 10:00 to 20:30, every half hour
    expect(radios).toHaveLength(22);
    expect([radios[0]!.textContent, radios.at(-1)!.textContent]).toEqual(["10:00", "20:30"]);
    expect(radios.filter((r) => !r.hasAttribute("disabled")).map((r) => r.textContent)).toEqual(["10:00", "11:00"]);

    const total = screen.getByRole("region", { name: "Total" });
    expect(within(total).getByText("RM 1,050.00")).toBeTruthy();
    expect(within(total).getByText("5%")).toBeTruthy();
    expect(within(total).getByText("RM 997.50")).toBeTruthy();
    expect(within(total).getByText("RM 100.00")).toBeTruthy();
    expect(within(total).getByText("We hold the time for 15 minutes while you pay the Deposit.")).toBeTruthy();

    fireEvent.click(within(times).getByRole("radio", { name: "10:00" }));
    expect(screen.getByText("Drop off 10:00 · Ready around 20:30")).toBeTruthy();
  });

  it("asks the server again for another day", async () => {
    renderInApp(<NewBooking search={civicAtCheras} />);
    await tick("Fine Polish");
    const days = await screen.findByRole("radiogroup", { name: "Day" });
    fireEvent.click(within(days).getByRole("radio", { name: "Mon 14 Dec" }));
    await waitFor(() => expect(availabilityCalls().at(-1)?.date).toBe("2026-12-14"));
  });

  it("says when a day has no times left and offers the next one", async () => {
    availability({ starts: [] });
    renderInApp(<NewBooking search={civicAtCheras} />);
    await tick("Fine Polish");
    expect(await screen.findByText("No times left on Sat 12 Dec.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try Sun 13 Dec" }));
    await waitFor(() => expect(availabilityCalls().at(-1)?.date).toBe("2026-12-13"));
  });

  it("offers to add the Service an Add-on needs, and asks for no times until it has one", async () => {
    renderInApp(<NewBooking search={civicAtCheras} />);
    await tick("Ceramic Coating");
    expect(await screen.findByText("Ceramic Coating needs Basic Polish or Fine Polish.")).toBeTruthy();
    expect(availabilityCalls()).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Add Fine Polish" }));
    expect((service("Fine Polish") as HTMLInputElement).checked).toBe(true);
    await waitFor(() =>
      expect(availabilityCalls()).toEqual([{ serviceIds: [SERVICE.finePolish, SERVICE.ceramic], date: "2026-12-12" }]),
    );
  });

  it("keeps to one Service from a group the server says can't be mixed", async () => {
    renderInApp(<NewBooking search={civicAtCheras} />);
    await tick("Basic Polish");
    await tick("Fine Polish");
    expect((service("Basic Polish") as HTMLInputElement).checked).toBe(false);
    expect((service("Fine Polish") as HTMLInputElement).checked).toBe(true);
  });

  it("shows the server's word when the Add-on rules or the Branch's menu say no", async () => {
    backend.on("GET /api/club/booking/availability", problemReply("service-not-offered", 422));
    renderInApp(<NewBooking search={civicAtCheras} />);
    await tick("Premium Car Wash");
    expect(await screen.findByText("This Branch doesn't offer one of those Services online.")).toBeTruthy();
  });

  it("needs the Booking Terms accepted, then holds the time and goes to the payment page", async () => {
    backend.on("POST /api/club/bookings", { status: 201, body: bookingBody() });
    renderInApp(<NewBooking search={civicAtCheras} />);
    await pickFinePolishAndCeramicAt10();

    const pay = screen.getByRole("button", { name: PAY });
    expect(pay.hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "I accept the Booking Terms (version 3)" }));
    expect(pay.hasAttribute("disabled")).toBe(false);
    fireEvent.click(pay);

    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/pay/${CHECKOUT}`));
    expect(backend.callsTo("POST /api/club/bookings").map((c) => c.body)).toEqual([
      {
        branchId: CHERAS,
        vehicleId: CIVIC,
        serviceIds: [SERVICE.finePolish, SERVICE.ceramic],
        start: myt("2026-12-12", "10:00"),
        acceptTermsVersion: 3,
      },
    ]);
  });

  it("doesn't ask for Terms the Member has already accepted", async () => {
    options({ terms: { version: 3, acceptedAt: "2026-01-01T00:00:00.000Z" } });
    backend.on("POST /api/club/bookings", { status: 201, body: bookingBody() });
    renderInApp(<NewBooking search={civicAtCheras} />);
    await pickFinePolishAndCeramicAt10();
    expect(screen.getByText("You've accepted the current Booking Terms.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: PAY }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(backend.callsTo("POST /api/club/bookings")[0]?.body).not.toHaveProperty("acceptTermsVersion");
  });

  it("confirms at once when no Deposit is due", async () => {
    availability({ depositSen: 0, totalSen: 3000, estimatedTotalSen: 2850 });
    options({ terms: null });
    backend.on("POST /api/club/bookings", {
      status: 201,
      body: bookingBody({ status: "confirmed", checkoutId: null, depositSen: 0, holdExpiresAt: null }),
    });
    renderInApp(<NewBooking search={civicAtCheras} />);
    await tick("Premium Car Wash");
    expect(await screen.findByText("No Deposit needed")).toBeTruthy();
    fireEvent.click(await screen.findByRole("radio", { name: "10:00" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Booking" }));

    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/bookings/${BOOKING}?booked=1`));
  });

  it("keeps the Terms with Confirm and names the next missing step until it can be pressed", async () => {
    renderInApp(<NewBooking search={{}} />);
    const bar = await screen.findByRole("group", { name: "Finish your Booking" });
    const confirm = within(bar).getByRole("button", { name: "Confirm Booking" });
    expect(confirm.hasAttribute("disabled")).toBe(true);
    expect(within(bar).getByText("Next: pick a car")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: /Honda Civic FE/ }));
    expect(within(bar).getByText("Next: pick a Branch")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /Cheras/ }));
    expect(await within(bar).findByText("Next: pick a Service")).toBeTruthy();

    await tick("Ceramic Coating");
    expect(within(bar).getByText("Next: add the Service Ceramic Coating needs")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add Fine Polish" }));
    expect(await within(bar).findByText("Next: pick a time")).toBeTruthy();

    fireEvent.click(await screen.findByRole("radio", { name: "10:00" }));
    expect(within(bar).getByText("Next: accept the Booking Terms")).toBeTruthy();
    const pay = within(bar).getByRole("button", { name: PAY });
    expect(pay.hasAttribute("disabled")).toBe(true);

    fireEvent.click(within(bar).getByRole("checkbox", { name: "I accept the Booking Terms (version 3)" }));
    expect(pay.hasAttribute("disabled")).toBe(false);
    expect(within(bar).queryByText(/^Next:/)).toBeNull();
  });

  it("mentions the Vouchers the Member holds by the total, without taking them off it", async () => {
    const held = redeemedBody().voucher;
    backend.on("GET /api/club/vouchers", {
      status: 200,
      body: {
        vouchers: [
          { ...held, name: { en: "RM20 off detailing" }, covers: { valueSen: 2000 } },
          { ...held, id: CHECKOUT, status: "used", qrSvg: null },
          { ...held, id: BOOKING, company: CAR_COMPANY, covers: { valueSen: 50000 } },
        ],
      },
    });
    renderInApp(<NewBooking search={civicAtCheras} />);
    await tick("Fine Polish");
    const total = await screen.findByRole("region", { name: "Total" });
    expect(await within(total).findByText("You have 1 Voucher (RM 20) to use at the counter")).toBeTruthy();
    expect(within(total).getByText("RM 997.50")).toBeTruthy();
  });

  it("keeps Confirm disabled and names the next step while the Services load", async () => {
    let release = () => {};
    backend.on(
      "GET /api/club/booking/options",
      () => new Promise((resolve) => (release = () => resolve({ status: 200, body: optionsBody() }))),
    );
    renderInApp(<NewBooking search={civicAtCheras} />);
    const bar = await screen.findByRole("group", { name: "Finish your Booking" });
    await waitFor(() => expect(backend.callsTo("GET /api/club/booking/options")).toHaveLength(1));
    expect(within(bar).getByText("Next: pick a Service")).toBeTruthy();
    expect(within(bar).getByRole("button", { name: "Confirm Booking" }).hasAttribute("disabled")).toBe(true);
    release();
    expect(await screen.findByRole("group", { name: "Services" })).toBeTruthy();
    expect(within(bar).getByText("Next: pick a Service")).toBeTruthy();
  });

  it("says nothing about Vouchers when the Member holds none", async () => {
    renderInApp(<NewBooking search={civicAtCheras} />);
    await tick("Fine Polish");
    const total = await screen.findByRole("region", { name: "Total" });
    await waitFor(() => expect(backend.callsTo("GET /api/club/vouchers")).toHaveLength(1));
    expect(within(total).queryByText(/Voucher/)).toBeNull();
  });

  it("says when the time was just taken and offers the next free ones", async () => {
    backend.on(
      "POST /api/club/bookings",
      problemReply("just-taken", 409, { nextStarts: [myt("2026-12-12", "11:00"), myt("2026-12-13", "09:30")] }),
    );
    renderInApp(<NewBooking search={civicAtCheras} />);
    await pickFinePolishAndCeramicAt10();
    fireEvent.click(screen.getByRole("checkbox", { name: /Booking Terms/ }));
    fireEvent.click(screen.getByRole("button", { name: PAY }));

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Someone just took that time.")).toBeTruthy();
    expect(within(alert).getByText("These times are still free:")).toBeTruthy();
    fireEvent.click(within(alert).getByRole("button", { name: "Sun, 13 Dec 2026, 09:30" }));
    await waitFor(() => expect(availabilityCalls().at(-1)?.date).toBe("2026-12-13"));
  });

  it("phrases the other refusals in the Member's words", async () => {
    backend.on("POST /api/club/bookings", problemReply("terms-not-accepted", 422));
    renderInApp(<NewBooking search={civicAtCheras} />);
    await pickFinePolishAndCeramicAt10();
    fireEvent.click(screen.getByRole("checkbox", { name: /Booking Terms/ }));
    fireEvent.click(screen.getByRole("button", { name: PAY }));
    expect(await screen.findByText("Accept the current Booking Terms to book.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();
  });

  it("says when the Garage is empty", async () => {
    backend.on("GET /api/club/vehicles", { status: 200, body: { vehicles: [] } });
    renderInApp(<NewBooking search={{}} />);
    expect(await screen.findByText("No car in your Garage yet")).toBeTruthy();
  });

  it("shows a skeleton while loading, and a retry when loading fails", async () => {
    backend.on("GET /api/club/branches", problemReply("internal", 500));
    renderInApp(<NewBooking search={{}} />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    backend.on("GET /api/club/branches", { status: 200, body: BRANCHES });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("radio", { name: /Cheras/ })).toBeTruthy();
  });

  it("reads in Bahasa Melayu too", async () => {
    renderInApp(<NewBooking search={civicAtCheras} />, "ms");
    expect(await screen.findByRole("heading", { level: 1, name: "Tempahan Baharu" })).toBeTruthy();
    await tick("Pengilatan Halus");
    expect(await screen.findByRole("radiogroup", { name: "Masa mula" })).toBeTruthy();
  });
});
