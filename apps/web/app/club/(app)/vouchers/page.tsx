import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { VouchersScreen } from "@/components/club/vouchers";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("club.vouchers"))("title") };
}

export default function VouchersPage() {
  return <VouchersScreen />;
}
