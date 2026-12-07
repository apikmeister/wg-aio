import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { MyQuotations } from "@/components/club/quotes/my-quotations";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("club.quotations"))("title") };
}

export default function QuotationsPage() {
  return <MyQuotations />;
}
