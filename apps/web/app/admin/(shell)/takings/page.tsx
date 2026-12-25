import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { TakingsScreen } from "@/components/admin/reports/takings-screen";
import { EmptyState } from "@/components/states";
import { requireMe } from "@/lib/server/backend";

const SEES_TAKINGS = ["owner", "branch_manager", "front_desk"];

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("takings"))("title") };
}

export default async function TakingsPage({ searchParams }: { searchParams: Promise<{ branch?: string | string[] }> }) {
  const [{ branch }, me] = await Promise.all([searchParams, requireMe("admin")]);
  // a courtesy: the backend refuses the takings to other roles anyway
  if (!me.staff || !SEES_TAKINGS.includes(me.staff.role)) {
    return <EmptyState title={(await getTranslations("states"))("refused")} />;
  }
  return (
    <TakingsScreen
      branch={typeof branch === "string" ? branch : undefined}
      // Front Desk may only see today
      canPickDay={me.staff.role !== "front_desk"}
    />
  );
}
