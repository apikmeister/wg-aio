import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PricesSettings } from "@/components/admin/settings/rates";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settings.areas.prices"))("title") };
}

export default function PricesPage() {
  return <PricesSettings />;
}
