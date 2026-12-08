import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { MySalesScreen } from "@/components/showroom/my-sales";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("showroom.mySales"))("title") };
}

export default function MySalesPage() {
  return <MySalesScreen />;
}
