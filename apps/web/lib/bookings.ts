import type { paths } from "@wg/contract/client";
import { api, dataOrThrow } from "@/lib/api/browser";
import type { Json } from "@/lib/club";

export type BookingSite = "club" | "admin";
export type BookingDetail = Json<"/api/club/bookings/{id}", "get">;
export type AdminBookingDetail = Json<"/api/admin/bookings/{id}", "get">;
export type AnyBookingDetail = BookingDetail | AdminBookingDetail;
export type CancelPreview = Json<"/api/club/bookings/{id}/cancel-preview", "get">;
export type RescheduleStarts = Json<"/api/club/bookings/{id}/availability", "get">;
export type StaffCustomer = Json<"/api/admin/booking/customer-lookup", "post">;
export type DepositChoice = NonNullable<
  paths["/api/admin/bookings/{id}/deposit"]["post"]["requestBody"]
>["content"]["application/json"];
export type CounterMethod = Extract<DepositChoice, { via: "counter" }>["method"];

export const COUNTER_METHODS = ["duitnow_qr", "debit_card", "credit_card"] as const satisfies readonly CounterMethod[];

// staff read refusals in their own words; the Member's say to contact the Branch
export const problemWords = (site: BookingSite) => (site === "club" ? "bookingDetail" : "bookingDetail.staff");

export const isStaffView = (b: AnyBookingDetail): b is AdminBookingDetail => "customer" in b;

export const bookingKey = (site: BookingSite, id: string) => ["booking", site, id] as const;
export const bookingStartsKey = (site: BookingSite, id: string) => ["booking-starts", site, id] as const;
export const cancelPreviewKey = (site: BookingSite, id: string) => ["booking-cancel-preview", site, id] as const;

type Calls = {
  detail: (id: string) => Promise<AnyBookingDetail>;
  starts: (id: string, date: string) => Promise<RescheduleStarts>;
  preview: (id: string) => Promise<CancelPreview>;
  reschedule: (id: string, start: string) => Promise<AnyBookingDetail>;
  cancel: (id: string) => Promise<AnyBookingDetail>;
};

const byId = (id: string) => ({ params: { path: { id } } });

// the Member's and the staff's routes take and give the same shapes; staff get a few more fields
export const BOOKING_CALLS: Record<BookingSite, Calls> = {
  club: {
    detail: (id) => dataOrThrow(api.GET("/api/club/bookings/{id}", byId(id))),
    starts: (id, date) =>
      dataOrThrow(api.GET("/api/club/bookings/{id}/availability", { params: { path: { id }, query: { date } } })),
    preview: (id) => dataOrThrow(api.GET("/api/club/bookings/{id}/cancel-preview", byId(id))),
    reschedule: (id, start) =>
      dataOrThrow(api.POST("/api/club/bookings/{id}/reschedule", { ...byId(id), body: { start } })),
    cancel: (id) => dataOrThrow(api.POST("/api/club/bookings/{id}/cancel", byId(id))),
  },
  admin: {
    detail: (id) => dataOrThrow(api.GET("/api/admin/bookings/{id}", byId(id))),
    starts: (id, date) =>
      dataOrThrow(api.GET("/api/admin/bookings/{id}/availability", { params: { path: { id }, query: { date } } })),
    preview: (id) => dataOrThrow(api.GET("/api/admin/bookings/{id}/cancel-preview", byId(id))),
    reschedule: (id, start) =>
      dataOrThrow(api.POST("/api/admin/bookings/{id}/reschedule", { ...byId(id), body: { start } })),
    cancel: (id) => dataOrThrow(api.POST("/api/admin/bookings/{id}/cancel", byId(id))),
  },
};

// a held staff-made Booking: the payment link again, or the Deposit taken at the counter
export const takeDeposit = (id: string, body: DepositChoice) =>
  dataOrThrow(api.POST("/api/admin/bookings/{id}/deposit", { ...byId(id), body }));
