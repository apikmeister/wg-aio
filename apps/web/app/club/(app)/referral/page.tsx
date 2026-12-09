import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ReferralScreen } from "@/components/club/referral";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("club.referral"))("title") };
}

export default function ReferralPage() {
  return <ReferralScreen />;
}
