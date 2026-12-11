"use client";

import { useQuery } from "@tanstack/react-query";
import { ADJUSTMENTS_KEY } from "@/lib/adjustments";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatCount } from "@/lib/format";
import { REFUNDS_KEY } from "@/lib/refunds";

// how many wait on the signed-in role; more when the server has another page
export type Waiting = { count: number; more: boolean };

const PAGE = 100;

const waitingOf = (items: { canApprove: boolean; canReject: boolean }[], nextCursor: string | null): Waiting => ({
  count: items.filter((i) => i.canApprove || i.canReject).length,
  more: nextCursor !== null,
});

export const waitingText = (w: Waiting, locale: string) => `${formatCount(w.count, locale)}${w.more ? "+" : ""}`;

// the open Refund and Adjustment Requests this role may decide, from the lists the Approvals screens use
export function useWaitingApprovals(enabled: boolean) {
  const refunds = useQuery({
    queryKey: [...REFUNDS_KEY, "waiting"],
    enabled,
    queryFn: async () => {
      const page = await dataOrThrow(
        api.GET("/api/admin/refund-requests", { params: { query: { status: "open", limit: PAGE } } }),
      );
      return waitingOf(page.refunds, page.nextCursor);
    },
  });
  const adjustments = useQuery({
    queryKey: [...ADJUSTMENTS_KEY, "waiting"],
    enabled,
    queryFn: async () => {
      const page = await dataOrThrow(
        api.GET("/api/admin/adjustments", { params: { query: { status: "pending", limit: PAGE } } }),
      );
      return waitingOf(page.adjustments, page.nextCursor);
    },
  });
  return { refunds: refunds.data, adjustments: adjustments.data };
}
