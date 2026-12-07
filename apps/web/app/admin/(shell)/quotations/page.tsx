import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { QuotationsScreen } from "@/components/admin/quotations/quotations-screen";

type Search = Record<string, string | string[] | undefined>;

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("quotations"))("title") };
}

export default async function QuotationsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { branch } = await searchParams;
  return <QuotationsScreen branch={typeof branch === "string" ? branch : undefined} />;
}
