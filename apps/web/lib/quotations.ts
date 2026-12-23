import type { paths } from "@wg/contract/client";
import { localName } from "@/lib/club";
import type { Named } from "@/lib/club";

// what a Member sees of their Quotation Requests and Quotations
type Club = paths["/api/club/quotation-requests"]["get"]["responses"][200]["content"]["application/json"];

export type ClubQuotationRequest = Club["requests"][number];
export type Quotation = paths["/api/club/quotations/{id}"]["get"]["responses"][200]["content"]["application/json"];

export const QUOTATIONS_KEY = ["club", "quotations"] as const;
export const quotationKey = (id: string | undefined) => ["club", "quotation", id] as const;
export const QUOTATION_STARTS_KEY = ["club", "quotation-starts"] as const;

// "Window Film · Windscreen only"; older requests have no Service
export const coverageLine = (r: { coverage: string; service: { name: Named } | null }, locale: string) =>
  r.service ? `${localName(r.service.name, locale)} · ${r.coverage}` : r.coverage;

export type MemberQuotationState =
  "waiting" | "inspection" | "issued" | "revised" | "accepted" | "declined" | "expired" | "closed";

// the one word a Member sees for where their request stands, read off the server's statuses
export function memberQuotationState(
  r: Pick<ClubQuotationRequest, "status"> & { quotation: Pick<Quotation, "status" | "revision"> | null },
): MemberQuotationState {
  const q = r.quotation;
  if (!q) {
    if (r.status === "inspection_booked") return "inspection";
    return r.status === "closed" ? "closed" : "waiting";
  }
  if (q.status === "issued") return q.revision > 1 ? "revised" : "issued";
  if (q.status === "replaced") return "revised";
  return q.status;
}
