import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { RecordSaleScreen } from "@/components/showroom/record-sale";
import { isUuid } from "@/lib/uuid";

type Search = Record<string, string | string[] | undefined>;

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("showroom.sell"))("title") };
}

export default async function RecordSalePage({ searchParams }: { searchParams: Promise<Search> }) {
  const { listing } = await searchParams;
  return <RecordSaleScreen listingId={typeof listing === "string" && isUuid(listing) ? listing : undefined} />;
}
