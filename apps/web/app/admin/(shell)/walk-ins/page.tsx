import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { WalkInScreen } from "@/components/walk-ins/walk-in-screen";

type Search = Record<string, string | string[] | undefined>;

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("walkIns"))("title") };
}

export default async function WalkInsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { branch } = await searchParams;
  return <WalkInScreen branch={typeof branch === "string" ? branch : undefined} />;
}
