import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { HydrationBoundary } from "@tanstack/react-query";
import { WaitingForYou } from "@/components/admin/waiting";
import { BoardScreen } from "@/components/board/board-screen";
import { backendFor, requireMe } from "@/lib/server/backend";
import { boardFill, prefetched } from "@/lib/server/prefetch";

type Search = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("board") };
}

// the Board is a Branch Manager's landing page, so what waits on them comes first
export default async function BoardPage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams;
  const asked = { branch: one(search.branch), date: one(search.date) };
  // the board is read alongside who's asking, so it's in the page as it arrives
  const [me, state] = await Promise.all([
    requireMe("admin"),
    backendFor("admin").then((api) => prefetched(boardFill(api, asked))),
  ]);
  return (
    <HydrationBoundary state={state}>
      {me.staff?.role === "branch_manager" && <WaitingForYou />}
      <BoardScreen {...asked} viewer={me.id} />
    </HydrationBoundary>
  );
}
