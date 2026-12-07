import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { StaffNewBooking } from "@/components/bookings/staff-booking";

type Search = Record<string, string | string[] | undefined>;

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("staffBooking"))("title") };
}

// a Walk-in that couldn't be fitted in arrives with its Branch and phone
export default async function NewStaffBookingPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { branch, phone } = await searchParams;
  return (
    <StaffNewBooking
      branch={typeof branch === "string" ? branch : undefined}
      phone={typeof phone === "string" ? phone : undefined}
    />
  );
}
