import { useQuery } from "@tanstack/react-query";
import { api, dataOrThrow } from "@/lib/api/browser";

// the public price list, read in the browser; Service names come from here before and after sign-in
export function usePublicCatalogue() {
  return useQuery({
    queryKey: ["public", "catalogue"],
    queryFn: () => dataOrThrow(api.GET("/api/public/catalogue")),
  });
}
