import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { MockPayment, PaymentNotFound } from "@/components/club/mock-payment";
import { isUuid } from "@/lib/uuid";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("club.pay"))("deposit") };
}

export default async function MockPaymentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // a mangled link gets the same answer as one the server doesn't know
  if (!isUuid(id)) return <PaymentNotFound />;
  return <MockPayment id={id} />;
}
