import { useMutation } from "@tanstack/react-query";
import type { paths } from "@wg/contract/client";
import { api, dataOrThrow } from "@/lib/api/browser";

export type FoundCustomer =
  paths["/api/admin/booking/customer-lookup"]["post"]["responses"][200]["content"]["application/json"];

// a POST, so the phone stays out of URLs; the server records each find
export function useCustomerLookup(branchId: string, onFound?: (found: FoundCustomer) => void) {
  return useMutation({
    mutationFn: (phone: string) =>
      dataOrThrow(api.POST("/api/admin/booking/customer-lookup", { body: { branchId, phone } })),
    ...(onFound ? { onSuccess: onFound } : {}),
  });
}
