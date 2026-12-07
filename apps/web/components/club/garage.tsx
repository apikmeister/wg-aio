"use client";

import Link from "next/link";
import { Chip } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ProblemState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { GARAGE_KEY, isOwned, vehicleName } from "@/lib/club";
import type { GarageVehicle, OwnedVehicle } from "@/lib/club";
import { formatDate } from "@/lib/format";

export function GarageScreen() {
  const t = useTranslations("club.garage");
  const tStates = useTranslations("states");
  const garage = useQuery({
    queryKey: GARAGE_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/club/vehicles")),
  });

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <AddVehicleLink />
      </div>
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

function AddVehicleLink({ variant = "secondary" }: { variant?: "primary" | "secondary" }) {
  const t = useTranslations("club.garage");
  return (
    <Link href="/garage/new" className={buttonVariants({ variant, size: "sm" })}>
      {t("add")}
    </Link>
  );
}

export function GarageList({ vehicles }: { vehicles: GarageVehicle[] }) {
  const t = useTranslations("club.garage");
  if (vehicles.length === 0) {
    return <EmptyState title={t("emptyTitle")} body={t("emptyBody")} action={<AddVehicleLink variant="primary" />} />;
  }
  return (
    <ul className="flex flex-col gap-2">
      {vehicles.map((v) => (
        <li key={v.id} className="rounded-[var(--radius)] border border-border bg-surface p-4">
          {isOwned(v) ? <OwnedVehicleCard vehicle={v} /> : <HeldVehicleCard id={v.id} plate={v.plate} />}
        </li>
      ))}
    </ul>
  );
}

const openLink = "underline-offset-4 hover:underline";

function OwnedVehicleCard({ vehicle }: { vehicle: OwnedVehicle }) {
  const t = useTranslations("club.garage");
  const locale = useLocale();
  const tSizes = useTranslations("club.sizes");
  const name = vehicleName(vehicle);
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-1.5">
        <Link href={`/garage/${vehicle.id}`} className={`font-semibold break-words ${openLink}`}>
          {name}
        </Link>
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

function HeldVehicleCard({ id, plate }: { id: string; plate: string | null }) {
  const t = useTranslations("club.garage");
  return (
    <div className="flex flex-col items-start gap-1.5">
      <Link href={`/garage/${id}`} className={`wg-display font-semibold ${openLink}`}>
        {plate ?? t("noPlate")}
      </Link>
      <Chip size="sm" variant="soft" color="warning">
        {t("held")}
      </Chip>
    </div>
  );
}
