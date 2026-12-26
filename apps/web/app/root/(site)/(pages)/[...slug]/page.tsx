import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("states"))("notFoundTitle") };
}

// any address the public site doesn't have, so its 404 keeps the site header
export default function UnknownPublicPage() {
  notFound();
}
