import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { RewardsSettings } from "@/components/admin/settings/rewards";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settings.areas.rewards"))("title") };
}

export default function RewardsPage() {
  return <RewardsSettings />;
}
