import { Skeleton } from "@heroui/react";
import { useTranslations } from "next-intl";
import { AlwaysDark } from "@/components/theme";

// the hero, the price bay's size tiles and ladder, then three Branch cards
export default function Loading() {
  const t = useTranslations("states");
  return (
    <div role="status" aria-label={t("loading")} className="flex flex-1 flex-col">
      <AlwaysDark />
      <div className="h-16 border-b border-separator" />
      <div className="dark wg-dark h-[64svh] min-h-[28rem] bg-surface" />
      <div className="dark wg-dark bg-bay">
        <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-16 md:px-6">
          <Skeleton className="h-9 w-72 max-w-full rounded-[var(--radius)]" />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-16 rounded-2xl" />
            ))}
          </div>
          <div className="grid gap-3 md:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-72 rounded-2xl" />
            ))}
          </div>
        </div>
      </div>
      <div className="mx-auto grid w-full max-w-6xl gap-3 px-4 py-16 sm:grid-cols-3 md:px-6">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-56 rounded-[var(--radius)]" />
        ))}
      </div>
    </div>
  );
}
