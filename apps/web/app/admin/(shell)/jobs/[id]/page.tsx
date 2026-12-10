import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { JobDetailScreen } from "@/components/job-detail/job-detail-screen";
import { checksIn } from "@/lib/nav";
import { requireMe } from "@/lib/server/backend";
import { isUuid } from "@/lib/uuid";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("jobDetail"))("pageTitle") };
}

export default async function StaffJobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const me = await requireMe("admin");
  return <JobDetailScreen id={id} canCheckIn={!!me.staff && checksIn(me.staff.role)} />;
}
