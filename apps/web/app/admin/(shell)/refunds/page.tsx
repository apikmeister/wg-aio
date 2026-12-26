import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { RefundsScreen } from "@/components/admin/refunds/refunds-screen";
import { requireMe } from "@/lib/server/backend";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("refunds"))("title") };
}

export default async function RefundsPage() {
  const me = await requireMe("admin");
  return <RefundsScreen owner={me.staff?.role === "owner"} />;
}
