import { localName } from "@/lib/club";
import type { Json } from "@/lib/club";
import { NEW_ARRIVAL_DAYS, PRICE_CUT_DAYS, SIZE_CLASSES } from "@wg/contract/client";
import type { SizeClass } from "@/lib/handoff";

export type PublicCatalogue = Json<"/api/public/catalogue", "get">;
export type CatalogueService = PublicCatalogue["services"][number];
export type PublicBranches = Json<"/api/public/branches", "get">;
export type PublicBranch = PublicBranches["branches"][number];
export type PublicListings = Json<"/api/public/listings", "get">;
export type PublicListing = PublicListings["listings"][number];
export type ClockNow = Json<"/api/public/clock", "get">;
export type PublicPoints = Json<"/api/public/points", "get">;
export type PublicBookingTerms = Json<"/api/public/booking-terms", "get">;

// a public data set as the page read it: the data, or the problem the backend sent
export type Loaded<T> = { data: T; problem?: undefined } | { data?: undefined; problem: unknown };

export const CARS_HREF = "/cars";

// the cars for sale have their own page; the rest are sections of the home page
export const HOME_SECTIONS = [
  ["#prices", "prices"],
  [CARS_HREF, "cars"],
  ["#branches", "branches"],
] as const;

export const sectionHref = (target: string, page: "/" | "") => (target.startsWith("#") ? `${page}${target}` : target);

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

// each card keeps its own swirl level
export type Choice = { step: StepId | null; polish: Partial<Record<StepId, Polish>>; extras: Extra[] };
export const NO_CHOICE: Choice = { step: null, polish: {}, extras: [] };
export const polishOf = (choice: Choice, step: StepId): Polish => choice.polish[step] ?? "basic_polish";

// a Service's list price for one size, as the catalogue gives it
export const priceOf = (services: CatalogueService[], code: string, size: SizeClass) =>
  services.find((s) => s.code === code)?.rates.find((r) => r.sizeClass === size)?.priceSen;

const priced = (services: CatalogueService[], codes: string[], size: SizeClass) =>
  codes.every((code) => priceOf(services, code, size) !== undefined);

const polishesFor = (step: Step) => (step.swirls ? POLISHES : POLISHES.slice(0, 1));

// a step is offered only when every Service it could store has a price
export const stepOffered = (services: CatalogueService[], step: Step, size: SizeClass) =>
  polishesFor(step).every((polish) => priced(services, step.codes(polish), size));

export const extraOffered = (services: CatalogueService[], code: Extra, size: SizeClass) =>
  priced(services, [code], size);

// a tile the visitor picked, and the Service codes it stands for
export type TilePick =
  { kind: "step"; id: StepId; polish: Polish | null; codes: string[] } | { kind: "extra"; id: Extra; codes: string[] };

// what a choice stands for, leaving out anything this size can't be priced for
export function pickedTiles(services: CatalogueService[], choice: Choice, size: SizeClass): TilePick[] {
  const step = LADDER.find((s) => s.id === choice.step);
  const tiles: TilePick[] = [];
  if (step && stepOffered(services, step, size)) {
    const polish = polishOf(choice, step.id);
    tiles.push({ kind: "step", id: step.id, polish: step.swirls ? polish : null, codes: step.codes(polish) });
  }
  for (const code of choice.extras) {
    if (extraOffered(services, code, size)) tiles.push({ kind: "extra", id: code, codes: [code] });
  }
  return tiles;
}

export const withoutTile = (choice: Choice, tile: TilePick): Choice =>
  tile.kind === "step" ? { ...choice, step: null } : { ...choice, extras: choice.extras.filter((e) => e !== tile.id) };

// display only: the server prices the Booking again in WG Club
export const listTotal = (services: CatalogueService[], codes: string[], size: SizeClass) =>
  codes.reduce((sum, code) => sum + (priceOf(services, code, size) ?? 0), 0);

const lowest = (prices: number[]) => (prices.length > 0 ? Math.min(...prices) : null);

// before a size is picked: the lowest these come to at any one size
export const totalFrom = (services: CatalogueService[], codes: string[]) =>
  lowest(SIZE_CLASSES.filter((size) => priced(services, codes, size)).map((s) => listTotal(services, codes, s))) ?? 0;

export const stepFrom = (services: CatalogueService[], step: Step) =>
  lowest(
    SIZE_CLASSES.filter((size) => stepOffered(services, step, size)).flatMap((size) =>
      polishesFor(step).map((polish) => listTotal(services, step.codes(polish), size)),
    ),
  );
// a list-priced Service by its cheapest size, one priced by Quotation by the server's own "from" price
const lowestPrice = (services: CatalogueService[]) =>
  lowest(services.flatMap((s) => (s.pricing === "quotation" ? (s.fromSen ?? []) : s.rates.map((r) => r.priceSen))));

export const insideFrom = (services: CatalogueService[]) =>
  lowestPrice(services.filter((s) => INSIDE.some((code) => code === s.code)));
export const quotationServices = (services: CatalogueService[]) => services.filter((s) => s.pricing === "quotation");
export const filmFrom = (services: CatalogueService[]) => lowestPrice(quotationServices(services));

// a Service's name in this language by its code, if the catalogue has it
export const serviceName = (services: CatalogueService[] | undefined, code: string, locale: string) => {
  const found = services?.find((s) => s.code === code);
  return found && localName(found.name, locale);
};

// referral: the code a friend's link brought this visitor with
export type ClubLink = { origin: string; demo: boolean; referral?: string | null };
export type HandoffTo = { size: SizeClass | null; codes: string[] } | { quotation: string } | "referral";

export const CAR_STATUSES = ["available", "reserved", "sold", "all"] as const;
export const PRICE_BANDS = ["under100", "100to200", "over200"] as const;
export const CAR_SORTS = ["priceLow", "priceHigh", "newest", "mileage"] as const;
export type CarStatus = (typeof CAR_STATUSES)[number];
export type PriceBand = (typeof PRICE_BANDS)[number];
export type CarSort = (typeof CAR_SORTS)[number];
export type CarFilters = {
  status: CarStatus;
  make: string | null;
  body: PublicListing["body"] | null;
  price: PriceBand | null;
  sort: CarSort;
};
export const NO_FILTERS: CarFilters = { status: "available", make: null, body: null, price: null, sort: "priceLow" };

const RM_100K = 10_000_000;
const inBand = (sen: number, band: PriceBand) =>
  band === "under100" ? sen < RM_100K : band === "100to200" ? sen >= RM_100K && sen <= 2 * RM_100K : sen > 2 * RM_100K;

const SORTERS: Record<CarSort, (a: PublicListing, b: PublicListing) => number> = {
  priceLow: (a, b) => a.priceSen - b.priceSen,
  priceHigh: (a, b) => b.priceSen - a.priceSen,
  newest: (a, b) => (b.listedAt ?? "").localeCompare(a.listedAt ?? "") || a.priceSen - b.priceSen,
  mileage: (a, b) => a.mileageKm - b.mileageKm,
};

export function filterCars(cars: PublicListing[], f: CarFilters) {
  return cars
    .filter(
      (c) =>
        (f.status === "all" || c.status === f.status) &&
        (!f.make || c.make === f.make) &&
        (!f.body || c.body === f.body) &&
        (!f.price || inBand(c.priceSen, f.price)),
    )
    .sort(SORTERS[f.sort]);
}

const oneOf = <T extends string>(list: readonly T[], value: string | null) => list.find((v) => v === value) ?? null;

// the filters live in the link, so a filtered list can be shared
export function filtersFrom(params: URLSearchParams, bodies: readonly PublicListing["body"][]): CarFilters {
  return {
    status: oneOf(CAR_STATUSES, params.get("status")) ?? NO_FILTERS.status,
    make: params.get("make") || null,
    body: oneOf(bodies, params.get("body")),
    price: oneOf(PRICE_BANDS, params.get("price")),
    sort: oneOf(CAR_SORTS, params.get("sort")) ?? NO_FILTERS.sort,
  };
}

export function filtersQuery(f: CarFilters) {
  const params = new URLSearchParams();
  for (const key of ["status", "make", "body", "price", "sort"] as const) {
    const value = f[key];
    if (value && value !== NO_FILTERS[key]) params.set(key, value);
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

const DAY_MS = 24 * 60 * 60 * 1000;
const within = (iso: string | null, days: number, now: string) => {
  if (iso === null) return false;
  const age = Date.parse(now) - Date.parse(iso);
  return age >= 0 && age < days * DAY_MS;
};

export type CarBadge = "priceDrop" | "new";

// only a car still for sale gets one, and a recent price drop beats being new; now is the Demo Clock's
export function carBadge(car: PublicListing, now: string | null): CarBadge | null {
  if (!now || car.status !== "available") return null;
  if (car.wasPriceSen !== null && car.wasPriceSen > car.priceSen && within(car.priceCutAt, PRICE_CUT_DAYS, now)) {
    return "priceDrop";
  }
  return within(car.listedAt, NEW_ARRIVAL_DAYS, now) ? "new" : null;
}

export const wasPriceSen = (car: PublicListing, now: string | null) =>
  carBadge(car, now) === "priceDrop" ? car.wasPriceSen : null;

const PRICE_REACH = 1.5;

// other cars still for sale: ones about as dear, the same body first, then the rest by nearest price
export function similarCars(cars: PublicListing[], car: PublicListing, count = 4) {
  return cars
    .filter((c) => c.id !== car.id && c.status === "available")
    .map((c) => {
      const near = Math.max(c.priceSen, car.priceSen) <= PRICE_REACH * Math.min(c.priceSen, car.priceSen);
      return { c, tier: near ? (c.body === car.body ? 0 : 1) : 2, gap: Math.abs(c.priceSen - car.priceSen) };
    })
    .sort((a, b) => a.tier - b.tier || a.gap - b.gap)
    .slice(0, count)
    .map(({ c }) => c);
}

export const SAVED_HREF = "/cars/saved";
export const clockNow = (clock: Loaded<ClockNow>) => clock.data?.now ?? null;

// a car's own page on the public site; with the site's origin, the whole link to share
export const listingHref = (id: string) => `/cars/${id}`;
export const listingLink = (rootOrigin: string, id: string) => new URL(listingHref(id), rootOrigin).toString();

// what WG Club needs to preselect; no price ever goes in the link, and an untouched size isn't sent
export function handoffHref({ origin, demo, referral }: ClubLink, to: HandoffTo) {
  const url = new URL(to === "referral" ? "/referral" : "quotation" in to ? "/quotes/new" : "/book", origin);
  if (to === "referral") {
    // the page shows whose code they joined with
  } else if ("quotation" in to) {
    url.searchParams.set("service", to.quotation);
  } else {
    if (to.size) url.searchParams.set("size", to.size);
    if (to.codes.length > 0) url.searchParams.set("services", to.codes.join(","));
  }
  if (referral) url.searchParams.set("ref", referral);
  // in Demo Mode access is per site, so /to-club takes the visitor's along
  return demo ? `/to-club?${new URLSearchParams({ next: `${url.pathname}${url.search}` })}` : url.toString();
}
