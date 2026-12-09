import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { NotificationsScreen } from "@/components/club/notifications";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("club.notifications"))("title") };
}

export default function NotificationsPage() {
  return <NotificationsScreen />;
}
