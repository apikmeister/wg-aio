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
