import { listingTitle } from "@/lib/showroom";
import type { AdminListing } from "@/lib/showroom";

export const LISTING_SORTS = ["cheapest", "dearest", "longest", "newest"] as const;
export type ListingSort = (typeof LISTING_SORTS)[number];

// drafts and sold cars aren't on the site, so they come last when sorting by days
const byDays = (days: (d: number) => number) => (a: AdminListing, b: AdminListing) =>
  a.daysListed === null || b.daysListed === null
    ? Number(a.daysListed === null) - Number(b.daysListed === null)
    : days(a.daysListed) - days(b.daysListed);

export const LISTING_ORDER: Record<ListingSort, (a: AdminListing, b: AdminListing) => number> = {
  cheapest: (a, b) => a.priceSen - b.priceSen,
  dearest: (a, b) => b.priceSen - a.priceSen,
  longest: byDays((d) => -d),
  newest: byDays((d) => d),
};

// every word typed, in any order: "honda 2022 grey"
export function matchesListing(listing: AdminListing, typed: string) {
  const text = `${listingTitle(listing)} ${listing.vehicle.colour ?? ""}`.toLowerCase();
  return typed
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}
