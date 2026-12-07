import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { NewQuoteRequest } from "@/components/club/quotes/new-request";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("club.quotes"))("newTitle") };
}

export default function NewQuotePage() {
  return <NewQuoteRequest />;
}
