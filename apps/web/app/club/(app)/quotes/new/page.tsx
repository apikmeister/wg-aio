import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { NewQuotationRequest } from "@/components/club/quotes/new-request";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("club.quotations"))("newTitle") };
}

export default function NewQuotationRequestPage() {
  return <NewQuotationRequest />;
}
