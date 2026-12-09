import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DurationsSettings } from "@/components/admin/settings/rates";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settings.areas.durations"))("title") };
}

export default function DurationsPage() {
  return <DurationsSettings />;
}
