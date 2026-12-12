import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ShowroomContactSettings } from "@/components/admin/settings/showroom-contact";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settings.areas.showroomContact"))("title") };
}

export default function ShowroomContactPage() {
  return <ShowroomContactSettings />;
}
