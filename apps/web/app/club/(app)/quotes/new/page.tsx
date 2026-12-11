import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { NewQuotationRequest } from "@/components/club/quotes/new-request";
import type { SearchParams } from "@/lib/handoff";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("club.quotations"))("newTitle") };
}

export default async function NewQuotationRequestPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return <NewQuotationRequest search={await searchParams} />;
}
