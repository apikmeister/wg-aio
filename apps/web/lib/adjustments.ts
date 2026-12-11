import type { Json } from "@/lib/club";

export type Adjustment = Json<"/api/admin/adjustments", "get">["adjustments"][number];

export const ADJUSTMENTS_KEY = ["admin", "adjustments"] as const;
