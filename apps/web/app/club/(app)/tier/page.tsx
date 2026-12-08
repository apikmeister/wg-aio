import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { TierScreen } from "@/components/club/tier";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("club.tier"))("title") };
}

export default function TierPage() {
  return <TierScreen />;
}
