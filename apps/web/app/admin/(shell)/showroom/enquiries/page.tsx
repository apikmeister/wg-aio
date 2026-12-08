import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { EnquiriesScreen } from "@/components/showroom/enquiries";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("showroom.enquiries"))("title") };
}

export default function EnquiriesPage() {
  return <EnquiriesScreen />;
}
