import { api, dataOrThrow } from "@/lib/api/browser";

export const fetchProfile = (id: string) =>
  dataOrThrow(api.GET("/api/admin/customers/{id}", { params: { path: { id } } }));

export type CustomerProfile = Awaited<ReturnType<typeof fetchProfile>>;

export const customerKey = (id: string) => ["admin", "customers", id] as const;
