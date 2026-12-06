import type { paths } from "@wg/contract/client";
import { INTL_LOCALE } from "@/lib/locale";
import { isLocale } from "@/lib/prefs";

type Json<P extends keyof paths, M extends keyof paths[P]> = paths[P][M] extends {
  responses: { 200: { content: { "application/json": infer B } } };
}
  ? B
  : never;

export type ClubHome = Json<"/api/club/home", "get">;
export type GarageVehicle = ClubHome["vehicles"][number];
export type OwnedVehicle = Extract<GarageVehicle, { ownership: "owned" }>;
export type NextVisit = NonNullable<ClubHome["nextVisit"]>;
export type ClubBranch = Json<"/api/club/branches", "get">["branches"][number];
export type BookingOptions = Json<"/api/club/booking/options", "get">;
export type BookableService = BookingOptions["services"][number];
export type Availability = Json<"/api/club/booking/availability", "get">;
export type Checkout = Json<"/api/club/checkouts/{id}", "get">;
export type OnlineMethod = Checkout["methods"][number];

type Named = { en: string; ms?: string | undefined; "zh-CN"?: string | undefined };

// Owner-edited text in the reader's language, English when it isn't there
export const localName = (text: Named, locale: string) => (isLocale(locale) ? text[locale] : undefined) ?? text.en;

export const isOwned = (v: GarageVehicle): v is OwnedVehicle => v.ownership === "owned";

export const carName = (v: { make: string | null; model: string | null; plate: string | null }) =>
  [v.make, v.model].filter(Boolean).join(" ") || v.plate || "";

// a calendar date from the backend, e.g. a Warranty's last day
export const formatDate = (day: string, locale: string) =>
  new Intl.DateTimeFormat(INTL_LOCALE[locale] ?? "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
