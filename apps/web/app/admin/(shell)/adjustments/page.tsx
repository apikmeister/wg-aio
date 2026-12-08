import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AdjustmentsScreen } from "@/components/admin/adjustments/adjustments-screen";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("adjustments"))("title") };
}

export default function AdjustmentsPage() {
  return <AdjustmentsScreen />;
}
