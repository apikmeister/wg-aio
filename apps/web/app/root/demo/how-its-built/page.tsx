import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { HowItsBuilt } from "@/components/demo/how-its-built";
import { serverEnv } from "@/lib/server/env";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("howBuilt"))("title") };
}

export default function HowItsBuiltPage() {
  if (!serverEnv().demoMode) notFound();
  return (
    <main id="main" tabIndex={-1} className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-8 px-4 py-8">
      <HowItsBuilt />
    </main>
  );
}
