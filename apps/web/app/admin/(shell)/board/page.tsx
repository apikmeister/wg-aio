import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { WaitingForYou } from "@/components/admin/waiting";
import { BoardScreen } from "@/components/board/board-screen";
import { requireMe } from "@/lib/server/backend";

type Search = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("board") };
}

// the Board is a Branch Manager's landing page, so what waits on them comes first
export default async function BoardPage({ searchParams }: { searchParams: Promise<Search> }) {
  const [search, me] = await Promise.all([searchParams, requireMe("admin")]);
  return (
    <>
      {me.staff?.role === "branch_manager" && <WaitingForYou />}
      <BoardScreen branch={one(search.branch)} date={one(search.date)} viewer={me.id} />
    </>
  );
}
