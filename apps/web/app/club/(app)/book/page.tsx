import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { NewBooking } from "@/components/club/booking/new-booking";
import type { Search } from "@/lib/handoff";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("club.booking"))("title") };
}

export default async function NewBookingPage({ searchParams }: { searchParams: Promise<Search> }) {
  return <NewBooking search={await searchParams} />;
}
