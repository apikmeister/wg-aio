import { useTranslations } from "next-intl";

type Vehicle = { make: string | null; model: string | null; plate: string | null };

export function useDuration() {
  const t = useTranslations("duration");
  return (total: number) => {
    const hours = Math.floor(total / 60);
    const minutes = total % 60;
    if (!hours) return t("m", { minutes });
    return minutes ? t("hm", { hours, minutes }) : t("h", { hours });
  };
}

export function useVehicleLabel() {
  const t = useTranslations("board");
  return (v: Vehicle) => [v.make, v.model, v.plate].filter(Boolean).join(" ") || t("noVehicle");
}
