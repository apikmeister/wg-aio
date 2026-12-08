import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { RecordSaleScreen } from "@/components/showroom/record-sale";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("showroom.sell"))("title") };
}

export default function RecordSalePage() {
  return <RecordSaleScreen />;
}
