import { CHERAS, CIVIC, KOTA_DAMANSARA, X5, myt } from "./club";
import { CATALOGUE_SERVICES } from "./public-site";

// made-up Quotation data shaped like the club and admin endpoints
const id = (n: number) => `0193b6c0-0000-7000-8000-${String(n).padStart(12, "0")}`;

export const REQUEST = id(1101);
export const OTHER_REQUEST = id(1102);
export const QUOTATION = id(1201);
export const QUOTATION_BOOKING = id(1301);
export const QUOTATION_CHECKOUT = id(1302);
export const PHOTO = [id(1401), id(1402)] as const;
export const CUSTOMER = id(1501);
export { CHERAS, CIVIC, KOTA_DAMANSARA, X5, myt };

// the catalogue's window film, as a request names it
const { id: filmId, code: filmCode, name: filmName } = CATALOGUE_SERVICES.find((s) => s.code === "window_film")!;
export const WINDOW_FILM = { id: filmId, code: filmCode, name: filmName };

export function summaryBody(over: Record<string, unknown> = {}) {
  return {
    id: QUOTATION,
    revision: 1,
    status: "issued",
    totalSen: 233333,
    expiresAt: myt("2026-12-26", "08:00"),
    ...over,
  };
}

export function requestBody(over: Record<string, unknown> = {}) {
  return {
    id: REQUEST,
    status: "quoted",
    branchId: CHERAS,
    vehicleId: CIVIC,
    coverage: "Full front PPF",
    service: null,
    createdAt: myt("2026-12-11", "15:20"),
    quotation: summaryBody(),
    ...over,
  };
}

// the total and Deposit are odd numbers no browser sum would land on
export function quotationBody(over: Record<string, unknown> = {}) {
  return {
    id: QUOTATION,
    requestId: REQUEST,
    branchId: CHERAS,
    revision: 1,
    replacesQuotationId: null,
    status: "issued",
    lines: [
      { id: id(1601), description: { en: "SunTek PPF, bonnet and bumper" }, serviceId: null, priceSen: 199900 },
      { id: id(1602), description: { en: "Headlights" }, serviceId: null, priceSen: 33433 },
    ],
    totalSen: 233333,
    depositSen: 70001,
    daysNeeded: 2,
    expiresAt: myt("2026-12-26", "08:00"),
    issuedBy: { displayName: "Farid (demo)" },
    bookingId: null as string | null,
    ...over,
  };
}

export function quotationStartsBody(over: Record<string, unknown> = {}) {
  return {
    date: "2026-12-12",
    daysNeeded: 2,
    starts: [
      { start: myt("2026-12-12", "10:00"), readyAt: myt("2026-12-13", "21:00") },
      { start: myt("2026-12-12", "13:30"), readyAt: myt("2026-12-14", "13:30") },
    ],
    totalSen: 233333,
    depositSen: 70001,
    holdMinutes: 15,
    ...over,
  };
}

export function quotationBookingBody(over: Record<string, unknown> = {}) {
  return {
    id: QUOTATION_BOOKING,
    code: "BK9F3R",
    kind: "quotation_work",
    status: "tentative",
    branchId: CHERAS,
    vehicleId: CIVIC,
    bay: { id: id(1303), code: "F1", type: "film" },
    start: myt("2026-12-12", "13:30"),
    readyAt: myt("2026-12-14", "13:30"),
    holdExpiresAt: myt("2026-12-12", "08:15"),
    totalSen: 233333,
    depositSen: 70001,
    checkoutId: QUOTATION_CHECKOUT,
    termsVersion: 3,
    ...over,
  };
}

export function inboxRequest(over: Record<string, unknown> = {}) {
  return {
    id: REQUEST,
    status: "open",
    branchId: CHERAS,
    coverage: "Full front PPF",
    service: null,
    createdAt: myt("2026-12-11", "15:20"),
    customer: { id: CUSTOMER, name: "Ahmad (demo)", phone: "+601100001001" },
    vehicle: { id: CIVIC, plate: "WXY 8812", make: "Honda", model: "Civic FE", sizeClass: "M" },
    photoIds: [...PHOTO],
    quotation: null,
    booking: null,
    ...over,
  };
}

export function visitStartsBody(over: Record<string, unknown> = {}) {
  return {
    date: "2026-12-12",
    durationMin: 30,
    hours: { opensAt: myt("2026-12-12", "10:00"), closesAt: myt("2026-12-12", "12:00") },
    starts: [
      { start: myt("2026-12-12", "10:00"), readyAt: myt("2026-12-12", "10:30") },
      { start: myt("2026-12-12", "11:00"), readyAt: myt("2026-12-12", "11:30") },
    ],
    ...over,
  };
}

export function visitBody(over: Record<string, unknown> = {}) {
  return {
    id: id(1701),
    code: "BK2V8N",
    kind: "inspection_visit",
    status: "confirmed",
    branchId: CHERAS,
    bay: { id: id(1702), code: "G1", type: "general" },
    start: myt("2026-12-12", "11:00"),
    readyAt: myt("2026-12-12", "11:30"),
    ...over,
  };
}
