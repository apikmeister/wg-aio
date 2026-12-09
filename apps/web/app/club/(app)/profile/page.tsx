import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { MemberProfileScreen } from "@/components/club/profile/profile-screen";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("club.profile"))("title") };
}

export default function MemberProfilePage() {
  return <MemberProfileScreen />;
}
