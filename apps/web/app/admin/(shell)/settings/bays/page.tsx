import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { BaysSettings } from "@/components/admin/settings/bays";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settings.areas.bays"))("title") };
}

export default function BaysPage() {
  return <BaysSettings />;
}
