import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { BoardScreen } from "@/components/board/board-screen";
import { requireMe } from "@/lib/server/backend";

type Search = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("board") };
}

export default async function BoardPage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams;
  const me = await requireMe("admin");
  return <BoardScreen branch={one(search.branch)} date={one(search.date)} viewer={me.id} />;
}
