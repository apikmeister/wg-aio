import { Skeleton } from "@heroui/react";
import { useTranslations } from "next-intl";
import { homeColumn } from "@/components/public/home-section";
import { AlwaysDark } from "@/components/theme";

// the inset hero, the figures, the Service tiles, then the price bay's size tiles and ladder
export default function Loading() {
  const t = useTranslations("states");
  return (
    <div role="status" aria-label={t("loading")} className="flex flex-1 flex-col">
      <AlwaysDark />
      <div className="p-2 md:p-3">
        <Skeleton className="h-[86svh] rounded-[22px] md:min-h-[44rem] md:rounded-[30px]" />
      </div>
      <div className={`${homeColumn} grid grid-cols-2 gap-8 py-10 md:py-14 lg:grid-cols-4`}>
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-14 rounded-xl" />
        ))}
      </div>
      <div className={`${homeColumn} flex flex-col gap-10 pt-20 md:pt-28`}>
        <Skeleton className="ml-auto h-16 w-full max-w-xl rounded-xl" />
        <div className="grid grid-cols-2 gap-3 md:gap-5">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-48 rounded-[22px] md:h-72" />
          ))}
        </div>
      </div>
      <div className={`${homeColumn} flex flex-col gap-8 py-16`}>
        <Skeleton className="h-9 w-72 max-w-full rounded-xl" />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-28 rounded-2xl" />
          ))}
        </div>
        <div className="grid gap-3 md:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-72 rounded-2xl" />
          ))}
        </div>
      </div>
    </div>
  );
}
