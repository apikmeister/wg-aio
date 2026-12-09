import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { RewardsScreen } from "@/components/club/rewards";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("club.rewards"))("title") };
}

export default function RewardsPage() {
  return <RewardsScreen />;
}
