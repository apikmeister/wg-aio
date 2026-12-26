import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ReportsScreen } from "@/components/admin/reports/reports-screen";
import { EmptyState } from "@/components/states";
import { isDayPreset } from "@/lib/reports";
import { requireMe } from "@/lib/server/backend";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("reports"))("title") };
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ range?: string | string[] }> }) {
  const [{ range }, me] = await Promise.all([searchParams, requireMe("admin")]);
  const role = me.staff?.role;
  // a courtesy: the backend refuses every Report to other roles anyway
  if (role !== "owner" && role !== "branch_manager") {
    return <EmptyState title={(await getTranslations("states"))("refused")} />;
  }
  return <ReportsScreen role={role} preset={isDayPreset(range) ? range : "last30"} />;
}
