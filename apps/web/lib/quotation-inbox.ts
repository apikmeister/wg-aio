import type { paths } from "@wg/contract/client";
import { formatPhone } from "@/lib/phone";

// what staff see in a Branch's Quotations inbox
type Inbox = paths["/api/admin/quotation-requests"]["get"]["responses"][200]["content"]["application/json"];

export type InboxRequest = Inbox["requests"][number];
export type InboxQuotation = NonNullable<InboxRequest["quotation"]>;

// the request's own status until it has a Quotation, then the Quotation's
export type InboxStatus = InboxRequest["status"] | InboxQuotation["status"];

export const inboxStatus = (r: InboxRequest): InboxStatus => r.quotation?.status ?? r.status;

export const inboxKey = (branchId: string) => ["admin", "quotation-requests", branchId] as const;

const squash = (text: string) => text.toLowerCase().replace(/[\s-]/g, "");

// a name, phone, plate or car, however it's spaced
export function matchesRequest({ customer, vehicle }: InboxRequest, typed: string) {
  const q = squash(typed);
  return [
    customer.name,
    customer.phone,
    formatPhone(customer.phone),
    vehicle.plate,
    [vehicle.make, vehicle.model].filter(Boolean).join(" "),
  ].some((text) => text && squash(text).includes(q));
}
