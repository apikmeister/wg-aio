import { Skeleton } from "@heroui/react";
import { useTranslations } from "next-intl";

// the status and title, the photo, the price, then the details
export default function Loading() {
  const t = useTranslations("states");
  return (
    <div role="status" aria-label={t("loading")} className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <Skeleton className="h-4 w-20 rounded-[var(--radius)]" />
      <Skeleton className="h-9 w-72 max-w-full rounded-[var(--radius)]" />
      <Skeleton className="aspect-[4/3] w-full rounded-[var(--radius)]" />
      <Skeleton className="h-8 w-36 rounded-[var(--radius)]" />
      <div className="flex flex-col gap-3">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-5 w-full rounded-[var(--radius)]" />
        ))}
      </div>
    </div>
  );
}
