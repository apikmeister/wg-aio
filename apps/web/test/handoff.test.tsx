// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NewBooking } from "@/components/club/booking/new-booking";
import { handoffHref } from "@/lib/public-site";
import { sendBrowserCallsTo } from "./support/browser-setup";
import {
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
} from "./support/club";
import { startFakeBackend } from "./support/fake-backend";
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

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  backend.on("GET /api/club/vehicles", { status: 200, body: { vehicles: VEHICLES } });
  backend.on("GET /api/club/branches", { status: 200, body: BRANCHES });
  backend.on("GET /api/public/clock", { status: 200, body: CLOCK });
  backend.on("GET /api/club/booking/options", { status: 200, body: optionsBody() });
  backend.on("GET /api/club/booking/availability", { status: 200, body: availabilityBody() });
  backend.on("GET /api/public/catalogue", {
    status: 200,
    body: {
      services: [
        {
          id: "0193b6c0-0000-7000-8000-000000000799",
          code: "window_film",
          name: { en: "Window Film", ms: "Filem Tingkap" },
          bayType: "film",
          pricing: "quotation",
          isAddOn: false,
          rates: [],
        },
      ],
    },
  });
});

const checked = (role: "radio" | "checkbox", name: string | RegExp) =>
  (screen.getByRole(role, { name }) as HTMLInputElement).checked;

// what the public site's "Book in WG Club" dialog sends, with a doctored total on the end
const TAMPERED = {
  size: "M",
  branch: "CHR",
  services: "fine_polish,ceramic_coating",
  total: "1",
  totalSen: "100",
  price: "0.01",
  deposit: "0",
  depositSen: "0",
};

const CLUB = { origin: "http://club.localhost:3000", demo: false };

describe("the link the public site hands off with", () => {
  it("leaves the size out until the visitor has touched the size tiles", () => {
    expect(handoffHref(CLUB, { size: null, codes: ["premium_car_wash", "hydro_sealant"] })).toBe(
      "http://club.localhost:3000/book?services=premium_car_wash%2Chydro_sealant",
    );
    expect(handoffHref(CLUB, { size: null, codes: [] })).toBe("http://club.localhost:3000/book");
    // a friend's code goes along to sign-up
    const invited = { ...CLUB, referral: "K7RW2MPA" };
    expect(handoffHref(invited, { size: "M", codes: [] })).toBe("http://club.localhost:3000/book?size=M&ref=K7RW2MPA");
    expect(handoffHref(invited, "referral")).toBe("http://club.localhost:3000/referral?ref=K7RW2MPA");
  });

  it("carries a size the visitor picked", () => {
    expect(handoffHref(CLUB, { size: "L", codes: ["fine_polish"] })).toBe(
      "http://club.localhost:3000/book?size=L&services=fine_polish",
    );
  });

  it("asks for a Quotation on the Service the visitor wanted, with nothing else", () => {
    expect(handoffHref(CLUB, { quotation: "partial_ppf" })).toBe(
      "http://club.localhost:3000/quotes/new?service=partial_ppf",
    );
  });

  it("goes by way of this site in Demo Mode, with the same page and picks", () => {
    const demo = { ...CLUB, demo: true };
    const next = (href: string) => {
      expect(href).toMatch(/^\/to-club\?next=/);
      return new URLSearchParams(href.split("?")[1]).get("next");
    };
    expect(next(handoffHref(demo, { size: "L", codes: ["premium_car_wash", "hydro_sealant"] }))).toBe(
      "/book?size=L&services=premium_car_wash%2Chydro_sealant",
    );
    expect(next(handoffHref(demo, { quotation: "partial_ppf" }))).toBe("/quotes/new?service=partial_ppf");
  });
});

describe("the hand-off from the public site", () => {
  it("preselects the car by size, the Branch by code and the Services by code", async () => {
    renderInApp(<NewBooking search={TAMPERED} />);
    await screen.findByRole("group", { name: "Services" });
    // picked already, so each shows as one line with Change
    expect(within(screen.getByRole("region", { name: "Car" })).getByText("Honda Civic FE")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Branch" })).getByText("Cheras")).toBeTruthy();
    expect(checked("checkbox", "Fine Polish")).toBe(true);
    expect(checked("checkbox", "Ceramic Coating")).toBe(true);
    expect(checked("checkbox", "Basic Polish")).toBe(false);
  });

  it("shows the server's total, whatever price the URL carries", async () => {
    renderInApp(<NewBooking search={TAMPERED} />);
    const total = await screen.findByRole("region", { name: "Total" });
    expect(within(total).getByText("RM 997.50")).toBeTruthy();
    expect(within(total).getByText("RM 100.00")).toBeTruthy();
    expect(screen.queryByText(/RM\s0\.01|RM\s1\.00|RM\s0\.00/)).toBeNull();

    const [call] = backend.callsTo("GET /api/club/booking/availability");
    expect([...new Set(call!.query.keys())].sort()).toEqual(["branchId", "date", "serviceIds", "vehicleId"]);
  });

  it("sends no price with the Booking, only what the server needs to price it", async () => {
    backend.on("POST /api/club/bookings", { status: 201, body: bookingBody() });
    renderInApp(<NewBooking search={TAMPERED} />);
    fireEvent.click(await screen.findByRole("radio", { name: "10:00" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Booking Terms/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Pay RM\s100\.00 Deposit$/ }));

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

  it("names a handed-off Service this Branch doesn't take online and leaves it out", async () => {
    renderInApp(<NewBooking search={{ vehicle: CIVIC, branch: "chr", services: ["window_film", "fine_polish"] }} />);
    expect(await screen.findByText("Cheras doesn't offer Window Film online, so it's left out.")).toBeTruthy();
    expect(checked("checkbox", "Fine Polish")).toBe(true);
    await waitFor(() =>
      expect(backend.callsTo("GET /api/club/booking/availability")[0]?.query.getAll("serviceIds")).toEqual([
        SERVICE.finePolish,
      ]),
    );
  });

  it("preselects nothing for a car that isn't in this Member's Garage", async () => {
    renderInApp(<NewBooking search={{ vehicle: "0193b6c0-0000-7000-8000-000000000999", branch: "chr" }} />);
    await screen.findByText("Pick a car and a Branch to see the Services and prices.");
    expect(checked("radio", /Honda Civic FE/)).toBe(false);
    expect(backend.callsTo("GET /api/club/booking/options")).toHaveLength(0);
  });
});
