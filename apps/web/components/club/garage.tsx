"use client";

import Link from "next/link";
import { Chip } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ProblemState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { isOwned, vehicleName } from "@/lib/club";
import type { GarageVehicle, OwnedVehicle } from "@/lib/club";
import { formatDate } from "@/lib/format";

export function GarageScreen() {
  const t = useTranslations("club.garage");
  const tStates = useTranslations("states");
  const garage = useQuery({
    queryKey: ["club", "vehicles"],
    queryFn: () => dataOrThrow(api.GET("/api/club/vehicles")),
  });

  return (
    <>
      <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
      {garage.isPending ? (
        <PageSkeleton label={tStates("loading")} rows={2} />
      ) : garage.isError ? (
        <ProblemState error={garage.error} onRetry={() => void garage.refetch()} />
      ) : (
        <GarageList vehicles={garage.data.vehicles} />
      )}
    </>
  );
}

export function GarageList({ vehicles }: { vehicles: GarageVehicle[] }) {
  const t = useTranslations("club.garage");
  if (vehicles.length === 0) return <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />;
  return (
    <ul className="flex flex-col gap-2">
      {vehicles.map((v) => (
        <li key={v.id} className="rounded-[var(--radius)] border border-border bg-surface p-4">
          {isOwned(v) ? <OwnedVehicleCard vehicle={v} /> : <HeldVehicleCard plate={v.plate} />}
        </li>
      ))}
    </ul>
  );
}

function OwnedVehicleCard({ vehicle }: { vehicle: OwnedVehicle }) {
  const t = useTranslations("club.garage");
  const locale = useLocale();
  const tSizes = useTranslations("club.sizes");
  const name = vehicleName(vehicle);
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="font-semibold break-words">{name}</p>
        <p className="text-sm text-muted">
          {vehicle.plate && <span className="wg-display font-semibold text-foreground">{vehicle.plate}</span>}
          {vehicle.colour && <span> · {vehicle.colour}</span>}
        </p>
        <div className="flex flex-wrap gap-1.5">
          <Chip size="sm" variant="soft">
            {t("size", { size: tSizes(vehicle.sizeClass) })}
          </Chip>
          {vehicle.warranties.map((w) => (
            <Chip key={`${w.product}-${w.endsOn}`} size="sm" variant="soft" color="success">
              {t("warranty", { product: w.product, date: formatDate(w.endsOn, locale) })}
            </Chip>
          ))}
        </div>
      </div>
      <Link
        href={`/book?vehicle=${vehicle.id}`}
        aria-label={t("bookCar", { car: name })}
        className={buttonVariants({ variant: "secondary", size: "sm" })}
      >
        {t("book")}
      </Link>
    </div>
  );
}

function HeldVehicleCard({ plate }: { plate: string | null }) {
  const t = useTranslations("club.garage");
  return (
    <div className="flex flex-col gap-1.5">
      <p className="wg-display font-semibold">{plate ?? t("noPlate")}</p>
      <Chip size="sm" variant="soft" color="warning">
        {t("held")}
      </Chip>
    </div>
  );
}
