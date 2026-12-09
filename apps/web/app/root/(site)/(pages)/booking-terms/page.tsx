import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { BookingTerms } from "@/components/public/booking-terms";
import { loadBookingTerms } from "@/lib/server/public-data";
import { requestLocale } from "@/lib/server/request";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("public.terms"))("title") };
}

export default async function BookingTermsPage() {
  return <BookingTerms terms={await loadBookingTerms(await requestLocale())} />;
}
