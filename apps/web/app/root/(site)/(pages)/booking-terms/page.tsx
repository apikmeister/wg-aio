import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { BookingTerms } from "@/components/public/booking-terms";
import { isLocale } from "@/lib/prefs";
import { loadBookingTerms } from "@/lib/server/public-data";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("public.terms"))("title") };
}

export default async function BookingTermsPage() {
  const wanted = await getLocale();
  const locale = isLocale(wanted) ? wanted : "en";
  return <BookingTerms terms={await loadBookingTerms(locale)} />;
}
