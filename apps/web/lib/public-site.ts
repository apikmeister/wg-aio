import { SIZE_CLASSES } from "@wg/contract/client";
import type { Json } from "@/lib/club";

export type PublicCatalogue = Json<"/api/public/catalogue", "get">;
export type CatalogueService = PublicCatalogue["services"][number];
export type PublicBranches = Json<"/api/public/branches", "get">;
export type PublicBranch = PublicBranches["branches"][number];
export type PublicListings = Json<"/api/public/listings", "get">;
export type PublicListing = PublicListings["listings"][number];
export type ClockNow = Json<"/api/public/clock", "get">;

// a public data set as the page read it: the data, or the problem the backend sent
export type Loaded<T> = { data: T; problem?: undefined } | { data?: undefined; problem: unknown };

export type SizeClass = (typeof SIZE_CLASSES)[number];
export const SIZES = SIZE_CLASSES;

// the Outside ladder: the names are the site's own labels, the codes are the Services a Booking stores
export type StepId = "wash" | "seal" | "polish" | "ceramic";
export type Polish = "basic_polish" | "fine_polish";
export const POLISHES: readonly Polish[] = ["basic_polish", "fine_polish"];

export type Step = { id: StepId; shine: number; swirls: boolean; codes: (polish: Polish) => string[] };

// the Add-on rules live in the steps: sealant only with a wash, ceramic only with a polish
export const LADDER: readonly Step[] = [
  { id: "wash", shine: 1, swirls: false, codes: () => ["premium_car_wash"] },
  { id: "seal", shine: 2, swirls: false, codes: () => ["premium_car_wash", "hydro_sealant"] },
  { id: "polish", shine: 3, swirls: true, codes: (polish) => [polish] },
  { id: "ceramic", shine: 4, swirls: true, codes: (polish) => [polish, "ceramic_coating"] },
];

export const INSIDE = ["sanitising", "dashboard_trim_carpet", "leather_cleaning", "fabric_cleaning"] as const;
export const FIXES = ["headlight_restoration", "glass_watermark"] as const;
export type Extra = (typeof INSIDE)[number] | (typeof FIXES)[number];

export type Choice = { step: StepId | null; polish: Polish; extras: Extra[] };
export const NO_CHOICE: Choice = { step: null, polish: "basic_polish", extras: [] };

// a Service's list price for one size, as the catalogue gives it
export const priceOf = (services: CatalogueService[], code: string, size: SizeClass) =>
  services.find((s) => s.code === code)?.rates.find((r) => r.sizeClass === size)?.priceSen;

const priced = (services: CatalogueService[], codes: string[], size: SizeClass) =>
  codes.every((code) => priceOf(services, code, size) !== undefined);

// a step is offered only when every Service it could store has a price
export const stepOffered = (services: CatalogueService[], step: Step, size: SizeClass) =>
  (step.swirls ? POLISHES : POLISHES.slice(0, 1)).every((polish) => priced(services, step.codes(polish), size));

export const extraOffered = (services: CatalogueService[], code: Extra, size: SizeClass) =>
  priced(services, [code], size);

// the Service codes a choice stands for, leaving out anything this size can't be priced for
export function chosenCodes(services: CatalogueService[], choice: Choice, size: SizeClass) {
  const step = LADDER.find((s) => s.id === choice.step);
  const fromStep = step && stepOffered(services, step, size) ? step.codes(choice.polish) : [];
  return [...fromStep, ...choice.extras.filter((code) => extraOffered(services, code, size))];
}

// display only: the server prices the Booking again in WG Club
export const listTotal = (services: CatalogueService[], codes: string[], size: SizeClass) =>
  codes.reduce((sum, code) => sum + (priceOf(services, code, size) ?? 0), 0);

// what WG Club needs to preselect the Booking; no price ever goes in the link
export function handoffHref(clubOrigin: string, size: SizeClass, codes: string[]) {
  const url = new URL("/book", clubOrigin);
  if (codes.length > 0) {
    url.searchParams.set("size", size);
    url.searchParams.set("services", codes.join(","));
  }
  return url.toString();
}
