import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AddVehicle } from "@/components/club/add-vehicle";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("club.addVehicle"))("title") };
}

export default function AddVehiclePage() {
  return <AddVehicle />;
}
