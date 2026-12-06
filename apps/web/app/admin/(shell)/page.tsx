import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { OwnerDashboard } from "@/components/admin/dashboard/owner-dashboard";
import { homeFor } from "@/lib/nav";
import { requireMe } from "@/lib/server/backend";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("dashboard") };
}

// the Owner's home is the Dashboard; everyone else starts on their first sidebar item
export default async function AdminHome() {
  const me = await requireMe("admin");
  const home = me.staff ? homeFor(me.staff.role) : "/";
  if (home !== "/") redirect(home);
  const t = await getTranslations("nav");
  return (
    <>
      <h1 className="wg-display text-2xl font-bold">{t("dashboard")}</h1>
      <OwnerDashboard />
    </>
  );
}
