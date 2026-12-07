import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { OneStepView } from "@/components/my-jobs/one-step-view";
import { EmptyState } from "@/components/states";
import { requireMe } from "@/lib/server/backend";
import { isUuid } from "@/lib/uuid";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("myJobs") };
}

export default async function MyJobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const me = await requireMe("admin");
  if (me.staff?.role !== "detailer") {
    return <EmptyState title={(await getTranslations("myJobs"))("detailersOnly")} />;
  }
  return <OneStepView id={id} />;
}
