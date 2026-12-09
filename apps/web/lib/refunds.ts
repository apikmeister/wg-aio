import type { Json } from "@/lib/club";

export type RefundRequest = Json<"/api/admin/refund-requests", "get">["refunds"][number];

export const REFUNDS_KEY = ["admin", "refund-requests"] as const;
