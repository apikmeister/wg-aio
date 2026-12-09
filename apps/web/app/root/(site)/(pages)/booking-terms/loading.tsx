import { Skeleton } from "@heroui/react";
import { useTranslations } from "next-intl";

// the heading, the version line, then a few paragraphs
export default function Loading() {
  const t = useTranslations("states");
  return (
    <div role="status" aria-label={t("loading")} className="flex flex-col gap-6">
      <Skeleton className="h-9 w-56 max-w-full rounded-[var(--radius)]" />
      <Skeleton className="h-4 w-64 max-w-full rounded-[var(--radius)]" />
      <div className="flex max-w-prose flex-col gap-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className={`h-4 rounded-[var(--radius)] ${i % 3 === 2 ? "w-2/3" : "w-full"}`} />
        ))}
      </div>
    </div>
  );
}
