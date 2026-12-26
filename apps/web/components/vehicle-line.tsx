import { useTranslations } from "next-intl";
import { vehicleName } from "@/lib/club";
import { formatPhone } from "@/lib/phone";

type Vehicle = {
  plate: string | null;
  make?: string | null | undefined;
  model?: string | null | undefined;
  sizeClass?: "S" | "M" | "L" | "XL" | undefined;
};

// "Honda Civic FE · WXY 8812 · Medium", the plate alone when that's all there is
export function VehicleLine({ vehicle }: { vehicle: Vehicle }) {
  const t = useTranslations("club");
  const name = vehicleName({ make: vehicle.make ?? null, model: vehicle.model ?? null, plate: vehicle.plate });
  return (
    <span className="min-w-0 break-words">
      <span className="font-semibold">{name || t("garage.noPlate")}</span>
      {vehicle.plate && name !== vehicle.plate && (
        <span className="wg-display text-sm text-muted">
          {" "}
          · <span className="whitespace-nowrap">{vehicle.plate}</span>
        </span>
      )}
      {vehicle.sizeClass && <span className="text-sm text-muted"> · {t(`sizes.${vehicle.sizeClass}`)}</span>}
    </span>
  );
}

export function NamePhone({ name, phone }: { name: string; phone: string }) {
  return (
    <p className="break-words">
      <span className="font-semibold">{name}</span>
      <span className="text-sm text-muted tabular-nums"> · {formatPhone(phone)}</span>
    </p>
  );
}
