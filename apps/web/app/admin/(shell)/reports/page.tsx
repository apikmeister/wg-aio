import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ReportsScreen } from "@/components/admin/reports/reports-screen";
import { EmptyState } from "@/components/states";
import { requireMe } from "@/lib/server/backend";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("reports"))("title") };
}

export default async function ReportsPage() {
  const me = await requireMe("admin");
  const role = me.staff?.role;
  // a courtesy: the backend refuses every Report to other roles anyway
  if (role !== "owner" && role !== "branch_manager") {
    return <EmptyState title={(await getTranslations("reports"))("refused")} />;
  }
  return <ReportsScreen role={role} />;
}
