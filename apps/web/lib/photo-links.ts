import { useQueries } from "@tanstack/react-query";
import { api, dataOrThrow } from "@/lib/api/browser";

// a link lasts 5 minutes, so ask for a fresh one a minute before it runs out
const LINK_FRESH_MS = 4 * 60_000;

export const photoLinkQuery = (photoId: string) => ({
  queryKey: ["admin", "photo", photoId],
  queryFn: () => dataOrThrow(api.GET("/api/admin/photos/{photoId}/link", { params: { path: { photoId } } })),
  staleTime: LINK_FRESH_MS,
  refetchInterval: LINK_FRESH_MS,
});

// each photo with its link once it has one
export function usePhotoLinks<P extends { id: string }>(photos: P[]) {
  const links = useQueries({ queries: photos.map((p) => photoLinkQuery(p.id)) });
  return photos.flatMap((p, i) => {
    const link = links[i]?.data;
    return link ? [{ ...p, ...link }] : [];
  });
}
