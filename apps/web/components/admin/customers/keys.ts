import { api, dataOrThrow } from "@/lib/api/browser";

export const fetchProfile = (id: string) =>
  dataOrThrow(api.GET("/api/admin/customers/{id}", { params: { path: { id } } }));

export type CustomerProfile = Awaited<ReturnType<typeof fetchProfile>>;

export const customerKey = (id: string) => ["admin", "customers", id] as const;

export const SEARCH_KEY = ["admin", "customers", "search"] as const;

export const mergePreviewKey = (survivorId: string, otherId: string) =>
  ["admin", "customers", "merge-preview", survivorId, otherId] as const;

export const fetchOlderJobs = (id: string, cursor: string) =>
  dataOrThrow(api.GET("/api/admin/customers/{id}/jobs", { params: { path: { id }, query: { cursor } } }));

export const fetchOlderVouchers = (id: string, cursor: string) =>
  dataOrThrow(api.GET("/api/admin/customers/{id}/vouchers/past", { params: { path: { id }, query: { cursor } } }));
