import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { StaffList } from "@/components/staff/staff-list";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("staff"))("listTitle") };
}

export default function StaffPage() {
  return <StaffList />;
}
