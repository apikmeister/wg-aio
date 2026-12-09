import { Skeleton } from "@heroui/react";
import { useTranslations } from "next-intl";

// the heading, then one row per credit
export default function Loading() {
  const t = useTranslations("states");
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 md:px-6">
      <div role="status" aria-label={t("loading")} className="flex flex-col gap-6">
        <Skeleton className="h-9 w-48 max-w-full rounded-[var(--radius)]" />
        <div className="flex flex-col gap-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full rounded-[var(--radius)]" />
          ))}
        </div>
      </div>
    </main>
  );
}
