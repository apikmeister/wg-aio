import type { paths } from "@wg/contract/client";

// what staff see in a Branch's Quotations inbox
type Inbox = paths["/api/admin/quotation-requests"]["get"]["responses"][200]["content"]["application/json"];

export type InboxRequest = Inbox["requests"][number];
export type InboxQuotation = NonNullable<InboxRequest["quotation"]>;

// the request's own status until it has a Quotation, then the Quotation's
export type InboxStatus = InboxRequest["status"] | InboxQuotation["status"];

export const inboxStatus = (r: InboxRequest): InboxStatus => r.quotation?.status ?? r.status;

export const inboxKey = (branchId: string) => ["admin", "quotation-requests", branchId] as const;
