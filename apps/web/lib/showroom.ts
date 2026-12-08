import type { paths } from "@wg/contract/client";
import { api, dataOrThrow } from "@/lib/api/browser";
import type { Json } from "@/lib/club";

type Created<P extends keyof paths> = paths[P] extends {
  post: { responses: { 201: { content: { "application/json": infer B } } } };
}
  ? B
  : never;
type Sent<P extends keyof paths> = paths[P] extends {
  post: { requestBody?: { content: { "application/json": infer B } } };
}
  ? B
  : never;

export type AdminListing = Json<"/api/admin/showroom/listings", "get">["listings"][number];
export type ListingStatus = AdminListing["status"];
// what Sales may see of a buyer, found by phone; every find is audited
export const lookupBuyer = (phone: string) =>
  dataOrThrow(api.POST("/api/admin/showroom/buyer-lookup", { body: { phone } }));
export type SalesCustomer = Extract<Awaited<ReturnType<typeof lookupBuyer>>, { status: "found" }>["customer"];
export type SalePreview = Json<"/api/admin/showroom/sales/preview", "post">;
export type CarSaleRecorded = Created<"/api/admin/showroom/sales">;
export type CarSaleMethod = Sent<"/api/admin/showroom/sales">["payments"][number]["method"];
export type AdminEnquiry = Json<"/api/admin/showroom/enquiries", "get">["enquiries"][number];
export type MySale = Json<"/api/admin/showroom/my-sales", "get">["sales"][number];

export const CAR_SALE_METHODS = ["bank_transfer", "financing", "card"] as const satisfies readonly CarSaleMethod[];

export const LISTINGS_KEY = ["admin", "showroom", "listings"] as const;
export const ENQUIRIES_KEY = ["admin", "showroom", "enquiries"] as const;
export const MY_SALES_KEY = ["admin", "showroom", "my-sales"] as const;

// "2021 Mercedes-Benz C200 Avantgarde", the way the server titles a car
export const listingTitle = ({ vehicle: v }: Pick<AdminListing, "vehicle">) =>
  [v.year, v.make, v.model].filter(Boolean).join(" ");

export const isSellable = (status: ListingStatus) => status === "available" || status === "reserved";
