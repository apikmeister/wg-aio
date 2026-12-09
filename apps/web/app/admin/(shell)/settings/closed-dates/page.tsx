import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ClosedDatesSettings } from "@/components/admin/settings/closed-dates";
import { EmptyState } from "@/components/states";
import { requireMe } from "@/lib/server/backend";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settings.areas.closedDates"))("title") };
}

export default async function ClosedDatesPage() {
  const me = await requireMe("admin");
  const role = me.staff?.role;
  // a courtesy: the backend refuses everyone else anyway
  if (role !== "owner" && role !== "branch_manager") {
    return <EmptyState title={(await getTranslations("states"))("refused")} />;
  }
  return <ClosedDatesSettings owner={role === "owner"} />;
}
