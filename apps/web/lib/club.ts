import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { paths } from "@wg/contract/client";
import { api, dataOrThrow } from "@/lib/api/browser";
import { isLocale } from "@/lib/prefs";

export type Json<P extends keyof paths, M extends keyof paths[P]> = paths[P][M] extends {
  responses: { 200: { content: { "application/json": infer B } } };
}
  ? B
  : never;

export type Created<P extends keyof paths> = paths[P] extends {
  post: { responses: { 201: { content: { "application/json": infer B } } } };
}
  ? B
  : never;

export type Sent<P extends keyof paths> = paths[P] extends {
  post: { requestBody?: { content: { "application/json": infer B } } };
}
  ? B
  : never;

export type ClubHome = Json<"/api/club/home", "get">;
export type GarageVehicle = ClubHome["vehicles"][number];
export type OwnedVehicle = Extract<GarageVehicle, { ownership: "owned" }>;
export type VehicleDetail = Json<"/api/club/vehicles/{vehicleId}", "get">;
export type OwnedVehicleDetail = Extract<VehicleDetail, { ownership: "owned" }>;
export type GarageJob = OwnedVehicleDetail["jobs"][number];
export type UpcomingVisit = ClubHome["visits"][number];
export type HomeJob = ClubHome["jobs"][number];
export type ClubBranch = Json<"/api/club/branches", "get">["branches"][number];
export type BookingOptions = Json<"/api/club/booking/options", "get">;
export type BookableService = BookingOptions["services"][number];
export type Availability = Json<"/api/club/booking/availability", "get">;
export type Checkout = Json<"/api/club/checkouts/{id}", "get">;
export type OnlineMethod = Checkout["methods"][number];
export type ClubPoints = Json<"/api/club/points", "get">;
export type ClubTier = Json<"/api/club/tier", "get">;
export type ClubRewards = Json<"/api/club/rewards", "get">;
export type ClubReward = ClubRewards["rewards"][number];
// the generated type drops the null from name, so it's put back here
export type ClubVoucher = Omit<Json<"/api/club/vouchers", "get">["vouchers"][number], "name"> & {
  name: Named | null;
};

export type Named = { en: string; ms?: string | undefined; "zh-CN"?: string | undefined };

// Owner-edited text in the reader's language, English when it isn't there
export const localName = (text: Named, locale: string) => (isLocale(locale) ? text[locale] : undefined) ?? text.en;

export const HOME_KEY = ["club", "home"] as const;
export const GARAGE_KEY = ["club", "vehicles"] as const;
export const TIER_KEY = ["club", "tier"] as const;
export const REWARDS_KEY = ["club", "rewards"] as const;
export const VOUCHERS_KEY = ["club", "vouchers"] as const;

export const useClubHome = () =>
  useQuery({
    queryKey: HOME_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/club/home")),
    // staff check cars in and move them along, so Home asks again on every visit and while a car is in
    staleTime: 0,
    refetchInterval: (query) => (query.state.data?.jobs.length ? 10_000 : false),
  });

export const useTier = () => useQuery({ queryKey: TIER_KEY, queryFn: () => dataOrThrow(api.GET("/api/club/tier")) });

// Bookings are WG Detailing's, and the booking reads don't name the Company
export const DETAILING_COMPANY: ClubVoucher["company"]["code"] = "wg_detailing";
export const NOTIFICATIONS_KEY = ["club", "notifications"] as const;

// Home refreshes too, since reading a claim's notification puts its card away
export function useReadNotification() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      dataOrThrow(api.POST("/api/club/notifications/{id}/read", { params: { path: { id } } })),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY }),
        queryClient.invalidateQueries({ queryKey: HOME_KEY }),
      ]),
  });
}
export const REFERRAL_KEY = ["club", "referral"] as const;
export const CLUB_PROFILE_KEY = ["club", "profile"] as const;

export type NotificationPage = Json<"/api/club/notifications", "get">;
export type ClubNotification = NotificationPage["notifications"][number];
export type ClubReferral = Json<"/api/club/referral", "get">;
export type ClubProfile = Json<"/api/club/profile", "get">;

export const isOwned = (v: GarageVehicle): v is OwnedVehicle => v.ownership === "owned";

export const vehicleName = (v: { make: string | null; model: string | null; plate: string | null }) =>
  [v.make, v.model].filter(Boolean).join(" ") || v.plate || "";

type Again = {
  vehicle: string;
  branch: string;
  serviceCodes: string[];
  // the film a Quotation priced; it can't be booked, only asked for
  quotedCode: string | null;
};

export function againHref({ vehicle, branch, serviceCodes, quotedCode }: Again) {
  const query = new URLSearchParams({ vehicle, branch });
  if (quotedCode) query.set("service", quotedCode);
  else if (serviceCodes.length > 0) query.set("services", serviceCodes.join(","));
  return `${quotedCode ? "/quotes/new" : "/book"}?${query}`;
}
