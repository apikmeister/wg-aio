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
  KOTA_DAMANSARA,
  SERVICE,
  SERVICES,
  VEHICLES,
  availabilityBody,
  bookingBody,
  myt,
  optionsBody,
  redeemedBody,
} from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import { termsBody } from "./support/public-site";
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

// asked without a Branch, the server answers for the last-used one, or a 400 before any visit
const options = (over: Record<string, unknown> = {}, last: Record<string, unknown> | null = null) =>
  backend.on("GET /api/club/booking/options", (call) => {
    if (call.query.get("branchId")) return { status: 200, body: optionsBody(over) };
    if (last) return { status: 200, body: optionsBody({ ...over, ...last }) };
    return problemReply("validation", 400, { errors: [{ path: "branchId", message: "Pick a Branch" }] });
  });
const optionCalls = () => backend.callsTo("GET /api/club/booking/options").map((c) => c.query.get("branchId"));
const availability = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/club/booking/availability", { status: 200, body: availabilityBody(over) });

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  backend.on("GET /api/club/vehicles", { status: 200, body: { vehicles: VEHICLES } });
  backend.on("GET /api/club/branches", { status: 200, body: BRANCHES });
  backend.on("GET /api/public/clock", { status: 200, body: CLOCK });
  backend.on("GET /api/club/vouchers", { status: 200, body: { vouchers: [] } });
  backend.on("GET /api/public/booking-terms", { status: 200, body: termsBody() });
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
    fireEvent.click(await screen.findByRole("radio", { name: /Cheras/ }));

    const services = await screen.findByRole("group", { name: "Services" });
    expect(within(services).getAllByRole("checkbox")).toHaveLength(5);
    expect(within(services).getByText("RM 520.00")).toBeTruthy();
    expect(screen.getByText("Your Honda Civic FE is Medium. Every price here is for that size.")).toBeTruthy();
    const call = backend.callsTo("GET /api/club/booking/options").at(-1);
    expect(call?.query.get("branchId")).toBe(CHERAS);
    expect(call?.query.get("vehicleId")).toBe(CIVIC);
  });

  it("pre-selects the Branch the Member last used, from the server", async () => {
    const kd = BRANCHES.branches[1]!;
    options({}, { branchId: KOTA_DAMANSARA, branch: kd, lastBranchId: KOTA_DAMANSARA });
    renderInApp(<NewBooking search={{ vehicle: CIVIC }} />);

    // a placeholder while the server looks, then the Branch it found
    await screen.findByRole("button", { name: "Change Branch" });
    expect(within(screen.getByRole("region", { name: "Branch" })).getByText("Kota Damansara")).toBeTruthy();
    expect(screen.queryByRole("radiogroup", { name: "Branch" })).toBeNull();
    expect(await screen.findByRole("group", { name: "Services" })).toBeTruthy();
    // the one call that found the Branch also brought its Services
    expect(optionCalls()).toEqual([null]);

    await tick("Fine Polish");
    await waitFor(() =>
      expect(backend.callsTo("GET /api/club/booking/availability").at(-1)?.query.get("branchId")).toBe(KOTA_DAMANSARA),
    );
  });

  it("gives the picked Branch's phone and WhatsApp, and none before a Branch is picked", async () => {
    renderInApp(<NewBooking search={{ vehicle: CIVIC }} />);
    const branches = await screen.findByRole("radiogroup", { name: "Branch" });
    expect(screen.queryByText(/^Questions\? Ask/)).toBeNull();
    fireEvent.click(within(branches).getByRole("radio", { name: /Cheras/ }));
    expect(await screen.findByText("Questions? Ask Cheras.")).toBeTruthy();
    const hrefs = screen.getAllByRole("link").map((l) => l.getAttribute("href"));
    expect(hrefs).toContain("tel:+601100009901");
    expect(hrefs).toContain("https://wa.me/601100009902");
    // let Cheras's own call land here, not in the next test's count
    await screen.findByRole("group", { name: "Services" });
  });

  it("lets the Member pick the Branch when there's no last one, without calling it a problem", async () => {
    renderInApp(<NewBooking search={{ vehicle: CIVIC }} />);
    await waitFor(() => expect(optionCalls()).toEqual([null]));
    const branches = await screen.findByRole("radiogroup", { name: "Branch" });
    expect(
      within(branches)
        .getAllByRole("radio")
        .some((r) => (r as HTMLInputElement).checked),
    ).toBe(false);
    expect(screen.getByText("Pick a car and a Branch to see the Services and prices.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/Something went wrong|isn't valid|Check/)).toBeNull();

    fireEvent.click(within(branches).getByRole("radio", { name: /Cheras/ }));
    expect(await screen.findByRole("group", { name: "Services" })).toBeTruthy();
    expect(optionCalls()).toEqual([null, CHERAS]);
  });

  it("shows a failure while finding the last-used Branch as a problem, with Retry", async () => {
    backend.on("GET /api/club/booking/options", (call) =>
      call.query.get("branchId") ? { status: 200, body: optionsBody() } : problemReply("internal", 500),
    );
    renderInApp(<NewBooking search={{ vehicle: CIVIC }} />);
    const services = await screen.findByRole("region", { name: "Services" });
    const retry = await within(services).findByRole("button", { name: "Try again" });
    expect(within(services).queryByText("Pick a car and a Branch to see the Services and prices.")).toBeNull();

    const kd = BRANCHES.branches[1]!;
    options({}, { branchId: KOTA_DAMANSARA, branch: kd, lastBranchId: KOTA_DAMANSARA });
    fireEvent.click(retry);
    expect(await screen.findByRole("button", { name: "Change Branch" })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Branch" })).getByText("Kota Damansara")).toBeTruthy();
  });

  it("reads a refusal about something other than the Branch as a problem, not as no Branch yet", async () => {
    backend.on("GET /api/club/booking/options", problemReply("validation", 400, { errors: [{ path: "vehicleId" }] }));
    renderInApp(<NewBooking search={{ vehicle: CIVIC }} />);
    const services = await screen.findByRole("region", { name: "Services" });
    expect(await within(services).findByText("Check the highlighted details.")).toBeTruthy();
    expect(within(services).queryByText("Pick a car and a Branch to see the Services and prices.")).toBeNull();
  });

  it("follows the Branch the hand-off names over the last-used one", async () => {
    options({}, { branchId: KOTA_DAMANSARA, lastBranchId: KOTA_DAMANSARA });
    renderInApp(<NewBooking search={civicAtCheras} />);
    expect(await screen.findByRole("group", { name: "Services" })).toBeTruthy();
    expect(optionCalls()).toEqual([CHERAS]);
  });

  it("groups the Services, with each Add-on tucked under the Services it goes with", async () => {
    // the server's own order, Add-ons first
    const { wash, sealant, basicPolish, finePolish, ceramic } = SERVICES;
    options({ services: [sealant, ceramic, basicPolish, wash, finePolish] });
    renderInApp(<NewBooking search={civicAtCheras} />);
    const services = await screen.findByRole("group", { name: "Services" });
    const names = (el: HTMLElement) =>
      within(el)
        .getAllByRole("checkbox")
        .map((c) => c.getAttribute("value"));

    const polish = within(services).getByRole("group", { name: "Polish & coating" });
    expect(names(polish)).toEqual(["basic_polish", "fine_polish", "ceramic_coating"]);
    const polishAddOns = within(polish).getByRole("group", { name: "Add-ons for Basic Polish or Fine Polish" });
    expect(names(polishAddOns)).toEqual(["ceramic_coating"]);

    const washes = within(services).getByRole("group", { name: "Wash" });
    expect(names(washes)).toEqual(["premium_car_wash", "hydro_sealant"]);
    expect(names(within(washes).getByRole("group", { name: "Add-ons for Premium Car Wash" }))).toEqual([
      "hydro_sealant",
    ]);
    // groups in the order the server first lists them
    expect(polish.compareDocumentPosition(washes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("collapses each finished section to one line with Change", async () => {
    renderInApp(<NewBooking search={civicAtCheras} />);

    // the car and Branch from the link are already done
    const car = await screen.findByRole("region", { name: "Car" });
    expect(within(car).getByText("Honda Civic FE")).toBeTruthy();
    expect(screen.queryByRole("radiogroup", { name: "Car" })).toBeNull();
    const branch = screen.getByRole("region", { name: "Branch" });
    expect(within(branch).getByText("Cheras")).toBeTruthy();
    expect(screen.queryByRole("radiogroup", { name: "Branch" })).toBeNull();

    // Services stay open until a time is picked, then both fold away
    await tick("Fine Polish");
    await tick("Ceramic Coating");
    fireEvent.click(await screen.findByRole("radio", { name: "10:00" }));
    const services = screen.getByRole("region", { name: "Services" });
    expect(within(services).getByText("Fine Polish and Ceramic Coating")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Fine Polish" })).toBeNull();
    const time = screen.getByRole("region", { name: "Start time" });
    expect(within(time).getByText("Sat 12 Dec")).toBeTruthy();
    expect(within(time).getByText("Drop off 10:00 · Ready around 20:30")).toBeTruthy();
    expect(screen.queryByRole("radiogroup", { name: "Start time" })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Day" })).toBeNull();
    expect(screen.getByRole("region", { name: "Total" })).toBeTruthy();

    // Change opens one section again, keeping what was picked
    fireEvent.click(within(services).getByRole("button", { name: /Change/ }));
    expect((service("Fine Polish") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("region", { name: "Start time" })).toBeTruthy();
    expect(screen.queryByRole("radiogroup", { name: "Start time" })).toBeNull();

    fireEvent.click(within(screen.getByRole("region", { name: "Car" })).getByRole("button", { name: /Change/ }));
    const cars = screen.getByRole("radiogroup", { name: "Car" });
    expect((within(cars).getByRole("radio", { name: /Honda Civic FE/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(cars).getByRole("radio", { name: /BMW X5/ }));
    expect(within(await screen.findByRole("region", { name: "Car" })).getByText("BMW X5")).toBeTruthy();
    expect(screen.queryByRole("radiogroup", { name: "Car" })).toBeNull();
  });

  it("moves focus to Change when a tap folds a section, so it isn't lost", async () => {
    renderInApp(<NewBooking search={{}} />);
    fireEvent.click(await screen.findByRole("radio", { name: /Honda Civic FE/ }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change Car" })));
  });

  it("leaves a section open while the Member picks with the keys, as arrows pick as they move", async () => {
    renderInApp(<NewBooking search={{}} />);
    const civic = await screen.findByRole("radio", { name: /Honda Civic FE/ });
    fireEvent.keyDown(civic, { key: "ArrowDown" });
    fireEvent.click(civic);
    expect(screen.getByRole("radiogroup", { name: "Car" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change Car" })).toBeNull();
  });

  it.each([" ", "Enter", "Tab"])(
    "folds a section picked with %j like a tap, and moves focus to Change",
    async (key) => {
      renderInApp(<NewBooking search={{}} />);
      const civic = await screen.findByRole("radio", { name: /Honda Civic FE/ });
      fireEvent.keyDown(civic, { key });
      fireEvent.click(civic);
      const change = await screen.findByRole("button", { name: "Change Car" });
      expect(screen.queryByRole("radiogroup", { name: "Car" })).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(change));
    },
  );

  it("opens the time again from its Change, and closes it once another is picked", async () => {
    renderInApp(<NewBooking search={civicAtCheras} />);
    await tick("Fine Polish");
    fireEvent.click(await screen.findByRole("radio", { name: "10:00" }));
    const time = screen.getByRole("region", { name: "Start time" });
    fireEvent.click(within(time).getByRole("button", { name: /Change/ }));
    fireEvent.click(
      within(screen.getByRole("radiogroup", { name: "Start time" })).getByRole("radio", { name: "11:00" }),
    );
    expect(screen.getByText("Drop off 11:00 · Ready around 21:30")).toBeTruthy();
    expect(screen.queryByRole("radiogroup", { name: "Start time" })).toBeNull();
  });

  it("says a time inside the cut-off can only be changed through the Branch, as the server sets it", async () => {
    availability({ changeViaBranchBefore: myt("2026-12-12", "10:30"), cutoffHours: 24 });
    renderInApp(<NewBooking search={civicAtCheras} />);
    await tick("Fine Polish");
    const inside = "This visit is less than 24 hours away. Once it's booked, any change goes through the Branch.";

    fireEvent.click(await screen.findByRole("radio", { name: "11:00" }));
    expect(screen.queryByText(inside)).toBeNull();

    fireEvent.click(within(screen.getByRole("region", { name: "Start time" })).getByRole("button", { name: /Change/ }));
    fireEvent.click(screen.getByRole("radio", { name: "10:00" }));
    expect(screen.getByText(inside)).toBeTruthy();
  });

  it("says nothing about the cut-off before a time is picked", async () => {
    renderInApp(<NewBooking search={civicAtCheras} />);
    await tick("Fine Polish");
    await screen.findByRole("radio", { name: "10:00" });
    expect(screen.queryByText(/goes through the Branch/)).toBeNull();
  });

  it("won't book a held car", async () => {
    renderInApp(<NewBooking search={{}} />);
    const held = await screen.findByRole("radio", { name: /BKT 4410/ });
    expect(held.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Held: confirm it at a Branch")).toBeTruthy();
  });

  it("shows only the starts the server offers, under the part of the day they fall in", async () => {
    renderInApp(<NewBooking search={civicAtCheras} />);
    expect(await screen.findByText("Pick a Service to see the times and the total.")).toBeTruthy();
    await tick("Fine Polish");

    const times = await screen.findByRole("radiogroup", { name: "Start time" });
    expect(availabilityCalls()).toEqual([{ serviceIds: [SERVICE.finePolish], date: "2026-12-12" }]);
    const radios = within(times).getAllByRole("radio");
    expect(radios.map((r) => r.textContent)).toEqual(["10:00", "11:00"]);
    expect(within(times).getByText("Morning")).toBeTruthy();
    expect(within(times).queryByText("Afternoon")).toBeNull();

    const total = screen.getByRole("region", { name: "Total" });
    expect(within(total).getByText("RM 1,050.00")).toBeTruthy();
    expect(within(total).getByText("Tier discount (5%)")).toBeTruthy();
    expect(within(total).getByText("−RM 52.50")).toBeTruthy();
    expect(within(total).getByText("RM 997.50")).toBeTruthy();
    expect(within(total).getByText("RM 100.00")).toBeTruthy();
    expect(within(total).getByText("We hold the time for 15 minutes while you pay the Deposit.")).toBeTruthy();
    // the refund rule comes from the published Booking Terms
    expect(
      await within(total).findByText(
        "Cancel or change at least 24 hours before and the Deposit is refunded. Later than that, it's kept.",
      ),
    ).toBeTruthy();
    expect(backend.callsTo("GET /api/public/booking-terms")).toHaveLength(1);

    fireEvent.click(within(times).getByRole("radio", { name: "10:00" }));
    expect(screen.getByText("Drop off 10:00 · Ready around 20:30")).toBeTruthy();
  });

  it("puts times under the day the car is ready when that's a later day", async () => {
    availability({
      starts: [
        { start: myt("2026-12-12", "10:00"), readyAt: myt("2026-12-12", "20:30") },
        { start: myt("2026-12-12", "14:00"), readyAt: myt("2026-12-13", "12:00") },
      ],
    });
    renderInApp(<NewBooking search={civicAtCheras} />);
    await tick("Fine Polish");

    const times = await screen.findByRole("radiogroup", { name: "Start time" });
    expect(within(times).getByRole("radio", { name: "10:00" })).toBeTruthy();
    const overnight = within(times).getByRole("radio", { name: "14:00 ready Sun" });
    expect(overnight.hasAttribute("disabled")).toBe(false);
    expect(within(times).getByText("Afternoon · ready Sun")).toBeTruthy();
    expect(screen.getByText("Where a day is given, your car stays with us until then.")).toBeTruthy();
  });

  it("asks the server again for another day", async () => {
    renderInApp(<NewBooking search={civicAtCheras} />);
    await tick("Fine Polish");
    const days = await screen.findByRole("radiogroup", { name: "Day" });
    fireEvent.click(within(days).getByRole("radio", { name: "Mon 14 Dec" }));
    await waitFor(() => expect(availabilityCalls().at(-1)?.date).toBe("2026-12-14"));
  });

  it("opens on the day a link names, with the car, Branch and Services it names picked", async () => {
    const search = { vehicle: CIVIC, branch: CHERAS, day: "2026-12-16", services: "fine_polish,ceramic_coating" };
    renderInApp(<NewBooking search={search} />);
    await waitFor(() =>
      expect(availabilityCalls().at(-1)).toEqual({
        serviceIds: [SERVICE.finePolish, SERVICE.ceramic],
        date: "2026-12-16",
      }),
    );
  });

  it("ignores a day from a link that has already passed on the Demo Clock", async () => {
    renderInApp(<NewBooking search={{ ...civicAtCheras, day: "2026-12-01", services: "fine_polish" }} />);
    await waitFor(() => expect(availabilityCalls().at(-1)?.date).toBe("2026-12-12"));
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

  it("says what a ticked Add-on needs right under it, and adds the only answer from the bar", async () => {
    renderInApp(<NewBooking search={civicAtCheras} />);
    await tick("Hydro Sealant");
    const needs = await screen.findByText("Hydro Sealant needs Premium Car Wash.");
    const after = service("Fine Polish");
    expect(needs.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const bar = screen.getByRole("group", { name: "Finish your Booking" });
    expect(within(bar).getByText("Next: add Premium Car Wash")).toBeTruthy();
    fireEvent.click(within(bar).getByRole("button", { name: "Add Premium Car Wash" }));
    expect((service("Premium Car Wash") as HTMLInputElement).checked).toBe(true);
  });

  it("jumps to what's missing from the bar's hint", async () => {
    renderInApp(<NewBooking search={civicAtCheras} />);
    await tick("Fine Polish");
    const bar = screen.getByRole("group", { name: "Finish your Booking" });
    fireEvent.click(await within(bar).findByRole("button", { name: "Next: pick a time" }));
    expect(document.activeElement?.textContent).toBe("Day");
  });

  it("folds a section again when its current choice is tapped", async () => {
    renderInApp(<NewBooking search={civicAtCheras} />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Branch" }));
    const branch = await screen.findByRole("radio", { name: /Cheras/ });
    fireEvent.click(branch);
    expect(screen.queryByRole("radio", { name: /Cheras/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Change Branch" })).toBeTruthy();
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
    fireEvent.click(screen.getByRole("checkbox", { name: "I accept the Booking Terms" }));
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

  it("asks for the Booking Terms only once a time is picked", async () => {
    renderInApp(<NewBooking search={civicAtCheras} />);
    const bar = await screen.findByRole("group", { name: "Finish your Booking" });
    await tick("Fine Polish");
    await screen.findByRole("radiogroup", { name: "Start time" });
    expect(within(bar).queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "10:00" }));
    expect(await within(bar).findByRole("checkbox", { name: "I accept the Booking Terms" })).toBeTruthy();
  });

  it("opens the Booking Terms over the form", async () => {
    renderInApp(<NewBooking search={civicAtCheras} />);
    const bar = await screen.findByRole("group", { name: "Finish your Booking" });
    await tick("Fine Polish");
    fireEvent.click(await screen.findByRole("radio", { name: "10:00" }));
    await within(bar).findByRole("checkbox", { name: "I accept the Booking Terms" });

    fireEvent.click(within(bar).getByRole("button", { name: "Read the Booking Terms" }));
    const sheet = await screen.findByRole("dialog", { name: "Booking Terms" });
    expect(await within(sheet).findByText("How much")).toBeTruthy();
    expect(within(sheet).getByText("If you don't come")).toBeTruthy();
    expect(within(sheet).getByText(/^Your Deposit is refunded if you cancel/)).toBeTruthy();

    fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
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
    const bar = screen.getByRole("group", { name: "Finish your Booking" });
    expect(within(bar).getByText("Estimated total RM 28.50 · nothing to pay now")).toBeTruthy();
    expect(screen.queryByText(/the Deposit is refunded/)).toBeNull();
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
    fireEvent.click(await screen.findByRole("radio", { name: /Cheras/ }));
    expect(await within(bar).findByText("Next: pick a Service")).toBeTruthy();

    await tick("Ceramic Coating");
    expect(within(bar).getByText("Next: add Basic Polish or Fine Polish")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add Fine Polish" }));
    expect(await within(bar).findByText("Next: pick a time")).toBeTruthy();

    fireEvent.click(await screen.findByRole("radio", { name: "10:00" }));
    expect(within(bar).getByText("Next: accept the Booking Terms")).toBeTruthy();
    const pay = within(bar).getByRole("button", { name: PAY });
    expect(pay.hasAttribute("disabled")).toBe(true);

    fireEvent.click(within(bar).getByRole("checkbox", { name: "I accept the Booking Terms" }));
    expect(pay.hasAttribute("disabled")).toBe(false);
    expect(within(bar).queryByText(/^Next:/)).toBeNull();
    expect(within(bar).getByText("Estimated total RM 997.50 · pay RM 100.00 now")).toBeTruthy();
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
    expect(screen.queryByText(/trace-0000/)).toBeNull();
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
