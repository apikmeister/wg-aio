import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AgreedWorkApproval } from "@/components/club/jobs/agreed-work-approval";
import { isUuid } from "@/lib/uuid";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("memberJob"))("approvalTitle") };
}

export default async function AgreedWorkPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  return <AgreedWorkApproval id={id} />;
}
