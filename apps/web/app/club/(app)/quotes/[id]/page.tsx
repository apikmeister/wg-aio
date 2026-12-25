import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { QuotationDetail, QuotationNotFound } from "@/components/club/quotes/quotation-detail";
import { isUuid } from "@/lib/uuid";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("club.quotations"))("title") };
}

export default async function QuotationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return <QuotationNotFound />;
  return <QuotationDetail id={id} />;
}
