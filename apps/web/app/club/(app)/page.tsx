import { HydrationBoundary } from "@tanstack/react-query";
import { MemberHome } from "@/components/club/home";
import { backendFor } from "@/lib/server/backend";
import { clubHomeFill, prefetched } from "@/lib/server/prefetch";

export default async function MemberHomePage() {
  const state = await prefetched(clubHomeFill(await backendFor("club")));
  return (
    <HydrationBoundary state={state}>
      <MemberHome />
    </HydrationBoundary>
  );
}
