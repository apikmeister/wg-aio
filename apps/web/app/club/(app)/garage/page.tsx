import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { GarageScreen } from "@/components/club/garage";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("club.garage"))("title") };
}

export default function GaragePage() {
  return <GarageScreen />;
}
