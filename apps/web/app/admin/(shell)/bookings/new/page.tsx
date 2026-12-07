import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { StaffNewBooking } from "@/components/bookings/staff-booking";

type Search = Record<string, string | string[] | undefined>;

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("staffBooking"))("title") };
}

// the board and the Walk-in screen send their Branch; the phone never travels in the address
export default async function NewStaffBookingPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { branch } = await searchParams;
  return <StaffNewBooking branch={typeof branch === "string" ? branch : undefined} />;
}
