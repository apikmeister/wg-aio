import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ClubNumbersSettings } from "@/components/admin/settings/club-numbers";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settings.areas.clubNumbers"))("title") };
}

export default function ClubNumbersPage() {
  return <ClubNumbersSettings />;
}
