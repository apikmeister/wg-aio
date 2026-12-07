import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { MyQuotes } from "@/components/club/quotes/my-quotes";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("club.quotes"))("title") };
}

export default function QuotesPage() {
  return <MyQuotes />;
}
