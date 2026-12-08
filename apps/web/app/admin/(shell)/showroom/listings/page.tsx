import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ListingsScreen } from "@/components/showroom/listings";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("showroom.listings"))("title") };
}

export default function ListingsPage() {
  return <ListingsScreen />;
}
