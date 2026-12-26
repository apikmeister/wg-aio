import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AdjustmentsScreen } from "@/components/admin/adjustments/adjustments-screen";
import { requireMe } from "@/lib/server/backend";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("adjustments"))("title") };
}

export default async function AdjustmentsPage() {
  const me = await requireMe("admin");
  return <AdjustmentsScreen owner={me.staff?.role === "owner"} />;
}
