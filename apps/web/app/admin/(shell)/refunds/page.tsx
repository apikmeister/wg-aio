import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { RefundsScreen } from "@/components/admin/refunds/refunds-screen";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("refunds"))("title") };
}

export default function RefundsPage() {
  return <RefundsScreen />;
}
