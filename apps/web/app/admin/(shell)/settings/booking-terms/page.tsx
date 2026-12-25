import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { BookingTermsSettings } from "@/components/admin/settings/booking-terms";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settings.areas.bookingTerms"))("title") };
}

export default function BookingTermsPage() {
  return <BookingTermsSettings />;
}
